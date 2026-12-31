const STORAGE_KEY = 'campana_support_v1';
const FIRST_ASK_SECONDS = 15 * 60;
const NEXT_ASK_SECONDS = 20 * 60;
const EXPORT_CREDIT_SECONDS = 5 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MS = 365 * DAY_MS;
const MAX_ASKS_PER_YEAR = 2;

function readState() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
    return {
      optedOut: stored.optedOut === true,
      remainingSeconds: Number.isFinite(stored.remainingSeconds)
        ? Math.max(0, stored.remainingSeconds)
        : FIRST_ASK_SECONDS,
      askAfter: Number.isFinite(stored.askAfter) ? stored.askAfter : 0,
      shownAt: Array.isArray(stored.shownAt) ? stored.shownAt.filter(Number.isFinite) : [],
    };
  } catch {
    return null;
  }
}

function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function createSupportPrompt(panel, playerIsIdle) {
  let returnFocus;

  function recordListening(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const state = readState();
    if (!state || state.optedOut || state.remainingSeconds === 0) return;
    state.remainingSeconds = Math.max(0, state.remainingSeconds - seconds);
    saveState(state);
  }

  function show(trigger) {
    if (!panel.hidden || document.visibilityState !== 'visible' || !playerIsIdle()) return;
    const state = readState();
    const now = Date.now();
    if (!state || state.optedOut || state.remainingSeconds > 0 || state.askAfter > now) return;
    state.shownAt = state.shownAt.filter(time => time > now - YEAR_MS);
    if (state.shownAt.length >= MAX_ASKS_PER_YEAR) return;

    state.shownAt.push(now);
    state.askAfter = now + 14 * DAY_MS;
    state.remainingSeconds = NEXT_ASK_SECONDS;
    if (!saveState(state)) return;
    returnFocus = trigger;
    panel.hidden = false;
  }

  function hide() {
    const focusWasInPrompt = panel.contains(document.activeElement);
    panel.hidden = true;
    if (focusWasInPrompt) returnFocus?.focus({ preventScroll: true });
    returnFocus = null;
  }

  panel.querySelector('[data-support-later]').addEventListener('click', hide);
  panel.querySelector('[data-support-optout]').addEventListener('click', () => {
    saveState({ optedOut: true });
    hide();
  });
  panel.querySelector('[data-support-open]').addEventListener('click', () => {
    const state = readState();
    if (state && !state.optedOut) {
      state.askAfter = Date.now() + YEAR_MS;
      saveState(state);
    }
    hide();
  });

  return {
    hide,
    show,
    recordListening,
    recordExport: () => recordListening(EXPORT_CREDIT_SECONDS),
  };
}
