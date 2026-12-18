import { html, useSignal, useRef, useEffect, renderMarkdown } from '../../deps.js';
import { activeMessageAuthorName } from '../../state/sessions.js';
import { filterMessages } from '../../state/chat-actions.js';
import { fmtMessageTime } from '../../utils/format.js';
import { decorateCodeBlocks } from '../../utils/decorate-code-blocks.js';
import { IconX } from '../../utils/icons.js';

/**
 * Per-message timestamp (#855) — small grey text rendered next to the
 * author label. The full ISO string is exposed as a `title` attribute so
 * hovering reveals precise debug info. Returns null when no timestamp is
 * available, so callers can render unconditionally without leaving an
 * empty span behind.
 */
export function MessageTimestamp({ ts }) {
    if (!ts) return null;
    const formatted = fmtMessageTime(ts);
    if (!formatted) return null;
    return html`<span class="msg-timestamp" title=${ts}>${formatted}</span>`;
}

/**
 * Provider-neutral reasoning / extended-thinking panel.
 *
 * Populated by the `reasoning_delta` SSE stream from the Anthropic
 * extended-thinking adapter (issue #767). Designed so #768
 * (OpenAI/DeepSeek/xAI) and #769 (Gemini) can reuse the same event type
 * and component without changes — the only thing that varies between
 * providers is where the text comes from.
 *
 * Defaults to **collapsed** per issue #767's UX requirement — extended
 * thinking is usually noise the user doesn't want to see until they ask.
 */
export function ReasoningPanel({ text, live }) {
    const expanded = useSignal(false);
    if (!text) return null;
    const onToggle = () => { expanded.value = !expanded.value; };
    const sizeHint = text.length > 0 ? `${text.length.toLocaleString()} characters` : '';
    const title = live ? 'Thinking\u2026' : 'Reasoning';
    return html`
        <div class="reasoning-panel ${live ? 'reasoning-panel--live' : ''} ${expanded.value ? 'reasoning-panel--open' : ''}">
            <button class="reasoning-panel-toggle" type="button" onClick=${onToggle}
                    aria-expanded=${expanded.value}>
                <span class="chev reasoning-panel-arrow" aria-hidden="true"></span>
                <span class="reasoning-panel-title">${title}</span>
                <span class="reasoning-panel-hint">${sizeHint}</span>
            </button>
            ${expanded.value && html`
                <div class="reasoning-panel-body">
                    <pre class="reasoning-panel-text">${text}</pre>
                </div>
            `}
        </div>
    `;
}

/**
 * Sealed-agent-message Markdown body — wraps the
 * `dangerouslySetInnerHTML` block so we can attach a ref and run the
 * code-block copy-button decorator after the inner HTML lands. (#986)
 *
 * The decorator is idempotent and side-effecting; running it inside a
 * useEffect ties the work to mount + html-prop changes, so a future
 * code path that hot-swaps the body text (no current callsite) still
 * gets the new blocks decorated.
 */
function MarkdownBody({ html: htmlStr }) {
    const ref = useRef(null);
    useEffect(() => {
        decorateCodeBlocks(ref.current);
    }, [htmlStr]);
    return html`
        <div class="msg-body markdown-body" ref=${ref}
             dangerouslySetInnerHTML=${{ __html: htmlStr }} />
    `;
}

/**
 * The author label for a row of authored content — the one definition of the
 * #1277 rule, shared by `Message` and `ImageMessage`.
 *
 * `activeMessageAuthorName` is the agent that OWNS the active session,
 * falling back to the sidebar's active agent only where that is provably the
 * same agent (#1212, #1277). Job / subagent sessions are cross-agent
 * read-only surfaces that don't switch the active agent when opened, so
 * `activeAgent` can name a completely different agent than the one whose
 * session is on screen. It resolves to null rather than guessing, and an
 * unresolved author then renders no name at all rather than borrowing the
 * sidebar's selection.
 *
 * DM rows carry a `fromAgent` name and use it directly, so the user can see
 * which agent sent the message. (#546)
 *
 * This is a shared function rather than a rule each row restates because the
 * restatements are what #1277 was: the copy in `app.js`'s message-list
 * `.map()` is reachable by no test, so it could drift back to `activeAgent`
 * with the whole suite still green.
 */
function authorLabel(isUser, fromAgent) {
    // Read unconditionally, exactly as the inline call sites did — this read
    // is what subscribes the rendering component to owner changes.
    const agentName = activeMessageAuthorName.value;
    // The operator's own rows say "You"; an agent's rows carry its name. An
    // author that cannot be resolved renders blank, never a borrowed name.
    return isUser ? 'You'
        : fromAgent ? fromAgent
        : (agentName || '');
}

export function Message({ type, role, text, sealed, fromAgent, reasoning, ts }) {
    const cls = type === 'user' ? 'user' : 'agent';
    const label = authorLabel(type === 'user', fromAgent);
    const streaming = type === 'agent' && sealed === false;
    // The reasoning panel renders above the visible text for both streaming
    // and sealed messages. When empty it renders nothing, so we can
    // include it unconditionally here.
    const panel = (type === 'agent' && reasoning)
        ? html`<${ReasoningPanel} text=${reasoning} live=${streaming} />`
        : null;

    // Reasoning-only assistant turns (extended thinking with no body text,
    // e.g. when the model emits only thinking + tool_use blocks) would
    // otherwise leave an empty `<div class="msg-body markdown-body">` below
    // the reasoning panel — the .msg-body border-left + padding renders that
    // empty element as an orphan white-line stub. Suppress the body element
    // entirely when there's no text to show. (#853)
    const hasBody = typeof text === 'string' && text.trim().length > 0;

    // Per-message timestamp (#855) sits in the same row as the author
    // label so it stays unobtrusive and matches the conventional
    // Slack/Discord pattern. Suppressed while a message is still streaming
    // — the agent hasn't actually "spoken" yet, so the timestamp would
    // attach itself to a partial response.
    const showTs = ts && !streaming;

    // Render Markdown for sealed (finished) agent messages only.
    // While streaming, use plain text with pre-wrap to avoid running
    // marked.parse() + DOMPurify.sanitize() on every animation frame.
    if (type === 'agent' && sealed) {
        const rendered = hasBody ? renderMarkdown(text) : '';
        return html`
            <div class="msg ${cls}">
                <div class="msg-label-row">
                    <div class="msg-label">${label}</div>
                    ${showTs && html`<${MessageTimestamp} ts=${ts} />`}
                </div>
                ${panel}
                ${hasBody && html`<${MarkdownBody} html=${rendered} />`}
            </div>
        `;
    }

    return html`
        <div class="msg ${cls}">
            <div class="msg-label-row">
                <div class="msg-label">${label}</div>
                ${showTs && html`<${MessageTimestamp} ts=${ts} />`}
            </div>
            ${panel}
            ${(hasBody || streaming) && html`
                <div class="msg-body ${streaming ? 'streaming-cursor' : ''}">${text}</div>
            `}
        </div>
    `;
}

/**
 * Chat image row (#546).
 *
 * Lifted out of the message-list `.map()` in `app.js` for the same reason as
 * `ThinkingMessage` below: inline in `App` it carried a hand-copy of the
 * `Message` label rule, and no test in `frontend/` imports `app.js` at all,
 * so that copy could be reverted to `activeAgent` — the #1277 defect itself
 * — with the entire suite still green. Here it shares `authorLabel` with
 * `Message`, so there is one rule and one harness.
 *
 * `role` is the stored message role; a DM image also carries `fromAgent`, and
 * those render as agent rows (on the correct side, under the sender's name)
 * even though the role that delivered them is `user`.
 */
export function ImageMessage({ role, fromAgent, ts, url, alt }) {
    const isUser = role === 'user' && !fromAgent;
    const cls = isUser ? 'user' : 'agent';
    const label = authorLabel(isUser, fromAgent);
    return html`
        <div class="msg ${cls}">
            <div class="msg-label-row">
                <div class="msg-label">${label}</div>
                ${ts && html`<${MessageTimestamp} ts=${ts} />`}
            </div>
            <div class="msg-body">
                ${url
                    ? html`<img class="msg-image" src=${url} alt=${alt || ''} />`
                    : `[Image${alt ? ': ' + alt : ''}]`
                }
                ${alt && html`<div class="msg-image-caption">${alt}</div>`}
            </div>
        </div>
    `;
}

/**
 * Live "thinking" / queue-state indicator for an in-flight run.
 *
 * Lifted out of the message-list `.map()` in `app.js` so its author label
 * reads the same `activeMessageAuthorName` computed as `Message` above,
 * from the same file. It previously read `activeAgent` directly — the
 * #1277 defect one branch over. A subagent drill-down with a live run is a
 * designed state (the breadcrumb renders a "Cancel subagent" control for
 * exactly that case), and on it this indicator named the PARENT.
 *
 * `'Agent'` is kept as the neutral placeholder rather than degrading to a
 * blank label the way the authored-content labels do. This row is transient
 * run status, not something an agent said, and the codebase already
 * prefers a neutral literal over a blank for the same "cannot name the
 * reasoner" case (`Agent worked` in `dm-conversation-view.js`, #1162).
 * It is unambiguous for the same reason `(subagent)` is: `validate_agent_name`
 * rejects uppercase, so `Agent` can never be a registered agent's name.
 */
export function ThinkingMessage({ pending, queuedBehind, source }) {
    let label = 'Thinking';
    let indicatorClass = 'thinking-indicator';
    if (pending) {
        label = 'Sending';
        indicatorClass = 'pending-indicator';
    } else if (queuedBehind > 0) {
        // 1-indexed: queuedBehind === 1 means "next up".
        // Source: run_created.queued_behind (initial)
        // and run_queue_position SSE decrements (#831).
        label = `Queued, position ${queuedBehind}`;
        indicatorClass = 'queued-indicator';
    } else if (source && source.startsWith('peer:')) {
        label = 'Replying to message from ' + source.slice(5);
    } else if (source === 'job') {
        label = 'Running scheduled job';
    } else if (source === 'subagent') {
        label = 'Processing subagent result';
    }
    const authorName = activeMessageAuthorName.value || 'Agent';
    return html`
        <div class="msg agent msg--status">
            <div class="msg-label-row">
                <div class="msg-label">${authorName}</div>
            </div>
            <div class="msg-body ${indicatorClass}">${label}</div>
        </div>
    `;
}

export function TokenBadge({ usage }) {
    if (!usage) return null;
    const p = usage.prompt_tokens || 0;
    const c = usage.completion_tokens || 0;
    if (p + c === 0) return null;
    // reasoning_tokens is only present when the provider reports chain-of-thought
    // usage separately (OpenAI o-series, DeepSeek R1, xAI reasoning variants).
    // Absent for non-reasoning runs; in that case the badge keeps its old shape.
    const r = usage.reasoning_tokens;
    const n = (v) => v.toLocaleString();
    const reasoningPart = (typeof r === 'number' && r > 0) ? `, ${n(r)} reasoning` : '';
    return html`<div class="msg-tokens">${n(p)} tokens in, ${n(c)} out${reasoningPart}</div>`;
}

export function ErrorMessage({ text, code }) {
    const codeCls = code ? `msg-error--${code.toLowerCase()}` : '';
    return html`
        <div class="msg msg-error ${codeCls}" data-code=${code || ''}>
            <div class="msg-error-body">
                <div class="msg-error-title">Error</div>
                <div class="msg-error-text">${text}</div>
            </div>
        </div>
    `;
}

export function WarningMessage({ id, text, code }) {
    const collapsed = useSignal(false);
    const dismissed = useSignal(false);

    if (dismissed.value) return null;

    const onToggle = () => { collapsed.value = !collapsed.value; };
    const onDismiss = (e) => {
        e.stopPropagation();
        dismissed.value = true;
        if (id) filterMessages(m => m.id !== id);
    };

    const collapsedCls = collapsed.value ? 'msg-warning--collapsed' : '';
    return html`
        <div class="msg msg-warning ${collapsedCls}" data-code=${code || ''}>
            <div class="msg-warning-body">
                <div class="msg-warning-header" onClick=${onToggle}>
                    <div class="msg-warning-title">Warning</div>
                    ${code && html`<span class="msg-warning-code">${code}</span>`}
                    <button class="msg-warning-toggle" type="button"
                            title=${collapsed.value ? 'Expand' : 'Collapse'}
                            aria-label=${collapsed.value ? 'Expand warning' : 'Collapse warning'}
                            aria-expanded=${!collapsed.value}>
                        <span class="chev ${collapsed.value ? '' : 'chev--open'}" aria-hidden="true"></span>
                    </button>
                    <button class="msg-warning-dismiss" type="button" onClick=${onDismiss}
                            title="Dismiss" aria-label="Dismiss warning">
                        <${IconX} />
                    </button>
                </div>
                ${!collapsed.value && html`
                    <div class="msg-warning-text">${text}</div>
                `}
            </div>
        </div>
    `;
}

export function SystemMessage({ text }) {
    return html`
        <div class="msg-system">
            ${text}
        </div>
    `;
}

/**
 * Run boundary divider -- rendered between runs to show where one run
 * ended and the next began.
 *
 * Completed runs render as a very subtle thin line with no text (the
 * normal/expected case does not need a label).  Failed and cancelled
 * runs keep the labeled treatment since those are actionable.
 *
 * Props:
 *   status - 'completed' | 'cancelled' | 'failed'
 *   error  - optional error message (for failed runs)
 */
export function RunBoundary({ status, error }) {
    // Completed runs: subtle thin-line separator, no text.
    if (!status || status === 'completed') {
        return html`<div class="run-boundary run-boundary--completed" />`;
    }

    const statusCls = status === 'failed' ? 'run-boundary--failed'
        : status === 'cancelled' ? 'run-boundary--cancelled'
        : '';
    const label = status === 'failed' ? 'run failed'
        : status === 'cancelled' ? 'run cancelled'
        : `run ${status}`;
    return html`
        <div class="run-boundary ${statusCls}">
            <span class="run-boundary-label">${label}</span>
        </div>
        ${status === 'failed' && error && html`
            <div class="run-boundary-error">${error}</div>
        `}
    `;
}

// `detail` (#1258) is the failure text of an errored end. Interrupted DM ends
// no longer start a notification run that would explain itself in prose, so
// this banner is the only place the operator can read why the conversation
// stopped. Omitted for every other end, where the banner stays as it was.
export function DmEndedMessage({ peer, reason, detail }) {
    return html`
        <div class="dm-ended-banner">
            <span class="dm-ended-label">DM conversation with ${peer} ended</span>
            <span class="dm-ended-reason">${reason}</span>
            ${detail && html`<span class="dm-ended-detail">${detail}</span>`}
        </div>
    `;
}
