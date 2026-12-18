import { html, computed } from '../../deps.js';
import { SessionList } from './session-list.js';
import { sidebarOpen, closeSidebar, status, openSettings } from '../../state/layout.js';
import { activePanel, togglePanel } from '../../state/panel.js';
import { serverDefaults } from '../../state/settings.js';
import { theme, toggleTheme } from '../../state/theme.js';
import { bootRetryAvailable, runBoot } from '../../state/loading.js';
import { streamDead, streamStopped } from '../../state/stream-health.js';
import { IconGear, IconSun, IconMoon, IconUsers, IconCalendar, IconX } from '../../utils/icons.js';

/**
 * The posture shown beside the wordmark is the **server default**, the
 * one layer that is global. An agent's own posture is on its record in the
 * Agents view; per-run overrides were removed in the #941 pivot.
 */
const serverPosture = computed(() => serverDefaults.value.posture || 'guarded');

const POSTURE_HINTS = {
    guarded: 'Server default posture: runs you start ask for approval before any tool call that is not auto-approved',
    autonomous: 'Server default posture: tool calls run without asking for approval',
    full_control: 'Server default posture: tool calls run without asking for approval',
};

/**
 * Map the app status onto a lamp state.
 *
 * `value` is the boot status, which stays "connected" once the first load
 * succeeds. `streamsDown` is the live-update state: when the event streams
 * have been failing to connect for a while, what is on screen may be stale,
 * and "Connected" next to the banner that says so would contradict it.
 * The console keeps reconnecting in the background, and the line says that;
 * `streamsStopped` is the rarer case where a stream has stopped for good
 * and only the banner's Reconnect brings it back.
 */
export function statusLamp(value, streamsDown = false) {
    if (value === 'connected' && streamsDown) return 'hold';
    if (value === 'connected') return 'ok';
    if (value === 'running') return 'busy';
    if (value === 'error' || value === 'offline') return 'fail';
    return 'idle';
}

export function statusText(value, streamsDown = false, streamsStopped = false) {
    if (value === 'connected' && streamsDown) {
        return streamsStopped ? 'Live updates stopped' : 'Reconnecting…';
    }
    if (value === 'connected') return 'Connected';
    if (value === 'offline') return 'Gateway unreachable';
    if (value === 'connecting...') return 'Connecting';
    return value;
}

/**
 * Open a system-wide view from the session column. On narrow viewports
 * this column is a drawer that sits above the inspector, so it has to
 * get out of the way or the view opens underneath it, dimmed and out of
 * reach. `closeSidebar` is a no-op at desktop widths.
 */
function openView(id) {
    const fromDrawer = sidebarOpen.value;
    togglePanel(id);
    closeSidebar();
    if (!fromDrawer) return;
    // The button that had focus is hidden with the drawer, which would
    // leave a keyboard user on <body>. Put focus on the tab of the view
    // that just opened, or on the menu button if this closed the view.
    // Wait for the frame in which the inspector renders.
    requestAnimationFrame(() => {
        const target = document.getElementById('panel-tab-' + id)
            || document.querySelector('.topbar [aria-controls="sidebar"]');
        if (target) target.focus({ preventScroll: true });
    });
}

/** Escape closes the drawer and returns focus to the button that opened it. */
function onDrawerKeyDown(e) {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    closeSidebar();
    const opener = document.querySelector('.topbar [aria-controls="sidebar"]');
    if (opener) opener.focus({ preventScroll: true });
}

/**
 * The session column: wordmark and gateway state at the top, every
 * session in the middle, system-wide views and preferences at the foot.
 *
 * System-wide views (Agents, Jobs) open from here because they are not
 * about the session on screen. Views scoped to the current agent or
 * session open from the session header instead.
 */
export function Sidebar() {
    const posture = serverPosture.value;
    const open = sidebarOpen.value;
    const panel = activePanel.value;
    return html`
        ${open && html`<div class="sidebar-backdrop" onClick=${closeSidebar}></div>`}
        <aside id="sidebar" class=${open ? 'sidebar-open' : ''} aria-label="Sessions and system"
               onKeyDown=${open ? onDrawerKeyDown : undefined}>
            <div class="side-head">
                <h1 class="wordmark">ALMS</h1>
                <span id="posture-badge" class="tag posture-${posture}"
                      title=${POSTURE_HINTS[posture] || 'Server default posture'}>${posture}</span>
                <button class="icon-btn side-theme" type="button"
                        title=${theme.value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                        aria-label=${theme.value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                        onClick=${toggleTheme}>
                    ${theme.value === 'dark' ? html`<${IconSun} />` : html`<${IconMoon} />`}
                </button>
                <button class="icon-btn side-close" type="button" aria-label="Close sessions"
                        onClick=${closeSidebar}><${IconX} /></button>
            </div>
            <div class="side-status">
                <span class="lamp lamp--${statusLamp(status.value, streamDead.value)}" aria-hidden="true"></span>
                <!-- While the streams are down the stream-dead banner
                     (role="alert") is what announces it. This line shows the
                     same words for sighted readers but drops its
                     role="status" for that time, so a screen reader hears
                     the event once, not twice. SetupBar in app.js does the
                     same. -->
                <span id="status" role=${streamDead.value ? undefined : 'status'}>${statusText(status.value, streamDead.value, streamStopped.value)}</span>
                ${bootRetryAvailable.value && html`
                    <button class="retry-btn" type="button" onClick=${runBoot}>Retry</button>
                `}
            </div>

            <${SessionList} />

            <nav class="side-nav" aria-label="System">
                <button class="side-nav-btn ${panel === 'agents' ? 'active' : ''}" type="button"
                        aria-pressed=${panel === 'agents'}
                        data-opens-view="agents"
                        onClick=${() => openView('agents')}>
                    <${IconUsers} /><span>Agents</span>
                </button>
                <button class="side-nav-btn ${panel === 'jobs' ? 'active' : ''}" type="button"
                        aria-pressed=${panel === 'jobs'}
                        data-opens-view="jobs"
                        onClick=${() => openView('jobs')}>
                    <${IconCalendar} /><span>Jobs</span>
                </button>
                <button class="side-nav-btn settings-btn" type="button"
                        onClick=${openSettings}>
                    <${IconGear} /><span>Settings</span>
                </button>
            </nav>
        </aside>
    `;
}
