import { html, useSignal } from '../../deps.js';
import { activeAgent } from '../../state/agents.js';
import { agentPhase, phaseToLabel } from '../../state/agent-status.js';
import { activePanel, togglePanel } from '../../state/panel.js';
import { activeRunId } from '../../state/runs.js';
import { chatMessages } from '../../state/chat.js';
import { activeSession } from '../../state/sessions.js';
import { sessionLabel } from '../sidebar/session-list.js';
import { IconFolder, IconActivity, IconRuns, IconAudit, IconSliders } from '../../utils/icons.js';
import { AgentEditModal } from '../agent-settings-modal.js';

/**
 * Views that open in the inspector from the session header. Workspace,
 * Timeline and Runs belong to the agent on screen; Audit belongs to the
 * session on screen. System-wide views (Agents, Jobs) open from the
 * session column instead.
 */
const VIEWS = [
    { id: 'workspace', label: 'Workspace', title: 'Workspace files for this agent', Icon: IconFolder },
    { id: 'timeline', label: 'Timeline', title: 'Everything this agent has done, across sessions', Icon: IconActivity },
    { id: 'runs', label: 'Runs', title: 'Runs by this agent', Icon: IconRuns },
    { id: 'audit', label: 'Audit', title: 'Tool decisions recorded for this session', Icon: IconAudit },
];

/**
 * What the agent on screen is doing, as a lamp state and a line of text.
 *
 * A pending approval outranks the run phase: the run is stopped until the
 * operator answers, and "Running shell" would say the opposite.
 */
function agentState(phase, detail, running, waiting) {
    if (waiting > 0) {
        return { lamp: 'hold', text: waiting === 1 ? 'Waiting for your decision' : `Waiting for ${waiting} decisions` };
    }
    // Read agentPhase directly and derive the label inline rather than
    // through the agentStatus computed: that computed has occasionally
    // failed to re-render this component.
    const label = phaseToLabel(phase, detail);
    if (label) return { lamp: 'busy', text: label };
    if (running) return { lamp: 'busy', text: 'Running\u2026' };
    return { lamp: 'idle', text: 'Idle' };
}

/**
 * Header of the work area: which agent this is, what it is doing right
 * now, and the views that inspect it. Hidden when no agent is selected.
 */
export function SessionHeader() {
    const agent = activeAgent.value;
    const { phase, detail } = agentPhase.value;
    const running = !!activeRunId.value;
    const waiting = chatMessages.value.filter(m => m.type === 'approval').length;
    const editOpen = useSignal(false);

    if (!agent) return null;

    const state = agentState(phase, detail, running, waiting);
    const panel = activePanel.value;
    // Name the session beside the agent only when it is one of this
    // agent's own conversations. DMs, jobs, notifications and subagent
    // sessions can belong to someone else, and the context bar below names
    // those; "atlas | job 9f3c" would claim a job that is heph's.
    const session = activeSession.value;
    const ownSession = session
        && session.agent_id === agent.id
        && (session.session_type === 'chat' || session.session_type === 'telegram');

    return html`
        <div class="session-head">
            <div class="session-head-id">
                <span class="lamp lamp--${state.lamp}" aria-hidden="true"></span>
                <h2 class="session-head-agent">${agent.name}</h2>
                ${ownSession && html`
                    <span class="session-head-session" title=${'Session ' + session.id}>${sessionLabel(session)}</span>
                `}
                <span class="agent-status-label session-head-status session-head-status--${state.lamp}">${state.text}</span>
            </div>
            <div class="view-switch" role="group" aria-label="Inspect">
                ${VIEWS.map(({ id, label, title, Icon }) => html`
                    <button class="view-btn ${panel === id ? 'active' : ''}" type="button" key=${id}
                            title=${title}
                            aria-label=${label}
                            aria-pressed=${panel === id}
                            data-opens-view=${id}
                            onClick=${() => togglePanel(id)}>
                        <${Icon} />
                        <span class="view-btn-label">${label}</span>
                    </button>
                `)}
                <button class="view-btn" type="button"
                        title="Model, posture and other settings for this agent"
                        aria-label="Agent settings"
                        onClick=${() => { editOpen.value = true; }}>
                    <${IconSliders} />
                    <span class="view-btn-label">Agent settings</span>
                </button>
            </div>

            ${editOpen.value && html`
                <${AgentEditModal}
                    agent=${agent}
                    onClose=${() => { editOpen.value = false; }} />
            `}
        </div>
    `;
}
