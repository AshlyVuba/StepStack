import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import * as esbuild from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
const built = await esbuild.build({
  stdin: {
    contents: "export * from './src/js/app.js'; export * as queue from './src/js/queue.js'; export * as vault from './src/js/vault.js'; export * as grading from './src/js/grading.js';",
    resolveDir: root
  },
  bundle: true, format: 'esm', write: false
});
const bundle = join(mkdtempSync(join(tmpdir(), 'stepstack-')), 'bundle.mjs');
writeFileSync(bundle, built.outputFiles[0].text);

let instance = 0;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(predicate, label, timeoutMs = 3000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (predicate()) return;
    await pause(10);
  }
  assert.fail(`Timed out waiting for ${label}`);
}

async function boot(options = {}, indexedDB = new IDBFactory()) {
  const dom = new JSDOM(html, { url: 'http://localhost/' });
  const { window } = dom;
  Object.assign(globalThis, {
    window, document: window.document, CustomEvent: window.CustomEvent,
    confirm: () => true, indexedDB
  });
  const app = await import(`${pathToFileURL(bundle).href}?run=${instance++}`);
  await app.startApp(options);
  const $ = (id) => window.document.getElementById(id);
  return { dom, window, $, app, indexedDB };
}

async function createProfile(env, { device = 'personal', passcode = '' } = {}) {
  if (device === 'shared') env.window.document.querySelector('[data-device="shared"]').click();
  env.$('letsGoBtn').click();
  await until(() => env.$('profileScreen').classList.contains('active'), 'profile screen');
  env.$('firstName').value = 'Thandi';
  env.$('surname').value = 'Mokoena';
  env.$('age').value = '19';
  env.$('education').value = 'High school';
  env.$('prototypeSharedPasscode').value = passcode;
  env.window.document.querySelector('input[name="goals"][value="workplace"]').checked = true;
  env.$('learnerForm').dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => env.$('dashboardScreen').classList.contains('active'), 'dashboard');
}

async function allRecords(indexedDB, store) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('stepstack');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

test('prototype onboarding stores profiles encrypted and restores the dashboard', async () => {
  const env = await boot();
  assert.ok(env.$('welcomeScreen').classList.contains('active'));
  await createProfile(env);

  assert.match(env.$('greeting').textContent, /Thandi/);
  assert.equal(env.$('recommendationTitle').textContent, 'Workplace Ready');
  assert.equal(env.window.localStorage.length, 0);
  assert.equal(env.window.sessionStorage.length, 0);
  assert.equal(env.window.document.cookie, '');
  const records = await allRecords(env.indexedDB, 'data');
  assert.ok(records.length);
  assert.ok(!JSON.stringify(records).includes('Thandi'));

  const restored = await boot({}, env.indexedDB);
  assert.ok(restored.$('dashboardScreen').classList.contains('active'));
  assert.match(restored.$('greeting').textContent, /Thandi/);
});

test('shared-device profiles require a passcode and clear sensitive UI after idle lock', async () => {
  const env = await boot({ idleMs: 260, warnMs: 100, tickMs: 20 });
  env.window.document.querySelector('[data-device="shared"]').click();
  env.$('letsGoBtn').click();
  await until(() => env.$('profileScreen').classList.contains('active'), 'profile screen');
  assert.equal(env.$('prototypeSharedPasscode').required, true);

  env.$('firstName').value = 'Thandi';
  env.$('surname').value = 'Mokoena';
  env.$('age').value = '19';
  env.$('education').value = 'High school';
  env.$('prototypeSharedPasscode').value = 'open sesame';
  env.$('learnerForm').dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => env.$('dashboardScreen').classList.contains('active'), 'dashboard');
  await until(() => env.$('unlockScreen').classList.contains('active'), 'idle lock', 2000);
  assert.equal(env.$('greeting').textContent, 'Welcome, learner');

  env.$('unlockPass').value = 'wrong passcode';
  env.$('unlockForm').dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => /not right/.test(env.$('unlockMessage').textContent), 'wrong passcode message');
  env.$('unlockPass').value = 'open sesame';
  env.$('unlockForm').dispatchEvent(new env.window.Event('submit', { bubbles: true, cancelable: true }));
  await until(() => env.$('dashboardScreen').classList.contains('active'), 'unlock dashboard');
  assert.match(env.$('greeting').textContent, /Thandi/);
  env.$('logout').click();
  await until(() => env.$('unlockScreen').classList.contains('active'), 'manual logout cleanup');
});

test('completed offline grading requests are encrypted and retried through the API queue', async () => {
  const env = await boot();
  await createProfile(env);
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  try {
    const result = await env.app.grading.gradeExercise('excel', 'w1', '=SUM(B1:B5)', 5000, {
      patterns: ['^=sum\\(b1:b5\\)$']
    });
    assert.equal(result.passed, true);
    assert.equal(result.source, 'offline');
    const items = await env.app.queue.pending();
    assert.equal(items.length, 1);
    assert.equal(items[0].payload.path, '/v1/grade/excel');
    assert.ok(!JSON.stringify(await allRecords(env.indexedDB, 'queue')).includes('SUM'));

    const sent = [];
    env.app.queue.setSender(async (item) => { sent.push(item.payload.body); return { ok: true }; });
    assert.equal(await env.app.queue.flush(), 1);
    assert.deepEqual(sent[0], { exerciseId: 'sum-basic', formulas: { B6: '=SUM(B1:B5)' } });
  } finally {
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
    else delete globalThis.navigator;
  }
});

test('Typing Foundation is a 10-stage offline game that gates the next track lesson and resumes saved progress', async () => {
  const env = await boot();
  await createProfile(env);
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalNow = Date.now;
  let timeOffset = 0;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
  Date.now = () => originalNow() + timeOffset;
  try {
    env.window.document.querySelector('.pathway-card[data-path="foundational"]').click();
    await until(() => env.$('pathwayScreen').classList.contains('active'), 'typing track');
    let lessonButtons = env.window.document.querySelectorAll('#pathLessonList .lesson-play');
    assert.equal(lessonButtons[1].disabled, true);
    lessonButtons[0].click();
    await until(() => env.$('workspaceScreen').classList.contains('active'), 'typing game');
    assert.equal(env.window.document.querySelectorAll('#typingStageSelect option').length, 10);
    assert.equal([...env.window.document.querySelectorAll('#typingStageSelect option')].filter((option) => option.disabled).length, 9);

    const typeCurrentTarget = async (pass) => {
      const target = env.$('practicePrompt').textContent;
      env.$('practiceAnswer').value = pass ? target : 'incorrect';
      timeOffset += 10000;
      env.$('gradePractice').click();
      await until(
        () => /(Stage [0-9]+ passed|Not yet)/.test(env.$('practiceFeedback').textContent) ||
          /could not be checked/.test(env.$('practiceFeedback').textContent),
        `typing result: ${env.$('practiceFeedback').textContent}`
      );
      return env.$('practiceFeedback').textContent;
    };

    assert.match(await typeCurrentTarget(false), /Not yet/);
    assert.equal(env.window.document.querySelector('#typingStageSelect option[value="2"]').disabled, true);
    assert.match(await typeCurrentTarget(true), /Stage 1 passed/);
    for (let stage = 2; stage <= 10; stage++) {
      assert.equal(env.window.document.querySelector(`#typingStageSelect option[value="${stage}"]`).disabled, false);
      assert.match(await typeCurrentTarget(true), new RegExp(`Stage ${stage} passed`));
    }

    const pending = await env.app.queue.pending();
    assert.equal(pending.length, 11);
    assert.ok(pending.every((item) => item.payload.path === '/v1/grade/typing'));
    env.$('backToPathway').click();
    await until(() => env.$('pathwayScreen').classList.contains('active'), 'completed typing track');
    await until(() => !env.window.document.querySelectorAll('#pathLessonList .lesson-play')[1].disabled, 'next lesson unlock');
    assert.equal(env.$('pathProgressValue').textContent, '10/10');

    lessonButtons = env.window.document.querySelectorAll('#pathLessonList .lesson-play');
    lessonButtons[0].click();
    await until(() => env.$('practiceTitle').textContent.includes('Stage 10:'), 'resume at final unlocked stage');
    assert.equal(env.window.document.querySelectorAll('#typingStageSelect option:not(:disabled)').length, 10);
    assert.match(env.$('practiceHint').textContent, /attempts? · Best/);
  } finally {
    Date.now = originalNow;
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else delete globalThis.navigator;
  }
});

test('selecting any of the 11 official languages updates UI, micro-concepts, and exercises immediately and works offline', async () => {
  const originalFetch = globalThis.fetch;
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let online = true;
  globalThis.fetch = async (url) => {
    const m = String(url).match(/packs\/([a-z]+)\.json$/);
    if (m) {
      if (!online) throw new TypeError('Failed to fetch');
      const body = readFileSync(join(root, 'packs', `${m[1]}.json`), 'utf8');
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('not found', { status: 404 });
  };
  try {
    const env = await boot();
    // 1. Switching on Welcome screen (before onboarding) updates hero/setup UI immediately and persists to IDB meta
    env.$('language').value = 'zu';
    env.$('language').dispatchEvent(new env.window.Event('change', { bubbles: true }));
    await until(() => env.$('letsGoBtn').textContent.includes('Asihambe'), 'isiZulu welcome UI');
    assert.equal(env.window.document.documentElement.lang, 'zu');

    // 2. Complete onboarding -> dashboard renders in isiZulu
    await createProfile(env);
    assert.match(env.$('greeting').textContent, /Sawubona, Thandi/);
    assert.match(env.$('recommendationTitle').textContent, /Ukulungela Umsebenzi/);

    // 3. Open Financial Literacy exercise -> localized prompt, 15s micro-concept, and syntax-locked formula
    env.window.document.querySelector('.pathway-card[data-path="finance"]').click();
    await until(() => env.$('pathwayScreen').classList.contains('active'), 'finance pathway');
    env.window.document.querySelectorAll('#pathLessonList .lesson-play')[0].click();
    await until(() => env.$('workspaceScreen').classList.contains('active'), 'finance workspace');
    assert.match(env.$('practiceTitle').textContent, /Isabelomali/);
    assert.match(env.$('practiceConcept').textContent, /Umqondo we-15s/);
    assert.match(env.$('practicePrompt').textContent, /=SUM\(B3:B7\)/);

    // 4. Switch to Afrikaans while in workspace -> immediately re-renders exercise & micro-concept
    env.$('language').value = 'af';
    env.$('language').dispatchEvent(new env.window.Event('change', { bubbles: true }));
    await until(() => /Huishoudelike/.test(env.$('practiceTitle').textContent), 'Afrikaans workspace');
    assert.match(env.$('practiceConcept').textContent, /15s-konsep/);
    assert.match(env.$('practicePrompt').textContent, /=SUM\(B3:B7\)/);
    assert.equal(env.$('gradePractice').textContent, 'Toets antwoord');

    // 5. Go completely offline and switch back to previously cached isiZulu pack -> loads from IndexedDB
    online = false;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
    env.$('language').value = 'zu';
    env.$('language').dispatchEvent(new env.window.Event('change', { bubbles: true }));
    await until(() => /Isabelomali/.test(env.$('practiceTitle').textContent), 'offline isiZulu reload from IDB');
    assert.equal(env.$('gradePractice').textContent, 'Hlola impendulo');
  } finally {
    globalThis.fetch = originalFetch;
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else delete globalThis.navigator;
  }
});
