import { html } from '../deps.js';
import { activeAgent } from '../state/agents.js';
import { sidebarOpen, toggleSidebar, status } from '../state/layout.js';
import { IconMenu, IconX } from '../utils/icons.js';
import { statusLamp, statusText } from './sidebar/index.js';
import { activeSession } from '../state/sessions.js';
import { streamDead, streamStopped } from '../state/stream-health.js';
import { sessionLabel } from './sidebar/session-list.js';

/**
 * Top bar for narrow viewports.
 *
 * At desktop widths the session column carries the wordmark, the
 * connection state and every system control, so there is no global header
 * to spend a row on. Below the narrow breakpoint that column becomes a
 * drawer, and this bar is what opens it. CSS hides the bar on wide
 * viewports.
 */
export function TopBar() {
    const agent = activeAgent.value;
    const open = sidebarOpen.value;
    const session = activeSession.value;
    const ownSession = session && agent
        && session.agent_id === agent.id
        && (session.session_type === 'chat' || session.session_type === 'telegram');
    return html`
        <header class="topbar">
            <button class="icon-btn" type="button"
                    aria-label=${open ? 'Close sessions' : 'Open sessions'}
                    aria-expanded=${open}
                    aria-controls="sidebar"
                    onClick=${toggleSidebar}>
                ${open ? html`<${IconX} />` : html`<${IconMenu} />`}
            </button>
            <span class="topbar-title">
                ${agent ? agent.name : 'ALMS'}
                ${ownSession && html`<span class="topbar-session">${sessionLabel(session)}</span>`}
            </span>
            <span class="lamp lamp--${statusLamp(status.value, streamDead.value)}" aria-hidden="true"></span>
            <span class="topbar-status">${statusText(status.value, streamDead.value, streamStopped.value)}</span>
        </header>
    `;
}
