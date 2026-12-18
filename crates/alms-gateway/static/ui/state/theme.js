import { signal } from '../deps.js';

const THEME_KEY = 'alms_theme';

/**
 * `index.html` runs the same rule in an inline script so the first paint
 * is already in the right theme. Change both together.
 *
 * The operator's explicit choice wins. With none stored, follow the
 * system preference rather than forcing dark on someone whose desktop is
 * light. Dark stays the fallback where the media query is unavailable.
 */
function loadTheme() {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
    const prefersLight = typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-color-scheme: light)').matches;
    return prefersLight ? 'light' : 'dark';
}

export const theme = signal(loadTheme());

export function toggleTheme() {
    const next = theme.value === 'dark' ? 'light' : 'dark';
    theme.value = next;
    localStorage.setItem(THEME_KEY, next);
    document.documentElement.setAttribute('data-theme', next);
}

// Apply on load
document.documentElement.setAttribute('data-theme', theme.value);
