/**
 * DM Conversation View -- dedicated UI for agent-to-agent DM exchanges.
 *
 * Renders messages as a two-party thread with each agent's messages
 * visually distinguished by side positioning and color accents.
 * The input area is hidden since users cannot inject messages into DMs.
 *
 * Relates to #604.
 */

import { html, useEffect, useRef, useState, signal, effect, renderMarkdown } from '../../deps.js';
import { chatMessages } from '../../state/chat.js';
import { activeSessionId, dmParticipants } from '../../state/sessions.js';
import { activeAgent } from '../../state/agents.js';
import { activeRunId } from '../../state/runs.js';
import { dmPeer } from '../../state/agent-status.js';
import { scrollToBottom } from '../../utils/format.js';
import { decorateCodeBlocks } from '../../utils/decorate-code-blocks.js';
import { ToolRow } from './tool-row.js';
import { ContextDebugRow } from './context-debug-row.js';
import { MessageTimestamp } from './message.js';
import { dmThinkingBuffers } from '../../hooks/use-session-stream.js';
import { cancelDm } from '../../api/sessions.js';
import { DM_END_REASON_LABELS } from '../../utils/constants.js';
import { IconSwap, IconStop } from '../../utils/icons.js';

/** Tracks whether a cancel-DM request is currently in flight.
 *  Module-level: shared across session views. If the user switches
 *  sessions mid-request, the new session may briefly show "Stopping...". */
const cancellingDm = signal(false);

/** Message ids for which the "ungrouped DM tool" fallback warn has already
 *  been emitted. The fallback render path runs inside the message `.map()`,
 *  which re-executes on every re-render — without this guard a single escaped
 *  tool would spam an identical `console.warn` once per render pass. Keyed by
 *  the stable message id so each escaped tool warns exactly once. (#1154) */
const warnedUngroupedToolIds = new Set();

/**
 * Determine which "side" a message belongs to in the DM view.
 * The first participant in the alphabetically-sorted participants array
 * is rendered on the left, the second on the right.
 *
 * @param {object} msg - chat message entry
 * @param {string[]} participants - alphabetically sorted participant names
 * @param {string|null} perspectiveAgent - name of the active agent whose
 *   session we are viewing; used to assign the correct side for messages
 *   without an explicit fromAgent.
 */
function messageSide(msg, participants, perspectiveAgent) {
    // DM messages from peer agents have fromAgent set
    if (msg.fromAgent) {
        return msg.fromAgent === participants[0] ? 'left' : 'right';
    }
    // Agent (assistant) messages without fromAgent: these are from the
    // perspective agent (the active agent whose session we loaded).
    // Use the active agent name to determine which side they belong on,
    // since participants are alphabetically sorted and the perspective
    // agent may be either participants[0] or participants[1].
    if (msg.type === 'agent' || msg.role === 'assistant') {
        if (perspectiveAgent) {
            return perspectiveAgent === participants[0] ? 'left' : 'right';
        }
        return 'left';
    }
    if (msg.type === 'user' || msg.role === 'user') {
        if (perspectiveAgent) {
            // User (incoming peer) messages are on the opposite side
            return perspectiveAgent === participants[0] ? 'right' : 'left';
        }
        return 'right';
    }
    return 'center';
}

function DmMessage({ msg, participants, perspectiveAgent }) {
    const side = messageSide(msg, participants, perspectiveAgent);
    const agentName = msg.fromAgent || (side === 'left' ? participants[0] : participants[1]) || '?';

    const rendered = renderMarkdown(msg.text || '');

    // Code-block copy button (#986) — DM bubbles from agents (the
    // common case in peer-to-peer messaging) get the same decorator
    // pass as regular sealed agent messages. The decorator runs after
    // the inner HTML lands so we can find the `<pre>` elements; pure
    // markdown text without code blocks is a no-op. User-authored DM
    // messages skip the decorator (per the issue: "agent messages
    // only — NOT user messages") since the operator typed the content.
    const isAgentAuthored = msg.type === 'agent' || msg.role === 'assistant';
    const bubbleRef = useRef(null);
    useEffect(() => {
        if (isAgentAuthored) decorateCodeBlocks(bubbleRef.current);
    }, [rendered, isAgentAuthored]);

    // Per-message timestamp on DM bubbles (PR #926 follow-up). Tim's
    // review on PR #926 caught that `ts` was already plumbed onto
    // `dm_message` SSE events and onto persisted DM history (see
    // `history.js`'s isDm branch which sets `ts: m.timestamp`) but never
    // rendered. DM is the primary chat surface — "when did Bob reply?"
    // is exactly what #855 set out to answer — so the timestamp belongs
    // here as much as on regular agent messages. Reuses the
    // `<MessageTimestamp>` component from message.js so the formatting,
    // tooltip, and CSS class stay in lock-step with the main chat view.
    return html`
        <div class="dm-msg dm-msg-${side}">
            <div class="dm-msg-name-row dm-msg-name-row-${side}">
                <div class="dm-msg-name">${agentName}</div>
                <${MessageTimestamp} ts=${msg.ts} />
            </div>
            <div class="dm-msg-bubble markdown-body" ref=${bubbleRef}
                 dangerouslySetInnerHTML=${{ __html: rendered }} />
        </div>
    `;
}

function DmDivider({ text }) {
    return html`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">${text}</span>
        </div>
    `;
}

/**
 * Return true when `thinkingText` is exactly equal (after trimming) to the
 * `message` argument of any `send_message` tool call in `tools`. Used to
 * suppress the thinking-text pane when the model emitted the reply text as
 * a standalone text block immediately before calling `send_message` with
 * the same content -- we do not want to render the same string both as the
 * thinking pane and as the delivered DM bubble. (Fixes #738)
 *
 * Conservative: exact equality only, so legitimate reasoning that happens
 * to echo the message as a substring is preserved.
 *
 * @param {string} thinkingText
 * @param {Array<object>} tools
 * @returns {boolean}
 */
function thinkingMatchesSendMessageContent(thinkingText, tools) {
    if (!thinkingText) return false;
    const trimmed = thinkingText.trim();
    if (!trimmed) return false;
    for (const t of tools || []) {
        if (t.tool !== 'send_message') continue;
        const msg = t.params && typeof t.params.message === 'string'
            ? t.params.message.trim() : '';
        if (msg && msg === trimmed) return true;
    }
    return false;
}

/**
 * Collapsible reasoning block for DM conversations.
 * Groups the agent's thinking text and tool calls for a single run.
 * Collapsed by default; expanding reveals thinking text and ToolRow components.
 */
function DmReasoningBlock({ runId, agentName, thinkingText, tools, status, isLive }) {
    const [expanded, setExpanded] = useState(false);

    // For live blocks, read accumulated thinking text from the signal buffer.
    const liveThinking = isLive ? (dmThinkingBuffers.value.get(runId) || '') : '';
    const rawThinking = thinkingText || liveThinking;

    // Some models emit their reply as a plain text block AND then call
    // `send_message` with the exact same string -- duplicating the content
    // once as "thinking" and once as the delivered message. Detect that
    // case and suppress the thinking display so the UI shows the message
    // only once (as the DM bubble). Fixes #738.
    const thinkingIsDuplicate = thinkingMatchesSendMessageContent(rawThinking, tools);
    const displayThinking = thinkingIsDuplicate ? '' : rawThinking;

    // Visible tools: hide successful send_message (the DM bubble is already shown).
    // Show send_message while running (with spinner) or on failure.
    const visibleTools = (tools || []).filter(
        t => !(t.tool === 'send_message' && t.status === 'done')
    );
    const toolCount = visibleTools.length;

    // Hide only when the run produced no tool calls at all AND no thinking
    // text — this is the "notification-only" / "empty run" shape that has
    // no per-turn affordance to carry. Runs that fired any tool (including
    // a hidden send_message-done) represent a real agent turn and must
    // always render the collapsible header, even when the chain-of-thought
    // is empty or deduped against the reply body. Without this rule the
    // collapsible blinks in and out across turns depending on whether the
    // model emitted reasoning text identical to the reply (#1076).
    const hadAnyTool = (tools || []).length > 0;
    if (!isLive && !hadAnyTool && (!displayThinking || !displayThinking.trim())) {
        return null;
    }

    const blockClass = 'dm-reasoning-block'
        + (status === 'failed' ? ' dm-reasoning-block--failed' : '')
        + (isLive ? ' dm-reasoning-block--live' : '');
    const label = agentName
        ? `${agentName} worked: ${toolCount} tool call${toolCount !== 1 ? 's' : ''}`
        : `Agent worked: ${toolCount} tool call${toolCount !== 1 ? 's' : ''}`;

    return html`
        <div class=${blockClass}>
            <button class="dm-reasoning-header" type="button" aria-expanded=${expanded}
                    onClick=${() => setExpanded(!expanded)}>
                <span class="chev dm-reasoning-toggle" aria-hidden="true"></span>
                <span class="dm-reasoning-summary">${label}</span>
                ${isLive && html`<span class="dm-reasoning-spinner" />`}
            </button>
            ${expanded && html`
                <div class="dm-reasoning-body">
                    ${displayThinking && displayThinking.trim() && html`
                        <pre class="dm-reasoning-thinking">${displayThinking}</pre>
                    `}
                    ${visibleTools.map(t => html`
                        <${ToolRow} key=${t.id} ...${t} />
                    `)}
                </div>
            `}
        </div>
    `;
}

/**
 * Cancel the active DM conversation on the current session.
 * Calls POST /sessions/{session_id}/cancel-dm, disables the button
 * while in flight, and lets the dm_conversation_ended SSE event
 * handle clearing DM state.
 */
async function handleCancelDm() {
    const sessionId = activeSessionId.value;
    if (!sessionId || cancellingDm.value) return;
    cancellingDm.value = true;
    try {
        await cancelDm(sessionId);
        // Success -- the dm_conversation_ended SSE event will handle
        // clearing activeRunId/dmPeer/agentPhase and appending the
        // "conversation ended" banner.
    } catch (err) {
        console.error('[cancel-dm] failed:', err);
    } finally {
        cancellingDm.value = false;
    }
}

export function DmConversationView() {
    const messagesRef = useRef(null);
    const participants = dmParticipants.value;

    // Auto-scroll when messages change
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

    const msgs = chatMessages.value;
    const perspectiveAgent = activeAgent.value ? activeAgent.value.name : null;
    const label = participants.length >= 2
        ? `${participants[0]} and ${participants[1]}`
        : 'DM conversation';

    // Show the cancel button when the DM has an active run or dmPeer is set
    // (meaning agents are conversing). The button is hidden when idle.
    const hasActiveRun = !!activeRunId.value;
    const hasDmPeer = !!dmPeer.value;
    const showCancel = hasActiveRun || hasDmPeer;
    const isCancelling = cancellingDm.value;

    return html`
        <div class="context-bar dm-view-header">
            <span class="dm-view-header-icon"><${IconSwap} /></span>
            <span class="dm-view-header-label">${label}</span>
            <span class="tag dm-view-header-badge">Read-only</span>
        </div>
        <div class="dm-thread" ref=${messagesRef}>
            ${msgs.length === 0 && html`
                <div class="empty-state">No messages in this conversation yet.</div>
            `}
            ${msgs.map(m => {
                if (m.type === 'dm_ended') {
                    const text = `Conversation ended: ${m.reason || 'ended'}`;
                    return html`<${DmDivider} key=${m.id} text=${text} />`;
                }
                if (m.type === 'system') {
                    return html`<${DmDivider} key=${m.id} text=${m.text} />`;
                }
                if (m.type === 'notification') {
                    const md = m.metadata || {};
                    if (md.type === 'dm_ended_notification') {
                        const reason = DM_END_REASON_LABELS[md.reason] || md.reason || 'ended';
                        // #1258: an errored end carries its failure text here
                        // because no notification run explains it any more.
                        const text = md.detail
                            ? `DM with ${md.peer || 'unknown'} ended: ${reason} (${md.detail})`
                            : `DM with ${md.peer || 'unknown'} ended: ${reason}`;
                        return html`<${DmDivider} key=${m.id} text=${text} />`;
                    }
                    return html`<${DmDivider} key=${m.id} text=${m.text} />`;
                }
                if (m.type === 'error') {
                    return html`<div key=${m.id} class="dm-msg dm-msg-center"><div class="dm-msg-error">${m.text}</div></div>`;
                }
                if (m.type === 'tokens') {
                    return null; // suppress token badges in DM view
                }
                if (m.type === 'thinking') {
                    // Queued runs show a distinct message so the user knows
                    // the agent hasn't started processing yet. (#691)
                    let thinkLabel = 'Thinking\u2026';
                    if (m.pending) {
                        thinkLabel = 'Sending\u2026';
                    } else if (m.queuedBehind > 0) {
                        // 1-indexed: queuedBehind === 1 means "next up".
                        // Source: run_created.queued_behind (initial) and
                        // run_queue_position SSE decrements (#831).
                        thinkLabel = `Queued, position ${m.queuedBehind}\u2026`;
                    } else if (m.source) {
                        // Show which agent is thinking when source info is available.
                        // DM thinking messages carry source like "peer:AgentName".
                        const name = m.source.startsWith('peer:') ? m.source.slice(5) : m.source;
                        if (name) thinkLabel = `${name} is thinking\u2026`;
                    }
                    return html`<div key=${m.id} class="dm-msg dm-msg-center"><div class="dm-msg-thinking">${thinkLabel}</div></div>`;
                }
                if (m.type === 'warning') {
                    return html`<${DmDivider} key=${m.id} text=${m.text || 'Warning'} />`;
                }
                if (m.type === 'run_boundary') {
                    // Completed runs are the normal case -- skip them to
                    // reduce noise.  Only show failed/cancelled boundaries.
                    if (!m.status || m.status === 'completed') return null;
                    const label = m.status === 'failed' ? 'run failed'
                        : m.status === 'cancelled' ? 'run cancelled'
                        : `run ${m.status}`;
                    return html`<${DmDivider} key=${m.id} text=${label} />`;
                }
                if (m.type === 'subagent_completed') {
                    const text = `Subagent '${m.name || 'subagent'}' ${m.status === 'fail' ? 'failed' : 'completed'}`;
                    return html`<${DmDivider} key=${m.id} text=${text} />`;
                }
                if (m.type === 'job_completed') {
                    return html`<${DmDivider} key=${m.id} text=${`Job '${m.jobName || 'job'}' ${m.status || 'completed'}`} />`;
                }
                if (m.type === 'context_debug') {
                    // Debug-mode context-window snapshot. The runtime emits
                    // one `context_debug` event per agent turn, and DM
                    // sessions alternate turns between two agents on the
                    // same session — the panel header carries `agentName`
                    // (e.g. "Context sent to LLM (alpha)" vs "(beta)") so
                    // back-to-back snapshots from the two perspectives stay
                    // visually unambiguous. Without this branch the event
                    // landed in `chatMessages` (via `use-session-stream.js`)
                    // but the DM renderer dropped it on the floor, so the
                    // PR's "DM sessions covered" acceptance criterion
                    // didn't actually hold. (#1003 / Codex review on #1015)
                    return html`<${ContextDebugRow} key=${m.id} ...${m} />`;
                }
                if (m.type === 'dm_reasoning') {
                    return html`<${DmReasoningBlock} key=${m.id} ...${m} />`;
                }
                if (m.type === 'tool') {
                    if (m.tool === 'send_message') {
                        // Successful send_message content already rendered as DmMessage
                        // via dm_message SSE (live) / persisted session messages (reload).
                        // Only show the tool row if it errored so the user sees the failure.
                        if (m.status === 'done' && !m.error) return null;
                    }
                    // Defensive fallback for tool entries that could not be
                    // grouped into a `dm_reasoning` block — i.e. they have
                    // no `runId`. Post-#1076 the grouping no longer requires
                    // `isReasoning`, so every tool with a `runId` lands
                    // inside its block; B9 (#1154) further absorbs run-less
                    // tools into the run they directly follow during
                    // `groupDmReasoningBlocks`. By the time a tool reaches
                    // THIS branch it has both no runId AND no adjacent run to
                    // attribute it to — i.e. this path is supposed to be
                    // dead. Instrument it loudly so any future regression
                    // that lets a tool escape its collapsible (the "tool
                    // calls render outside the block" symptom) is visible in
                    // the console instead of silently shipping. (#1154)
                    //
                    // Gate on a module-level Set so each escaped tool warns
                    // ONCE, not once per render pass — this branch runs inside
                    // the render `.map()`, which re-executes on every signal
                    // write. (Tim review nit, #1154)
                    if (!warnedUngroupedToolIds.has(m.id)) {
                        warnedUngroupedToolIds.add(m.id);
                        console.warn(
                            '[DmConversationView] ungrouped DM tool rendered as a '
                            + 'standalone sibling row — this fallback is meant to be '
                            + 'dead post-#1076/#1154. Tool:', m.tool, 'id:', m.id,
                            'runId:', m.runId,
                        );
                    }
                    //
                    // Tool messages don't have fromAgent, so attribute them
                    // to the perspective agent (whose run produced the tool
                    // call). This matches the assistant-message side
                    // assignment logic in messageSide() for messages without
                    // fromAgent. (#652)
                    const toolSide = messageSide(
                        { type: 'agent', role: 'assistant' },
                        participants,
                        perspectiveAgent,
                    );
                    const toolAgentName = toolSide === 'left'
                        ? participants[0] : participants[1];
                    return html`
                        <div key=${m.id} class="dm-msg dm-msg-${toolSide} dm-msg-tool-row">
                            <div class="dm-msg-name">${toolAgentName || '?'}</div>
                            <${ToolRow} ...${m} />
                        </div>
                    `;
                }
                if (m.type === 'image') {
                    const side = messageSide(m, participants, perspectiveAgent);
                    const agentName = m.fromAgent || (side === 'left' ? participants[0] : participants[1]) || '?';
                    // Image DMs share the same name + timestamp row as text
                    // bubbles (PR #926 Tim re-review nit 2). Image DMs are
                    // a primary chat surface — "when did Bob send this?"
                    // matters as much for an image as for text — so the
                    // same `.dm-msg-name-row` flex wrapper applies. The
                    // shared `<MessageTimestamp>` returns null for falsy
                    // `ts`, so older history without timestamps degrades
                    // gracefully into a single-name row.
                    return html`
                        <div key=${m.id} class="dm-msg dm-msg-${side}">
                            <div class="dm-msg-name-row dm-msg-name-row-${side}">
                                <div class="dm-msg-name">${agentName}</div>
                                <${MessageTimestamp} ts=${m.ts} />
                            </div>
                            <div class="dm-msg-bubble">
                                ${m.url
                                    ? html`<img src=${m.url} alt=${m.alt || ''} class="dm-msg-image" />`
                                    : `[Image${m.alt ? ': ' + m.alt : ''}]`
                                }
                            </div>
                        </div>
                    `;
                }
                if (m.type === 'user' || m.type === 'agent') {
                    return html`<${DmMessage} key=${m.id} msg=${m} participants=${participants} perspectiveAgent=${perspectiveAgent} />`;
                }
                return null;
            })}
        </div>
        <div class="dm-view-footer">
            ${showCancel
                ? html`
                    <button class="btn btn-quiet btn-danger dm-cancel-btn" type="button"
                            disabled=${isCancelling}
                            title="Stop this DM conversation"
                            aria-label="Stop conversation"
                            onClick=${handleCancelDm}>
                        <${IconStop} />
                        ${isCancelling ? 'Stopping\u2026' : 'Stop conversation'}
                    </button>
                `
                : html`
                    <span class="dm-view-footer-text">Two agents are talking to each other here. You can read it, not reply in it.</span>
                `
            }
        </div>
    `;
}
