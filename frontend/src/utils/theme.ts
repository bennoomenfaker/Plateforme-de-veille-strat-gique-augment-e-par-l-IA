// Thème clair/sombre VeilleAI — branché sur les variables --va-* de index.css.
// Choix persisté en localStorage (préférence d'affichage uniquement, aucun droit).

export type ThemeMode = 'dark' | 'light';

const KEY = 'veilleai-theme';

export function getStoredTheme(): ThemeMode {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    /* stockage indisponible */
  }
  return 'dark';
}

export function applyTheme(mode: ThemeMode): void {
  const root = document.documentElement;
  if (mode === 'light') root.classList.add('va-light');
  else root.classList.remove('va-light');
  root.style.colorScheme = mode;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* ignore */
  }
  // Synchronise les toggles montés (Layout, Settings) sans rechargement.
  try {
    window.dispatchEvent(new CustomEvent<ThemeMode>('veilleai-theme-changed', { detail: mode }));
  } catch {
    /* ignore */
  }
}

export function initTheme(): ThemeMode {
  const mode = getStoredTheme();
  applyTheme(mode);
  return mode;
}

export function toggleTheme(current: ThemeMode): ThemeMode {
  const next: ThemeMode = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}
