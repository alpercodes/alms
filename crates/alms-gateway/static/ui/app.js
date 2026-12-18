import { html, render, effect, useEffect, useRef } from './deps.js';
import { boot } from './hooks/use-boot.js';
import { TopBar } from './components/header.js';
import { Sidebar, statusLamp, statusText } from './components/sidebar/index.js';
import { theme, toggleTheme } from './state/theme.js';
import { Message, ImageMessage, ThinkingMessage, ErrorMessage, WarningMessage, SystemMessage, DmEndedMessage, RunBoundary, TokenBadge } from './components/chat/message.js';
import { ToolRow, ToolGroup } from './components/chat/tool-row.js';
import { ContextDebugRow } from './components/chat/context-debug-row.js';
import { ApprovalCard } from './components/chat/approval-card.js';
import { JobCompletionCard } from './components/chat/job-completion-card.js';
import { SubagentCompletionCard } from './components/chat/subagent-completion-card.js';
import { MessageQueue } from './components/chat/message-queue.js';
import { InputArea } from './components/chat/input-area.js';
import { chatMessages } from './state/chat.js';
import { PanelContainer } from './components/panel/index.js';
import { SettingsModal } from './components/settings-modal.js';
import { SummaryFailureBanner } from './components/chat/summary-failure-banner.js';
import { OnboardingView } from './components/onboarding.js';
import { agents, activeAgent } from './state/agents.js';
import { isDmSession, isNotificationSession, isInternalSession, activeSession, activeSessionId, activeSessionOwnerName } from './state/sessions.js';
import { SubagentBar } from './components/chat/subagent-bar.js';
import { parentSessionId, navigateToParentSession } from './state/subagents.js';
import { activeRunId } from './state/runs.js';
import { isCancelPending, requestSubagentCancel, dismissSubagentCancel, confirmSubagentCancel } from './state/subagent-cancel.js';
import { DM_END_REASON_LABELS } from './utils/constants.js';
import { SessionHeader } from './components/chat/session-header.js';
import { DecisionStrip } from './components/chat/decision-strip.js';
import { status, settingsOpen, settingsSection, openSettings, closeSettings } from './state/layout.js';
import { IconArrowLeft, IconBell, IconCalendar, IconBranch, IconGear, IconSun, IconMoon } from './utils/icons.js';
import { DmConversationView } from './components/chat/dm-conversation-view.js';
import { scrollToBottom } from './utils/format.js';
import { visibleTranscriptRows } from './utils/transcript-rows.js';
import { sessionSwitchLoading, agentSwitchLoading, bootRetryAvailable, setRunBoot, runBoot } from './state/loading.js';
import { StreamDeadBanner } from './components/stream-banner.js';
import { installOnlineReconnectListener, streamDead, streamStopped } from './state/stream-health.js';

// ── Dynamic page title ──
effect(() => {
    const agent = activeAgent.value;
    document.title = agent ? `ALMS - ${agent.name}` : 'ALMS';
});


/**
 * Group consecutive tool messages for parallel display.
 * Returns the original array with consecutive tool runs replaced by
 * group marker objects ({ _isToolGroup: true, tools: [...], key }).
 * Single-tool runs are left as-is (ToolGroup renders them unwrapped).
 */
function groupMessages(msgs) {
    const result = [];
    let i = 0;
    while (i < msgs.length) {
        if (msgs[i].type === 'tool') {
            const group = [];
            while (i < msgs.length && msgs[i].type === 'tool') {
                group.push(msgs[i]);
                i++;
            }
            if (group.length > 1) {
                result.push({
                    _isToolGroup: true,
                    key: 'tg-' + group[0].id,
                    tools: group,
                });
            } else {
                result.push(group[0]);
            }
        } else {
            result.push(msgs[i]);
            i++;
        }
    }
    return result;
}

// ── Work area ──

/** Icon and wording for the sessions the operator can read but not write to. */
function internalSessionMeta(session, notifActive, ownerName) {
    // Job sessions carry the OWNING agent's name (#1212): the Jobs group in
    // the session column is cross-agent, so without it the bar can't tell
    // whose job the operator is reading. Resolved via
    // `activeSessionOwnerName` (session envelope agent_id -> agents list),
    // mirroring the "{agent} notifications" wording on notification sessions.
    if (notifActive) {
        return {
            Icon: IconBell,
            label: session?.agent_name ? session.agent_name + ' notifications' : 'Notification session',
        };
    }
    if (session?.session_type === 'job') {
        return { Icon: IconCalendar, label: ownerName ? ownerName + ' job session' : 'Job session' };
    }
    if (session?.session_type === 'subagent') {
        return { Icon: IconBranch, label: 'Subagent session' };
    }
    return { Icon: IconGear, label: 'Internal session' };
}

function Transcript({ messagesRef, internalActive }) {
    // Compute grouping inline — useMemo with signal.value as a dependency
    // can miss updates because @preact/signals may re-render the component
    // through an optimised path that skips hook re-evaluation, causing
    // tool messages added to chatMessages to never appear in the render
    // output.  groupMessages is O(n) on a small array, so the cost of
    // recomputing on every render is negligible.
    //
    // visibleTranscriptRows leaves out the "Thinking" row of a run that is
    // stopped for a decision, and nothing else.
    const visible = visibleTranscriptRows(chatMessages.value);
    const grouped = groupMessages(visible);

    return html`
        <div id="messages" class="transcript" role="log" aria-live="polite" ref=${messagesRef}>
            ${chatMessages.value.length === 0 && html`
                <div class="empty-state">
                    ${internalActive
                        ? 'Nothing has happened in this session yet.'
                        : 'Nothing here yet. Tell the agent what to do, below.'
                    }
                </div>
            `}
            ${grouped.map((item) => {
                if (item._isToolGroup) {
                    return html`
                        <${ToolGroup} key=${item.key} count=${item.tools.length}>
                            ${item.tools.map(t => html`<${ToolRow} key=${t.id} ...${t} />`)}
                        <//>
                    `;
                }
                const m = item;
                if (m.type === 'user' || m.type === 'agent') {
                    return html`<${Message} key=${m.id} type=${m.type} text=${m.text} sealed=${m.sealed} fromAgent=${m.fromAgent} reasoning=${m.reasoning} ts=${m.ts} />`;
                }
                if (m.type === 'tool') {
                    return html`<${ToolRow} key=${m.id} ...${m} />`;
                }
                if (m.type === 'context_debug') {
                    return html`<${ContextDebugRow} key=${m.id} ...${m} />`;
                }
                if (m.type === 'approval') {
                    return html`<${ApprovalCard} key=${m.id} ...${m} />`;
                }
                if (m.type === 'job_completed') {
                    return html`<${JobCompletionCard} key=${m.id} jobName=${m.jobName} status=${m.status} summary=${m.summary} ts=${m.ts} runId=${m.runId} truncated=${m.truncated} jobSessionUuid=${m.jobSessionUuid} jobSessionId=${m.jobSessionId} />`;
                }
                if (m.type === 'subagent_completed') {
                    return html`<${SubagentCompletionCard} key=${m.id}
                        name=${m.name} task=${m.task} status=${m.status}
                        toolCount=${m.toolCount} durationMs=${m.durationMs}
                        sessionId=${m.sessionId} summary=${m.summary} />`;
                }
                if (m.type === 'image') {
                    return html`<${ImageMessage} key=${m.id}
                        role=${m.role} fromAgent=${m.fromAgent} ts=${m.ts}
                        url=${m.url} alt=${m.alt} />`;
                }
                if (m.type === 'error') {
                    return html`<${ErrorMessage} key=${m.id} text=${m.text} code=${m.code} />`;
                }
                if (m.type === 'warning') {
                    return html`<${WarningMessage} key=${m.id} id=${m.id} text=${m.text} code=${m.code} />`;
                }
                if (m.type === 'run_boundary') {
                    return html`<${RunBoundary} key=${m.id} status=${m.status} error=${m.error} />`;
                }
                if (m.type === 'system') {
                    return html`<${SystemMessage} key=${m.id} text=${m.text} />`;
                }
                if (m.type === 'dm_ended') {
                    return html`<${DmEndedMessage} key=${m.id} peer=${m.peer} reason=${m.reason} detail=${m.detail} />`;
                }
                if (m.type === 'notification') {
                    // Synthetic system markers restored from session history.
                    // Route to the correct visual component based on metadata.type.
                    const md = m.metadata || {};
                    if (md.type === 'dm_ended_notification') {
                        return html`<${DmEndedMessage} key=${m.id} peer=${md.peer || 'unknown'} reason=${DM_END_REASON_LABELS[md.reason] || md.reason || 'conversation ended'} detail=${md.detail} />`;
                    }
                    // Other synthetic markers: render as system message
                    return html`<${SystemMessage} key=${m.id} text=${m.text} />`;
                }
                if (m.type === 'tokens') {
                    return html`<${TokenBadge} key=${m.id} usage=${m.usage} />`;
                }
                if (m.type === 'thinking') {
                    return html`<${ThinkingMessage} key=${m.id}
                        pending=${m.pending} queuedBehind=${m.queuedBehind} source=${m.source} />`;
                }
                return null;
            })}
        </div>
    `;
}

/**
 * Bar above a subagent's transcript: the way back to the session that
 * started it, and the control that stops it while it is still running.
 */
function SubagentBreadcrumb() {
    const sessionId = activeSessionId.value;
    return html`
        <div class="context-bar sa-breadcrumb">
            <button class="btn btn-quiet sa-breadcrumb-btn" type="button" onClick=${() => navigateToParentSession()}>
                <${IconArrowLeft} />
                Back to parent session
            </button>
            ${activeRunId.value && (isCancelPending(sessionId)
                ? html`
                    <span class="sa-cancel-confirm-group sa-breadcrumb-cancel" role="group"
                          aria-label="Confirm cancel subagent"
                          onKeyDown=${(e) => { if (e.key === 'Escape') { e.preventDefault(); dismissSubagentCancel(); } }}>
                        <span class="sa-cancel-confirm-label">Cancel this subagent?</span>
                        <button class="sa-confirm-btn sa-confirm-yes" type="button"
                                title="Yes, cancel this subagent"
                                onClick=${() => confirmSubagentCancel(sessionId)}>Yes</button>
                        <button class="sa-confirm-btn sa-confirm-no" type="button"
                                title="No, keep it running"
                                onClick=${() => dismissSubagentCancel()}>No</button>
                    </span>
                `
                : html`
                    <button class="btn btn-quiet btn-danger sa-breadcrumb-cancel-btn sa-breadcrumb-cancel" type="button"
                            title="Cancel this subagent"
                            onClick=${() => requestSubagentCancel(sessionId)}>
                        Cancel subagent
                    </button>
                `
            )}
        </div>
    `;
}

function WorkArea() {
    const messagesRef = useRef(null);

    // Auto-scroll when messages change.
    // Use effect() from @preact/signals instead of useEffect with
    // [chatMessages.value] -- under the optimised re-render path,
    // Preact can skip hook re-evaluation and the useEffect would
    // never fire.  effect() subscribes directly to the signal graph.
    //
    // The scroll is deferred via requestAnimationFrame so it runs
    // after Preact has committed the new DOM elements.  Without this,
    // scrollHeight still reflects the old content and the container
    // does not scroll to the bottom when switching sessions (#562).
    useEffect(() => {
        let rafId = 0;
        const dispose = effect(() => {
            chatMessages.value; // subscribe to the signal
            cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                scrollToBottom(messagesRef.current);
            });
        });
        return () => { cancelAnimationFrame(rafId); dispose(); };
    }, []);

    const loading = agentSwitchLoading.value || sessionSwitchLoading.value;
    const dmActive = isDmSession.value;
    const internalActive = isInternalSession.value;
    const notifActive = isNotificationSession.value;
    const session = activeSession.value;
    const internal = internalSessionMeta(session, notifActive, activeSessionOwnerName.value);
    const internalTypeCls = session?.session_type ? 'internal-session-' + session.session_type : '';

    return html`
        <main id="chat">
            <${SessionHeader} />
            <${SummaryFailureBanner} sessionId=${activeSessionId.value} onOpenSettings=${() => openSettings('summaries')} />
            ${loading && html`
                <div id="messages" class="transcript" role="log" aria-live="polite">
                    <div class="loading-state">
                        ${agentSwitchLoading.value ? 'Loading agent\u2026' : 'Loading session\u2026'}
                    </div>
                </div>
            `}
            ${!loading && dmActive && html`<${DmConversationView} />`}
            ${!loading && !dmActive && html`
                ${internalActive && html`
                    <div class="context-bar internal-session-header ${internalTypeCls}">
                        <span class="internal-session-header-icon"><${internal.Icon} /></span>
                        <span class="internal-session-header-label">${internal.label}</span>
                        <span class="tag internal-session-header-badge">Read-only</span>
                    </div>
                `}
                ${parentSessionId.value && html`<${SubagentBreadcrumb} />`}
                <${Transcript} messagesRef=${messagesRef} internalActive=${internalActive} />
                <${MessageQueue} />
                <${SubagentBar} />
                <${DecisionStrip} />
                ${internalActive
                    ? html`
                        <div class="internal-session-footer">
                            <span class="internal-session-footer-text">
                                Agents write this session. You can read it, not reply in it.
                            </span>
                        </div>
                    `
                    : html`<${InputArea} />`
                }
            `}
        </main>
    `;
}


/**
 * Bar above first-run setup. With no agents there is no session column,
 * so the things it would carry have to live here: the connection state
 * and its Retry (an unreachable gateway also shows up as "no agents"),
 * the theme switch, and Settings.
 */
function SetupBar() {
    return html`
        <header class="setup-bar">
            <h1 class="wordmark">ALMS</h1>
            <span class="lamp lamp--${statusLamp(status.value, streamDead.value)}" aria-hidden="true"></span>
            <!-- Not a live region while the stream-dead banner is up: the
                 banner announces it, once. See Sidebar. -->
            <span id="status" role=${streamDead.value ? undefined : 'status'}>${statusText(status.value, streamDead.value, streamStopped.value)}</span>
            ${bootRetryAvailable.value && html`
                <button class="retry-btn" type="button" onClick=${runBoot}>Retry</button>
            `}
            <span class="setup-bar-spacer"></span>
            <button class="icon-btn" type="button"
                    aria-label=${theme.value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                    title=${theme.value === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                    onClick=${toggleTheme}>
                ${theme.value === 'dark' ? html`<${IconSun} />` : html`<${IconMoon} />`}
            </button>
            <button class="btn btn-quiet settings-btn" type="button" onClick=${openSettings}>
                <${IconGear} />
                Settings
            </button>
        </header>
    `;
}

function App() {
    const hasAgents = agents.value.length > 0;
    return html`
        <${StreamDeadBanner} />
        ${hasAgents
            ? html`
                <${TopBar} />
                <div id="main">
                    <${Sidebar} />
                    <${WorkArea} />
                    <${PanelContainer} />
                </div>`
            : html`
                <${SetupBar} />
                <${OnboardingView} />`
        }
        <${SettingsModal} open=${settingsOpen.value} section=${settingsSection.value} onClose=${closeSettings} />
    `;
}

// Mount and boot
render(html`<${App} />`, document.getElementById('app'));

function doRunBoot() {
    bootRetryAvailable.value = false;
    status.value = 'connecting...';
    boot().then(() => {
        status.value = 'connected';
    }).catch(() => {
        status.value = 'offline';
        bootRetryAvailable.value = true;
    });
}

// Register so other modules can trigger a retry via the loading module
setRunBoot(doRunBoot);

// Wire `window.addEventListener('online', ...)` once at boot so a
// browser online transition automatically re-arms both SSE streams
// (#907). The handler is idempotent — calling it when the streams
// are already healthy is a cheap reset of the retry counters.
installOnlineReconnectListener();

doRunBoot();
