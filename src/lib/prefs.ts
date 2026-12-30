import type { NudgeLanguage } from './messages';

/** Small device-only preferences. Separate from the shared ledger. */
export type Theme = 'system' | 'light' | 'dark';
export type Prefs = { theme: Theme; nudgeLanguage: NudgeLanguage };

export const PREFS_KEY = 'baant:prefs';
const DEFAULTS: Prefs = { theme: 'system', nudgeLanguage: 'english' };

let snapshot: Prefs | undefined;
const listeners = new Set<() => void>();

function read(): Prefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) {
      return DEFAULTS;
    }
    const parsed = JSON.parse(raw) as Partial<Prefs>;
    return {
      theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : 'system',
      nudgeLanguage: parsed.nudgeLanguage === 'hinglish' ? 'hinglish' : 'english',
    };
  } catch {
    return DEFAULTS;
  }
}

export function getPrefs(): Prefs {
  if (typeof localStorage === 'undefined') {
    return DEFAULTS;
  }
  return (snapshot ??= read());
}

export function getServerPrefs(): Prefs {
  return DEFAULTS;
}

export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (theme === 'system') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', theme);
  }
}

export function setPrefs(change: Partial<Prefs>): void {
  snapshot = { ...getPrefs(), ...change };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(snapshot));
  } catch {
    // Preferences are optional; the in-memory value still applies.
  }
  applyTheme(snapshot.theme);
  listeners.forEach((l) => l());
}
