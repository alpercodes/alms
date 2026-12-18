import { html, computed } from '../../deps.js';
import { SessionList } from './session-list.js';
import { sidebarOpen, closeSidebar, status, openSettings } from '../../state/layout.js';
import { activePanel, togglePanel } from '../../state/panel.js';
import { serverDefaults } from '../../state/settings.js';
import { theme, toggleTheme } from '../../state/theme.js';
import { bootRetryAvailable, runBoot } from '../../state/loading.js';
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

/** Map the app status string onto a lamp state. */
export function statusLamp(value) {
    if (value === 'connected') return 'ok';
    if (value === 'running') return 'busy';
    if (value === 'error' || value === 'offline') return 'fail';
    return 'idle';
}

export function statusText(value) {
    if (value === 'connected') return 'Connected';
    if (value === 'offline') return 'Gateway unreachable';
    if (value === 'connecting...') return 'Connecting';
    return value;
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
        <aside id="sidebar" class=${open ? 'sidebar-open' : ''} aria-label="Sessions and system">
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
            <div class="side-status" role="status">
                <span class="lamp lamp--${statusLamp(status.value)}" aria-hidden="true"></span>
                <span id="status">${statusText(status.value)}</span>
                ${bootRetryAvailable.value && html`
                    <button class="retry-btn" type="button" onClick=${runBoot}>Retry</button>
                `}
            </div>

            <${SessionList} />

            <nav class="side-nav" aria-label="System">
                <button class="side-nav-btn ${panel === 'agents' ? 'active' : ''}" type="button"
                        aria-pressed=${panel === 'agents'}
                        onClick=${() => togglePanel('agents')}>
                    <${IconUsers} /><span>Agents</span>
                </button>
                <button class="side-nav-btn ${panel === 'jobs' ? 'active' : ''}" type="button"
                        aria-pressed=${panel === 'jobs'}
                        onClick=${() => togglePanel('jobs')}>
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
