// Runs sw.js in a sandbox with an in-memory Cache API and a controllable network.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const BASE = 'https://example.test/StepStack/';
const code = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
const abs = (u) => new URL(typeof u === 'string' ? u : u.url, BASE + 'sw.js').href;

function makeEnv() {
  const stores = new Map();
  const files = new Map();       // url -> body, served by the fake network
  let online = true;
  const handlers = {};
  const fetchLog = [];
  const fakeCache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name);
    return {
      addAll: async (urls) => { for (const u of urls) { const r = await fakeFetch(u); if (!r.ok) throw new Error('addAll ' + u); m.set(abs(u), r); } },
      put: async (req, res) => { m.set(abs(req), res); },
      match: async (req) => { const h = abs(req).split('?')[0]; const r = m.get(h) || m.get(abs(req)); return r ? r.clone() : undefined; }
    };
  };
  const fakeFetch = async (req) => {
    const url = abs(req); fetchLog.push(url);
    if (!online) throw new TypeError('Failed to fetch');
    const body = files.get(url.split('?')[0]);
    return body === undefined ? new Response('nope', { status: 404 }) : new Response(body, { status: 200 });
  };
  const ctx = {
    self: { location: new URL(BASE + 'sw.js'), clients: { claim: async () => {} }, addEventListener: (n, f) => { handlers[n] = f; } },
    caches: { open: async (n) => fakeCache(n), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n) },
    fetch: fakeFetch, URL, Response, Promise
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  const shell = vm.runInContext('SHELL', ctx);
  const packs = vm.runInContext('PACKS', ctx);
  shell.forEach((u) => files.set(abs(u), 'content of ' + u));
  packs.forEach((u) => files.set(abs(u), readFileSync(new URL('../' + u.replace(/^\.\//, ''), import.meta.url), 'utf8')));
  files.set(abs('./'), '<html>shell</html>'); files.set(abs('./index.html'), '<html>shell</html>');
  const run = async (name, extra) => { let p; await handlers[name]({ waitUntil: (x) => { p = x; }, ...extra }); await p; };
  const request = async (url, init = {}) => {
    let out;
    await handlers.fetch({
      request: { url: abs(url), method: init.method || 'GET', mode: init.mode || 'cors' },
      waitUntil: () => {},
      respondWith: (p) => { out = p; }
    });
    return out;
  };
  return { stores, files, setOnline: (v) => { online = v; }, run, request, shell, packs, handlers, fetchLog };
}

test('install pre-caches the whole app shell', async () => {
  const env = makeEnv();
  await env.run('install');
  const cached = [...env.stores.get('stepstack-shell-v2').keys()];
  assert.equal(cached.length, env.shell.length);
  assert.ok(cached.includes(abs('./dist/js/main.js')));
  assert.ok(env.shell.some((url) => url.includes('/dist/js/chunks/workspace-')));
});

test('OFFLINE: page, entry and lazy workspace chunk all load from cache', async () => {
  const env = makeEnv();
  await env.run('install');
  env.setOnline(false);
  const workspaceChunk = env.shell.find((url) => url.includes('/dist/js/chunks/workspace-'));
  assert.ok(workspaceChunk);
  for (const u of ['./', './index.html', './dist/js/main.js', workspaceChunk, './src/css/app.css', './manifest.webmanifest']) {
    const res = await env.request(u);
    assert.ok(res, u);
    assert.equal((await res).status, 200, u);
  }
});

test('OFFLINE: navigating to the start URL with a query string still works', async () => {
  const env = makeEnv();
  await env.run('install');
  env.setOnline(false);
  const res = await env.request('./?utm=1', { mode: 'navigate' });
  assert.equal((await res).status, 200);
});

test('OFFLINE: unknown page navigation falls back to the app shell', async () => {
  const env = makeEnv();
  await env.run('install');
  env.setOnline(false);
  const res = await (await env.request('./some/deep/link', { mode: 'navigate' }));
  assert.match(await res.text(), /shell/);
});

test('uncached non-navigation request is left to the network: never intercepted, never cached', async () => {
  const env = makeEnv();
  await env.run('install');
  const cachedBefore = env.stores.get('stepstack-shell-v2').size;
  env.setOnline(false);
  // The service worker does not call respondWith(), so the browser's own fetch runs and fails offline.
  assert.equal(await env.request('./unknown.json'), undefined);
  env.setOnline(true);
  env.files.set(abs('./unknown.json'), '{"secret":"api response"}');
  assert.equal(await env.request('./unknown.json'), undefined);
  assert.equal(env.stores.get('stepstack-shell-v2').size, cachedBefore); // nothing outside the shell is stored
});

test('cache is refreshed in the background when online (updates arrive)', async () => {
  const env = makeEnv();
  await env.run('install');
  env.files.set(abs('./dist/js/main.js'), 'NEW VERSION');
  const first = await (await env.request('./dist/js/main.js')).text();
  assert.match(first, /content of/);             // served instantly from cache
  await new Promise((r) => setTimeout(r, 20));    // background refresh completes
  const second = await (await env.request('./dist/js/main.js')).text();
  assert.equal(second, 'NEW VERSION');
});

test('ignores non-GET and cross-origin requests', async () => {
  const env = makeEnv();
  await env.run('install');
  assert.equal(await env.request('./api', { method: 'POST' }), undefined);
  let handled = false;
  await env.handlers.fetch({ request: { url: 'https://other.test/x.js', method: 'GET' }, respondWith: () => { handled = true; } });
  assert.equal(handled, false);
});

test('activate deletes old StepStack caches only and keeps shell + packs caches', async () => {
  const env = makeEnv();
  env.stores.set('stepstack-shell-v1', new Map());
  env.stores.set('stepstack-packs-v1', new Map());
  env.stores.set('someone-elses-cache', new Map());
  await env.run('install');
  await env.run('activate');
  assert.ok(!env.stores.has('stepstack-shell-v1'));
  assert.ok(!env.stores.has('stepstack-packs-v1'));
  assert.ok(env.stores.has('someone-elses-cache'));
  assert.ok(env.stores.has('stepstack-shell-v2'));
  assert.ok(env.stores.has('stepstack-packs-v2'));
});

test('OFFLINE: install precaches manifest + all 11 language packs so switching works with zero internet', async () => {
  const env = makeEnv();
  await env.run('install');
  const packCache = env.stores.get('stepstack-packs-v2');
  assert.equal(packCache.size, 12); // manifest.json + 11 official SA languages
  assert.ok(packCache.has(abs('./packs/manifest.json')));

  // Go offline immediately after install (without ever switching languages online first)
  env.setOnline(false);
  const langs = ['en', 'zu', 'xh', 'af', 'nso', 'tn', 'st', 'ts', 'ss', 've', 'nr'];
  for (const lang of langs) {
    const res = await (await env.request(`./packs/${lang}.json`));
    assert.equal(res.status, 200, lang);
    const pack = JSON.parse(await res.text());
    assert.equal(pack.language, lang);
    assert.ok(pack.ui && pack.ui.greeting && pack.ui.checkAnswer, `${lang} ui strings`);
    assert.ok(pack.lessons.fin1.microConcept, `${lang} microConcept`);
    assert.match(pack.lessons.fin1.body, /=SUM\(B3:B7\)/);
  }
});

test('all 11 compiled offline lesson packs preserve Excel formulas, Python syntax, and SARS codes verbatim', () => {
  const langs = ['en', 'zu', 'xh', 'af', 'nso', 'tn', 'st', 'ts', 'ss', 've', 'nr'];
  for (const lang of langs) {
    const pack = JSON.parse(readFileSync(new URL(`../packs/${lang}.json`, import.meta.url), 'utf8'));
    assert.equal(pack.language, lang);
    assert.ok(pack.ui?.greeting && pack.ui?.pathways?.finance?.title, `${lang} localized UI`);
    assert.equal(pack.lessons.w1.syntaxLocked, true);
    assert.match(pack.lessons.w1.body, /SUM/, `${lang} w1 SUM`);
    assert.match(pack.lessons.w1.body, /A1/, `${lang} w1 A1`);
    assert.match(pack.lessons.d2.hint, /for i in range\(\.\.\.\):/, `${lang} d2 python`);
    assert.match(pack.lessons.fin1.body, /=SUM\(B3:B7\)/, `${lang} fin1 formula`);
    assert.match(pack.lessons.fin1.microConcept, /=SUM\(B3:B7\)/, `${lang} fin1 microConcept formula`);
    assert.match(pack.lessons.fin2.body, /=B2\*B3\*B4/, `${lang} fin2 formula`);
    assert.match(pack.lessons.fin4.body, /3601/, `${lang} fin4 IRP5 code`);
  }
});