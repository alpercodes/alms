import { signal } from '../deps.js';

/**
 * Shell layout state.
 *
 * The session column is a permanent part of the console at desktop widths.
 * Below the narrow breakpoint it becomes a drawer, and `sidebarOpen` says
 * whether that drawer is showing. The flag is ignored by the desktop layout,
 * so leaving it set after a resize is harmless.
 */
export const sidebarOpen = signal(false);

export function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value;
}

export function closeSidebar() {
    sidebarOpen.value = false;
}

/**
 * Whether the Settings dialog is showing. A signal rather than component
 * state because three places open it: the session column, the narrow top
 * bar and the summary-failure banner.
 */
export const settingsOpen = signal(false);

export function openSettings() {
    settingsOpen.value = true;
}

export function closeSettings() {
    settingsOpen.value = false;
}

/** App connection status, shown beside the wordmark. */
export const status = signal('connecting...');
