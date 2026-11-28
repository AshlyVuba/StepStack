import { PATHWAYS } from './config.js';
import { gradeExercise } from './grading.js';
import { TYPING_STAGES, canPlayStage, newTypingProgress, normalizeTypingProgress, recordTypingAttempt } from './typing-game.js';

const $ = (id) => document.getElementById(id);
const q = (sel) => document.querySelector(sel);
let selectedPath = 'foundational';
let activeExercise = null;
let startedAt = 0;
let savedProgress = null;
let typingProgress = null;
let typingGameActive = false;
let typingStageSelect = null;
let currentPack = null;

const PRACTICE = {
  workplace: { 2: { kind: 'excel', id: 'w1' } },
  developer: { 4: { kind: 'python', id: 'd1' } },
  finance: {
    0: { kind: 'excel', id: 'fin1' },
    1: { kind: 'excel', id: 'fin2' },
    2: { kind: 'form', id: 'fin3' },
    3: { kind: 'form', id: 'fin4' }
  }
};
const PRACTICE_COPY = {
  w1: ['Add with SUM', 'Total B1:B5 in B6.', 'Use =SUM(B1:B5)'],
  d1: ['Python', 'Write sum_even(numbers) returning the sum of even numbers.', 'Return 0 for [].']
};
const PRACTICE_IDS = ['practiceTitle', 'practicePrompt', 'practiceHint', 'practiceAnswer', 'gradePractice', 'practiceFeedback'];

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function localizedLesson(ex, fallbackTitle) {
  const p = currentPack?.lessons?.[ex.id];
  const [ft, fp, fh] = PRACTICE_COPY[ex.id] || [];
  return {
    ...ex,
    title: p?.title || fallbackTitle || ft || '',
    microConcept: p?.microConcept || '',
    prompt: p?.body || fp || '',
    hint: p?.hint || fh || ''
  };
}

function renderActiveExercise() {
  if (!activeExercise) return;
  const lesson = localizedLesson(activeExercise, activeExercise.fallbackTitle);
  $('practiceTitle').textContent = lesson.title;
  const concept = $('practiceConcept');
  if (concept) {
    concept.textContent = lesson.microConcept;
    concept.hidden = !lesson.microConcept;
  }
  $('practicePrompt').textContent = lesson.prompt;
  $('practiceHint').textContent = lesson.hint;
  $('gradePractice').textContent = currentPack?.ui?.checkAnswer || 'Check answer';
}

function syncStageOptions() {
  typingStageSelect.replaceChildren(...TYPING_STAGES.map((stage, i) => {
    const n = i + 1;
    const opt = document.createElement('option');
    opt.value = String(n);
    opt.textContent = `Stage ${n}: ${stage.title}${typingProgress.stages[n]?.passed ? ' · passed' : ''}`;
    opt.disabled = !canPlayStage(typingProgress, n);
    return opt;
  }));
}

async function loadProgress() {
  if (!savedProgress) savedProgress = (await (await import('./storage.js')).loadProgress()) || {};
  return savedProgress;
}

async function openTypingFoundation() {
  typingProgress = normalizeTypingProgress((await loadProgress()).typingFoundation);
  typingGameActive = true;
  if (!typingStageSelect) {
    const label = document.createElement('label');
    label.htmlFor = 'typingStageSelect';
    label.id = 'typingStageLabel';
    label.textContent = 'Choose an unlocked stage';
    typingStageSelect = document.createElement('select');
    typingStageSelect.id = 'typingStageSelect';
    typingStageSelect.setAttribute('aria-labelledby', label.id);
    $('practicePrompt').before(label, typingStageSelect);
    typingStageSelect.addEventListener('change', renderTypingStage);
  }
  syncStageOptions();
  typingStageSelect.value = String(typingProgress.unlockedStage);
  const eyebrow = q('.practice-panel .eyebrow');
  eyebrow.textContent = 'TYPING GAME';
  eyebrow.hidden = false;
  if ($('practiceConcept')) $('practiceConcept').hidden = true;
  PRACTICE_IDS.forEach((id) => { $(id).hidden = false; });
  $('practiceAnswer').value = '';
  $('practiceAnswer').placeholder = 'Type the text shown above';
  $('practiceAnswer').spellcheck = false;
  q('.practice-panel label[for="practiceAnswer"]').hidden = false;
  renderTypingStage();
  showScreen('workspaceScreen');
}

function renderTypingStage() {
  const number = Number(typingStageSelect.value);
  const stage = TYPING_STAGES[number - 1];
  const attempts = typingProgress.stages[number]?.attempts || [];
  const best = attempts.reduce((a, b) => a.accuracy >= b.accuracy ? a : b, { accuracy: 0, wpm: 0 });
  $('practiceTitle').textContent = `Stage ${number}: ${stage.title}`;
  $('practicePrompt').textContent = stage.text;
  $('practicePrompt').classList.add('typing-target');
  $('practiceHint').textContent = `${number} of 10 · Pass at ${stage.minAccuracy}% accuracy and ${stage.minWpm} WPM.${attempts.length ? ` ${attempts.length} attempt${attempts.length === 1 ? '' : 's'} · Best ${best.accuracy}% (${best.wpm} WPM).` : ''}`;
  $('practiceAnswer').value = '';
  $('practiceFeedback').textContent = '';
  $('practiceFeedback').dataset.state = '';
  $('gradePractice').textContent = currentPack?.ui?.checkTyping || 'Check typing';
  startedAt = Date.now();
}

function closeTypingGame() {
  typingGameActive = false;
  typingProgress = null;
  typingStageSelect?.previousElementSibling?.remove();
  typingStageSelect?.remove();
  typingStageSelect = null;
  $('practicePrompt').classList.remove('typing-target');
}

async function openLesson(pathKey, index) {
  const path = PATHWAYS[pathKey];
  if (!path) return;
  if (pathKey === 'foundational' && index === 0) {
    await openTypingFoundation();
    return;
  }
  closeTypingGame();
  PRACTICE_IDS.forEach((id) => { if ($(id)) $(id).hidden = false; });
  const eyebrow = q('.practice-panel .eyebrow');
  eyebrow.textContent = currentPack?.ui?.practiceEyebrow || 'PRACTISE BY DOING';
  eyebrow.hidden = false;
  q('.practice-panel label[for="practiceAnswer"]').hidden = false;
  const practice = PRACTICE[pathKey]?.[index];
  if (!practice) {
    $('practiceTitle').textContent = path.lessons[index];
    if ($('practiceConcept')) $('practiceConcept').hidden = true;
    $('practicePrompt').textContent = currentPack?.ui?.comingSoon || 'This lesson is part of the learning path. Interactive practice for it is coming soon.';
    $('practiceHint').textContent = '';
    $('practiceAnswer').hidden = true;
    $('gradePractice').hidden = true;
    $('practiceFeedback').textContent = '';
    showScreen('workspaceScreen');
    activeExercise = null;
    return;
  }
  activeExercise = { ...practice, fallbackTitle: path.lessons[index] };
  renderActiveExercise();
  $('practiceAnswer').hidden = false;
  $('practiceAnswer').value = '';
  $('practiceAnswer').placeholder = activeExercise.kind === 'python' ? 'Write your code here' : 'Enter your answer';
  $('gradePractice').hidden = false;
  $('practiceFeedback').textContent = '';
  startedAt = Date.now();
  showScreen('workspaceScreen');
}

export async function openPathway(key) {
  const path = PATHWAYS[key];
  if (!path) return;
  selectedPath = key;
  const localizedPath = currentPack?.ui?.pathways?.[key];
  const progress = key === 'foundational'
    ? normalizeTypingProgress((await loadProgress()).typingFoundation || newTypingProgress()) : null;
  $('pathTitle').textContent = localizedPath?.title || path.title;
  $('pathEmoji').textContent = path.emoji;
  $('pathDescription').textContent = localizedPath?.description || path.description;
  $('lessonCount').textContent = `${path.lessons.length} lessons`;
  const list = $('pathLessonList');
  list.replaceChildren();
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const passedCount = progress ? Object.values(progress.stages).filter((s) => s.passed).length : 0;
  path.lessons.forEach((lesson, index) => {
    const locked = key === 'foundational' && index === 1 && !progress.completed;
    const mapped = PRACTICE[key]?.[index];
    const lessonTitle = mapped && currentPack?.lessons?.[mapped.id]?.title || lesson;
    const row = el('div', 'lesson');
    const main = el('div', 'lesson-main');
    main.append(
      el('strong', '', lessonTitle),
      el('small', '', index === 0 && key === 'foundational'
        ? `${passedCount}/10 stages passed`
        : locked ? 'Complete all 10 typing stages to unlock' : `Beginner · ${5 + index} minutes`)
    );
    const button = el('button', 'lesson-play', '▶');
    button.type = 'button';
    button.disabled = locked;
    button.setAttribute('aria-label', locked ? `${lessonTitle}, locked until all 10 typing stages are passed` : `Open ${lessonTitle}`);
    button.addEventListener('click', () => openLesson(key, index));
    row.append(el('div', 'lesson-num', String(index + 1).padStart(2, '0')), main, button);
    list.append(row);
  });
  if (key === 'foundational') {
    $('pathProgressValue').textContent = `${passedCount}/10`;
    $('pathProgressBar').style.width = `${Math.round(passedCount / TYPING_STAGES.length * 100)}%`;
  }
  $('startPathLesson').textContent = key === 'foundational' && progress.completed
    ? 'Replay Typing Foundation ↻'
    : key === 'foundational' ? 'Resume Typing Foundation ▶'
    : currentPack?.ui?.startFirstLesson || 'Start first lesson ▶';
  showScreen('pathwayScreen');
}

export function setDefaultPath(key) {
  if (PATHWAYS[key]) selectedPath = key;
}

async function gradeCurrentAnswer() {
  if (!activeExercise && !typingGameActive) return;
  const button = $('gradePractice');
  button.disabled = true;
  if (typingGameActive) $('practiceFeedback').textContent = '';
  try {
    const elapsed = Math.max(1000, Date.now() - startedAt);
    const stageNumber = Number(typingStageSelect?.value);
    const stage = typingGameActive ? TYPING_STAGES[stageNumber - 1] : null;
    let answer = $('practiceAnswer').value;
    if (!typingGameActive && (activeExercise.kind === 'form' || ['fin1', 'fin2'].includes(activeExercise.id)) && answer.trim().startsWith('{')) {
      try { answer = JSON.parse(answer); } catch (error) { /* pass string through */ }
    }
    const result = typingGameActive ? await gradeExercise(
      'typing', stage.id, answer, elapsed, stage
    ) : await gradeExercise(
      activeExercise.kind,
      activeExercise.id,
      answer,
      elapsed
    );
    if (typingGameActive) {
      if (!canPlayStage(typingProgress, stageNumber)) throw new Error('stage-locked');
      const attempt = {
        id: `${stage.id}-${Date.now().toString(36)}-${(typingProgress.stages[stageNumber]?.attempts?.length || 0) + 1}`,
        at: new Date().toISOString(), durationMs: elapsed,
        accuracy: result.accuracy || 0, wpm: result.wpm || 0,
        passed: result.passed === true, source: result.source, pending: result.pending === true
      };
      typingProgress = recordTypingAttempt(typingProgress, stageNumber, attempt);
      savedProgress = { ...savedProgress, typingFoundation: typingProgress };
      const storage = await import('./storage.js');
      await storage.saveProgress(savedProgress);
      syncStageOptions();
      typingStageSelect.value = String(attempt.passed && stageNumber < TYPING_STAGES.length ? stageNumber + 1 : stageNumber);
      renderTypingStage();
      $('practiceFeedback').textContent = attempt.passed
        ? `Stage ${stageNumber} passed: ${attempt.wpm} WPM, ${attempt.accuracy}% accuracy.${attempt.pending ? ' Saved to sync when online.' : ''}`
        : `Not yet: ${attempt.wpm} WPM, ${attempt.accuracy}% accuracy. Try again to meet both targets.`;
      $('practiceFeedback').dataset.state = attempt.passed ? 'ok' : 'bad';
      return;
    }
    $('practiceFeedback').textContent = result.feedback || (
      result.passed ? 'Correct! Well done.' : 'Not quite. Try again.'
    );
    $('practiceFeedback').dataset.state = result.passed ? 'ok' : 'bad';
  } catch (error) {
    $('practiceFeedback').textContent = 'Your answer could not be checked. Please try again.';
    $('practiceFeedback').dataset.state = 'bad';
  } finally {
    button.disabled = false;
  }
}

export async function applyLanguagePack(pack) {
  currentPack = pack;
  if ($('pathwayScreen')?.classList.contains('active')) await openPathway(selectedPath);
  if ($('workspaceScreen')?.classList.contains('active')) {
    if (activeExercise) renderActiveExercise();
    else if (typingGameActive) $('gradePractice').textContent = pack?.ui?.checkTyping || 'Check typing';
  }
}

export function bindWorkspace({ notify }) {
  const firstIdx = (p) => Number(Object.keys(PRACTICE[p] || { 0: 1 })[0] || 0);
  document.querySelectorAll('.pathway-card, .goal-category, .ranked-pathway').forEach((b) =>
    b.addEventListener('click', () => openPathway(b.dataset.path))
  );
  $('recommendedPathBtn').addEventListener('click', (e) => openPathway(e.currentTarget.dataset.path));
  $('dailyBtn').addEventListener('click', () => openPathway(selectedPath));
  $('startPathLesson').addEventListener('click', () => openLesson(selectedPath, firstIdx(selectedPath)));
  $('activityBtn').addEventListener('click', () => {
    const p = selectedPath in PRACTICE ? selectedPath : 'foundational';
    openLesson(p, firstIdx(p));
  });
  $('backFromPathway').addEventListener('click', () => showScreen('dashboardScreen'));
  $('backToPathway').addEventListener('click', () => openPathway(selectedPath));
  $('gradePractice').addEventListener('click', gradeCurrentAnswer);
  $('viewAllBtn').addEventListener('click', () => notify('Choose any pathway below to explore its lessons.'));
  document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach((n) => n.classList.remove('active'));
    b.classList.add('active');
    notify(`StepStack: ${b.dataset.nav}`);
  }));
}

export function clearWorkspace() {
  activeExercise = null;
  savedProgress = null;
  closeTypingGame();
  [...PRACTICE_IDS, 'practiceConcept'].forEach((id) => {
    const el = $(id);
    if (!el) return;
    if ('value' in el) el.value = '';
    else el.textContent = '';
    el.hidden = id === 'practiceConcept';
  });
}
