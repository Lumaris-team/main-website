// Count against a deadline so a background tab never loses elapsed time.
const durations = { work: 25 * 60, break: 5 * 60 };
const pane = document.querySelector('#focus-section');
const display = pane.querySelector('#focus-time');
const status = pane.querySelector('#focus-status');
const toggle = pane.querySelector('#focus-toggle');
const modes = pane.querySelectorAll('[data-mode]');
const storageKey = 'pomodoro:' + window.__ACCOUNT_BASE_PATH__;

let mode = 'work';
let remaining = durations.work;
let deadline = 0;
let tick;
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey));
  if (saved && Object.hasOwn(durations, saved.mode) && Number.isFinite(saved.deadline)
      && saved.deadline >= 0 && Number.isFinite(saved.remaining)
      && saved.remaining >= 0 && saved.remaining <= durations[saved.mode]) {
    ({ mode, deadline, remaining } = saved);
  }
} catch { /* The timer also works without storage. */ }

function save() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify({mode, deadline, remaining}));
  } catch { /* Storage may be disabled. */ }
}

function update() {
  clearTimeout(tick);
  const duration = durations[mode];
  const left = deadline ? Math.min(duration, Math.max(0, (deadline - Date.now()) / 1000)) : remaining;
  const seconds = Math.ceil(left);
  display.textContent = [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
  pane.style.setProperty('--time-left', (left / duration * 360) + 'deg');
  if (deadline && !left) {
    deadline = 0;
    remaining = 0;
    save();
  }
  const action = !left ? (mode === 'work' ? 'Lancer la pause' : 'Travailler')
    : deadline ? 'Suspendre' : left === duration ? 'Démarrer' : 'Reprendre';
  const hint = !left ? (mode === 'work' ? 'Séance terminée. Une pause ?' : 'Pause terminée.')
    : deadline ? 'Minuteur en cours' : left < duration ? 'Minuteur suspendu'
    : mode === 'work' ? 'Choisissez une tâche à terminer.' : 'Posez les yeux loin de l’écran.';
  if (toggle.textContent !== action) toggle.textContent = action;
  if (status.textContent !== hint) status.textContent = hint;
  for (const button of modes) button.setAttribute('aria-pressed', String(mode === button.dataset.mode));
  if (deadline && !document.hidden) tick = setTimeout(update, Math.max(30, left * 1000 % 1000 || 1000));
}

function reset(nextMode) {
  mode = nextMode;
  remaining = durations[mode];
  deadline = 0;
  save();
  update();
}

toggle.addEventListener('click', () => {
  if (deadline) {
    remaining = Math.min(durations[mode], Math.max(0, (deadline - Date.now()) / 1000));
    deadline = 0;
  } else {
    if (!remaining) {
      mode = mode === 'work' ? 'break' : 'work';
      remaining = durations[mode];
    }
    deadline = Date.now() + remaining * 1000;
  }
  save();
  update();
});
for (const button of modes) {
  button.addEventListener('click', () => {
    if (mode !== button.dataset.mode) reset(button.dataset.mode);
  });
}
pane.querySelector('#focus-reset').addEventListener('click', () => reset(mode));
document.addEventListener('visibilitychange', update);
window.addEventListener('pageshow', update);
update();
