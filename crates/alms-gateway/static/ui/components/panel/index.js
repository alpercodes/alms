import { html } from '../../deps.js';
import { activePanel, activePanelTab, togglePanel } from '../../state/panel.js';
import { AgentsTab } from './agents-tab.js';
import { WorkspaceTab } from './workspace-tab.js';
import { JobsTab } from './jobs-tab.js';
import { AuditTab } from './audit-tab.js';
import { RunsTab } from './runs-tab.js';
import { TimelineTab } from './timeline-tab.js';
import { IconX } from '../../utils/icons.js';

/**
 * Every view the inspector can show, in the order of the tab strip:
 * the agent on screen first, then the session, then the whole system.
 */
const TABS = [
    { id: 'workspace', label: 'Workspace' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'runs', label: 'Runs' },
    { id: 'audit', label: 'Audit' },
    { id: 'agents', label: 'Agents' },
    { id: 'jobs', label: 'Jobs' },
];

function TabBody({ tab }) {
    if (tab === 'agents') return html`<${AgentsTab} />`;
    if (tab === 'workspace') return html`<${WorkspaceTab} />`;
    if (tab === 'runs') return html`<${RunsTab} />`;
    if (tab === 'jobs') return html`<${JobsTab} />`;
    if (tab === 'audit') return html`<${AuditTab} />`;
    if (tab === 'timeline') return html`<${TimelineTab} />`;
    return null;
}

/**
 * Close the inspector and hand focus back to the control that opens the
 * view it was showing, so a keyboard user is not dropped on <body>.
 */
function closePanel() {
    const view = activePanel.value;
    activePanel.value = null;
    const visible = (el) => el && el.getClientRects().length > 0;
    // At narrow widths the Agents and Jobs buttons live in the closed
    // drawer, so there is no visible opener to return to. The menu button
    // that opens the drawer is the nearest thing to one.
    const opener = Array.from(document.querySelectorAll(`[data-opens-view="${view}"]`)).find(visible)
        || [document.querySelector('.topbar [aria-controls="sidebar"]')].find(visible);
    if (opener) opener.focus({ preventScroll: true });
}

/**
 * Escape closes the inspector, but never from inside a field. The
 * Workspace editor, the Jobs prompt and the new-agent name hold their
 * drafts in component state, so closing the inspector throws them away,
 * and an Escape there usually means "cancel this edit" or ends an IME
 * composition, not "close the panel".
 */
function onPanelKeyDown(e) {
    if (e.key !== 'Escape' || e.isComposing) return;
    if (e.target.closest('textarea, input, select, [contenteditable="true"]')) return;
    e.stopPropagation();
    closePanel();
}

function selectTab(id) {
    // togglePanel closes the panel when asked for the tab already showing.
    // A tab strip must not do that: choosing the current tab is a no-op.
    if (activePanel.value !== id) togglePanel(id);
}

/** Arrow keys move between tabs, as a tablist is expected to behave. */
function onTabKeyDown(e) {
    // Move from the tab that has focus; fall back to the selected one.
    const focused = TABS.findIndex(t => 'panel-tab-' + t.id === e.target.id);
    const idx = focused >= 0 ? focused : TABS.findIndex(t => t.id === activePanelTab.value);
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = TABS.length - 1;
    if (next < 0) return;
    e.preventDefault();
    selectTab(TABS[next].id);
    // Focus by id rather than by the selected state: the DOM update that
    // flips aria-selected lands a frame later, the button is already there.
    const btn = document.getElementById('panel-tab-' + TABS[next].id);
    if (btn) btn.focus();
}

/**
 * The inspector: one side panel for every secondary view. Its tab strip
 * lists all six, so moving from Runs to Audit is one click instead of
 * closing the panel and finding the other entry point.
 */
export function PanelContainer() {
    if (!activePanel.value) return null;
    const current = activePanelTab.value;

    return html`
        <aside id="panel" class="open" aria-label="Inspector"
               onKeyDown=${onPanelKeyDown}>
            <div class="panel-header">
                <div class="panel-tabs" role="tablist" aria-label="Inspector views"
                     onKeyDown=${onTabKeyDown}>
                    ${TABS.map(t => html`
                        <button class="panel-tab ${current === t.id ? 'active' : ''}" type="button"
                                key=${t.id}
                                role="tab"
                                id=${'panel-tab-' + t.id}
                                aria-selected=${current === t.id}
                                aria-controls="panel-body"
                                tabindex=${current === t.id ? 0 : -1}
                                onClick=${() => selectTab(t.id)}>${t.label}</button>
                    `)}
                </div>
                <button class="icon-btn panel-close-btn" type="button"
                        title="Close inspector" aria-label="Close inspector"
                        onClick=${closePanel}><${IconX} /></button>
            </div>
            <div class="panel-body" id="panel-body" role="tabpanel"
                 aria-labelledby=${'panel-tab-' + current}>
                <${TabBody} tab=${current} />
            </div>
        </aside>
    `;
}
