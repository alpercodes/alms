import { html, useEffect, useSignal } from '../../deps.js';
import { agents, activeAgentId, replaceAgents } from '../../state/agents.js';
import { expandedAgentId } from '../../state/sessions.js';
import { serverDefaults } from '../../state/settings.js';
import { activePanelTab } from '../../state/panel.js';
import { listAgents, createAgent, deleteAgent, setDefaultAgent } from '../../api/agents.js';
import { switchAgent } from '../../hooks/use-boot.js';
import { ModelDisplay, ProviderDisplay } from '../../utils/model-display.js';
import { normalizeAgentName, validateNormalizedAgentName } from '../../utils/agent-name.js';
import { shouldActivateFromClick, shouldActivateFromKey } from '../../utils/card-activation.js';
import { AgentEditModal } from '../agent-settings-modal.js';

async function refreshAgents() {
    try {
        const data = await listAgents();
        replaceAgents(data.agents || data || []);
    } catch (err) {
        console.error('[agents] fetch failed:', err);
    }
}

function AgentCard({ agent, isActive, onEdit }) {
    const error = useSignal('');
    const confirming = useSignal(false);
    const deleteTimer = useSignal(null);
    const serverModelId = serverDefaults.value.model || '';
    const serverProvider = serverDefaults.value.provider || '';

    // Card-root activation — clicking anywhere on the card (or pressing
    // Enter / Space when focused) selects this agent. Nested action
    // buttons below call `stopPropagation()` so a click on them doesn't
    // also fire this handler. (#983)
    //
    // The card uses `role="option"` inside a parent `role="listbox"` to
    // match the session-list a11y pattern (sidebar/session-list.js). Both
    // are selectable lists — keeping the role / aria attribute pair
    // (option + aria-selected) consistent means a screen reader hears
    // the same shape on both views. Enter / Space activation (rather
    // than arrow-key navigation) matches session-list too — neither
    // listbox implements roving-tabindex; both are tabbed-into and
    // activated like buttons. That's slightly off-script for listbox
    // semantics but the divergence is consistent across the codebase.
    const onCardClick = (e) => {
        if (!shouldActivateFromClick(e)) return;
        switchAgent(agent.id);
    };
    const onCardKeyDown = (e) => {
        // Only when the card itself has focus. Enter or Space on a button
        // inside the card (Edit, Make default, Delete) bubbles up here, and
        // the preventDefault below would cancel that button's click: Enter
        // on Edit used to select the agent instead of opening the editor.
        if (e.target !== e.currentTarget) return;
        if (!shouldActivateFromKey(e)) return;
        e.preventDefault();
        switchAgent(agent.id);
    };

    const onDeleteClick = (e) => {
        // Don't bubble up to the card-root activation. (#983)
        if (e) e.stopPropagation();
        confirming.value = true;
        // Auto-revert after 3 seconds if not confirmed
        deleteTimer.value = setTimeout(() => { confirming.value = false; }, 3000);
    };

    const onDeleteConfirm = async (e) => {
        if (e) e.stopPropagation();
        if (deleteTimer.value) { clearTimeout(deleteTimer.value); deleteTimer.value = null; }
        confirming.value = false;
        try {
            await deleteAgent(agent.id);
            await refreshAgents();
            if (agent.id === activeAgentId.value) {
                const def = agents.value.find(a => a.is_default);
                const next = def || agents.value[0] || null;
                if (next) {
                    switchAgent(next.id);
                } else {
                    activeAgentId.value = null;
                    // Clear sidebar accordion expansion alongside the
                    // active agent so the just-deleted agent's id
                    // doesn't linger as the expanded one. switchAgent
                    // handles the non-empty branch via its own re-sync.
                    expandedAgentId.value = null;
                }
            }
        } catch (err) {
            error.value = err.error?.message || err.message || 'Delete failed';
        }
    };

    const onDeleteCancel = (e) => {
        if (e) e.stopPropagation();
        if (deleteTimer.value) { clearTimeout(deleteTimer.value); deleteTimer.value = null; }
        confirming.value = false;
    };

    const onSetDefault = async (e) => {
        if (e) e.stopPropagation();
        try {
            await setDefaultAgent(agent.id);
            await refreshAgents();
        } catch (err) {
            error.value = err.error?.message || err.message || 'Failed';
        }
    };

    const onEditClick = (e) => {
        if (e) e.stopPropagation();
        onEdit(agent);
    };

    return html`
        <div class="agent-card ${isActive ? 'active' : ''}"
             role="option"
             tabindex="0"
             aria-label=${'Select agent ' + agent.name}
             aria-selected=${isActive ? 'true' : 'false'}
             onClick=${onCardClick}
             onKeyDown=${onCardKeyDown}>
            <div class="agent-card-header">
                <span class="agent-card-name">${agent.name}</span>
                ${agent.is_default && html`<span class="agent-badge">default</span>`}
            </div>
            <div class="agent-card-meta agent-card-meta--model">
                <span class="agent-card-meta-label">Model</span>
                <${ModelDisplay} value=${agent.model} defaultValue=${serverModelId} />
            </div>
            ${agent.provider && html`
                <div class="agent-card-meta agent-card-meta--provider">
                    <span class="agent-card-meta-label">Provider</span>
                    <${ProviderDisplay} value=${agent.provider} defaultValue=${serverProvider} />
                </div>
            `}
            ${agent.posture && html`
                <div class="agent-card-meta agent-card-meta--posture">
                    <span class="agent-card-meta-label">Posture</span>
                    <span>${agent.posture}</span>
                </div>
            `}
            ${error.value && html`<div class="agent-error">${error.value}</div>`}
            <div class="agent-card-actions">
                <button class="agent-card-btn" onClick=${onEditClick}>Edit</button>
                ${!agent.is_default && html`
                    <button class="agent-card-btn" onClick=${onSetDefault}>Make default</button>
                `}
                ${confirming.value
                    ? html`
                        <button class="agent-card-btn agent-card-btn--danger agent-card-btn--confirm" onClick=${onDeleteConfirm}>Confirm delete</button>
                        <button class="agent-card-btn" onClick=${onDeleteCancel}>Cancel</button>
                    `
                    : html`<button class="agent-card-btn agent-card-btn--danger" onClick=${onDeleteClick}>Delete</button>`
                }
            </div>
        </div>
    `;
}

export function AgentsTab() {
    const newName = useSignal('');
    const error = useSignal('');
    const loading = useSignal(false);
    const editingAgent = useSignal(null);

    useEffect(() => {
        if (activePanelTab.value === 'agents') refreshAgents();
    }, [activePanelTab.value]);

    // The input is lenient — we accept whatever the operator types and
    // normalize on submit. The preview line below the input shows the
    // name that will actually be sent to the backend so there are no
    // surprises after Create is clicked. See `utils/agent-name.js` for the
    // normalization rules and #978 for the UX motivation. Since #2 the
    // operator's capitalization is part of the name and survives — typing
    // "Atlas" creates "Atlas", so the preview stays hidden for it.
    const normalized = normalizeAgentName(newName.value);
    const rawTrimmed = (newName.value || '').trim();
    // Only show the preview when (a) the operator has typed something
    // and (b) the normalized form actually differs from the raw input
    // (otherwise it's just visual noise — they already see the name).
    const showPreview = rawTrimmed !== '' && normalized !== rawTrimmed;

    const onCreate = async () => {
        const name = normalizeAgentName(newName.value);
        if (!name) {
            // Either the field was empty or every char got stripped (e.g. "!!!").
            // Surface the same "name required" path the backend would for empty.
            if ((newName.value || '').trim() === '') {
                error.value = 'Agent name is required';
            } else {
                error.value = 'Agent name must contain at least one letter or digit';
            }
            return;
        }
        // Mirror the post-normalization rules from
        // `crates/alms-core/src/registry.rs::validate_agent_name` —
        // length cap, reserved names, UUID shape. Catching these
        // client-side keeps the inline-error UX consistent with the
        // empty / all-invalid paths above instead of leaking the raw
        // backend 400 message.
        const validation = validateNormalizedAgentName(name);
        if (validation) {
            error.value = validation.message;
            return;
        }
        error.value = '';
        loading.value = true;
        try {
            const resp = await createAgent({ name });
            if (!resp.id) {
                console.warn('[agents] POST /agents returned no id for agent:', name, resp);
            }
            newName.value = '';
            await refreshAgents();
        } catch (err) {
            error.value = err.error?.message || err.message || 'Failed to create agent';
        } finally {
            loading.value = false;
        }
    };

    return html`
        <div class="agent-list-container">
            <div class="agent-create-row">
                <input type="text" placeholder="New agent name..."
                       aria-label="Agent name"
                       value=${newName.value}
                       onInput=${e => { newName.value = e.target.value; }}
                       onKeyDown=${e => { if (e.key === 'Enter') onCreate(); }} />
                <button class="agent-card-btn agent-create-btn" onClick=${onCreate}
                        disabled=${loading.value}>
                    ${loading.value ? 'Creating\u2026' : 'Create agent'}
                </button>
            </div>
            ${showPreview && html`
                <div class="agent-create-preview">
                    Will be saved as: <code>${normalized}</code>
                </div>
            `}

            ${error.value && html`<div class="agent-error">${error.value}</div>`}

            <div class="agent-list" role="listbox" aria-label="Agents">
                ${agents.value.length === 0
                    ? html`<div class="empty-state">No agents</div>`
                    : agents.value.map(a => html`
                        <${AgentCard} key=${a.id} agent=${a}
                                      isActive=${a.id === activeAgentId.value}
                                      onEdit=${(agent) => { editingAgent.value = agent; }} />
                    `)
                }
            </div>

            ${editingAgent.value && html`
                <${AgentEditModal}
                    agent=${editingAgent.value}
                    onClose=${() => { editingAgent.value = null; }} />
            `}
        </div>
    `;
}
