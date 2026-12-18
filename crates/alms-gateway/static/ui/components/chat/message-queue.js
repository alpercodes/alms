import { html } from '../../deps.js';
import { messageQueue } from '../../state/queue.js';
import { activeSessionId } from '../../state/sessions.js';
import { saveQueue } from '../../state/composer-storage.js';
import { IconX } from '../../utils/icons.js';

function removeQueued(index) {
    const next = messageQueue.value.filter((_, i) => i !== index);
    messageQueue.value = next;
    // Mirror the in-memory mutation into per-session storage so the
    // operator's manual removal survives a session-switch round-trip.
    // (#975)
    saveQueue(activeSessionId.value, next);
}

export function MessageQueue() {
    const queue = messageQueue.value;
    if (queue.length === 0) return null;

    return html`
        <div id="message-queue">
            ${queue.map((item, i) => html`
                <div class="queued-msg">
                    <span class="tag queued-msg-label">Queued</span>
                    <span class="queued-msg-text">${item.text}</span>
                    <button class="icon-btn queued-msg-remove" type="button"
                            title="Remove from queue" aria-label="Remove queued message"
                            onClick=${() => removeQueued(i)}><${IconX} /></button>
                </div>
            `)}
        </div>
    `;
}
