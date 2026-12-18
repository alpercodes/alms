/**
 * The Settings dialog's form, as data.
 *
 * One table describes every field the dialog edits: where it lives in the
 * `GET /settings` response, how the stored value becomes a form value, and
 * when a form value is a change worth sending. The dialog reads the same
 * table three ways:
 *
 *   - `settingsFormFrom(defaults)` fills the form when the dialog opens,
 *   - `buildSettingsPatch(form, defaults)` builds the `PATCH /settings`
 *     body, holding only the fields that differ from the server,
 *   - the `changed` list it returns marks unsaved fields and sections.
 *
 * Kept free of `deps.js` so it runs under Node and Vitest without a DOM.
 *
 * The rules per kind are the ones the dialog has always applied; they are
 * collected here so that "is this field dirty?" and "is this field sent?"
 * can never give two answers.
 */

/** Read `a.b.c` from an object, giving `undefined` for a missing step. */
function read(obj, path) {
    let cur = obj;
    for (const key of path) {
        if (cur == null) return undefined;
        cur = cur[key];
    }
    return cur;
}

/** Write `value` at `a.b.c`, creating the objects on the way. */
function write(obj, path, value) {
    let cur = obj;
    for (let i = 0; i < path.length - 1; i += 1) {
        cur[path[i]] = cur[path[i]] || {};
        cur = cur[path[i]];
    }
    cur[path[path.length - 1]] = value;
}

const numberString = (v) => (v != null ? String(v) : '');

/**
 * Field kinds. `init` turns the stored value into the form value; `delta`
 * returns the wire value to send, or `undefined` for "no change".
 */
const KINDS = {
    /** Whole number. A cleared or non-numeric input leaves the server alone. */
    int: {
        init: numberString,
        delta: (value, stored) => {
            const n = parseInt(value, 10);
            return !isNaN(n) && n !== stored ? n : undefined;
        },
    },
    /** Fraction, for the two compaction thresholds. */
    float: {
        init: numberString,
        delta: (value, stored) => {
            const n = parseFloat(value);
            return !isNaN(n) && n !== stored ? n : undefined;
        },
    },
    /** One of a fixed set. Never sent empty: there is no "unset" choice. */
    choice: (fallback) => ({
        init: (stored) => stored || fallback,
        delta: (value, stored) => (value && value !== (stored || '') ? value : undefined),
    }),
    /** Free text where the empty string is a real value: it clears. */
    text: {
        init: (stored) => stored || '',
        delta: (value, stored) => (value !== (stored || '') ? value : undefined),
    },
    /**
     * Free text the server rejects when empty (the default model and
     * provider: "no server default" is not a runnable state). Trimmed, as
     * the server trims it, so a blank entry is a no-op and not a 422.
     */
    required: {
        init: (stored) => stored || '',
        delta: (value, stored) => {
            const v = value.trim();
            return v && v !== (stored || '') ? v : undefined;
        },
    },
    /** On or off, where the server always reports a value. */
    bool: (fallback) => ({
        init: (stored) => (stored != null ? stored : fallback),
        delta: (value, stored) => (value !== stored ? value : undefined),
    }),
    /**
     * On or off with no "unset" on the wire. Sent only when the operator
     * moved it away from what the form opened with, so a missing stored
     * value never turns into a write nobody asked for.
     */
    toggled: (fallback) => ({
        init: (stored) => (stored != null ? !!stored : fallback),
        delta: (value, stored) => {
            const shown = stored != null ? !!stored : fallback;
            return value !== shown && value !== !!stored ? value : undefined;
        },
    }),
};

const optionalInt = {
    // Blank means "keep the current value"; `0` is a real value and is sent.
    init: numberString,
    delta: (value, stored) => {
        const n = parseInt(value, 10);
        return value !== '' && !isNaN(n) && n !== stored ? n : undefined;
    },
};

/**
 * Every field of the Settings form.
 *
 *   key      name in the form object, and in the `changed` list
 *   section  the dialog section the field is shown in
 *   path     where it sits in both GET /settings and the PATCH body
 */
export const SETTINGS_FIELDS = [
    { key: 'model', section: 'models', path: ['model'], ...KINDS.required },
    { key: 'provider', section: 'models', path: ['provider'], ...KINDS.required },
    { key: 'summaryModel', section: 'summaries', path: ['context', 'summary_model'], ...KINDS.text },
    { key: 'summaryProvider', section: 'summaries', path: ['context', 'summary_provider'], ...KINDS.text },

    { key: 'anthropicThinking', section: 'reasoning', path: ['llm', 'anthropic', 'thinking_budget_tokens'], ...optionalInt },
    { key: 'anthropicCache', section: 'reasoning', path: ['llm', 'anthropic', 'prompt_cache_enabled'], ...KINDS.toggled(true) },
    // `""` is the explicit clear: it resets a stored effort back to none.
    { key: 'openaiEffort', section: 'reasoning', path: ['llm', 'openai', 'reasoning_effort'], ...KINDS.text },
    { key: 'geminiThinking', section: 'reasoning', path: ['llm', 'gemini', 'thinking_budget'], ...optionalInt },
    { key: 'geminiCache', section: 'reasoning', path: ['llm', 'gemini', 'cache_enabled'], ...KINDS.toggled(true) },
    // `0` is passed through so the server's own 422 is what the operator reads.
    { key: 'geminiCacheTtl', section: 'reasoning', path: ['llm', 'gemini', 'cache_ttl_seconds'], ...optionalInt },

    { key: 'strategy', section: 'context', path: ['context', 'strategy'], ...KINDS.choice('truncate') },
    { key: 'maxInputTokens', section: 'context', path: ['context', 'max_input_tokens'], ...KINDS.int },
    { key: 'compactTrigger', section: 'context', path: ['context', 'compact_trigger_pct'], ...KINDS.float },
    { key: 'compactRetain', section: 'context', path: ['context', 'compact_retain_pct'], ...KINDS.float },

    { key: 'shellPolicy', section: 'tools', path: ['tools', 'shell_policy'], ...KINDS.choice('sandboxed') },
    // Stored empty means "no override", and the form shows it empty (with
    // "." as the placeholder). Filling "." in for it would make the form
    // differ from the stored value the moment it opened, and send a write
    // nobody asked for on every save.
    { key: 'sandboxRoot', section: 'tools', path: ['tools', 'sandbox_root'], ...KINDS.text },
    { key: 'toolTimeout', section: 'tools', path: ['tools', 'timeout_secs'], ...KINDS.int },
    { key: 'maxOutputBytes', section: 'tools', path: ['tools', 'max_output_bytes'], ...KINDS.int },

    { key: 'maxMessages', section: 'sessions', path: ['session', 'max_messages'], ...KINDS.int },
    { key: 'maxContextTokens', section: 'sessions', path: ['session', 'max_context_tokens'], ...KINDS.int },
    { key: 'idleTimeout', section: 'sessions', path: ['session', 'idle_timeout_secs'], ...KINDS.int },
    { key: 'autoArchive', section: 'sessions', path: ['session', 'auto_archive'], ...KINDS.bool(true) },
    { key: 'archiveTtl', section: 'sessions', path: ['session', 'archive_ttl_secs'], ...KINDS.int },
];

/** The form as the dialog shows it for a `GET /settings` response. */
export function settingsFormFrom(defaults) {
    const form = {};
    for (const field of SETTINGS_FIELDS) {
        form[field.key] = field.init(read(defaults || {}, field.path));
    }
    return form;
}

/**
 * Diff the form against the server's values.
 *
 * @returns {{ body: object, changed: string[], sections: string[] }}
 *   `body` is the `PATCH /settings` payload (empty when nothing differs),
 *   `changed` the keys of the fields in it, `sections` the dialog sections
 *   those fields are shown in.
 */
export function buildSettingsPatch(form, defaults) {
    const body = {};
    const changed = [];
    const sections = [];
    for (const field of SETTINGS_FIELDS) {
        const value = field.delta(form[field.key], read(defaults || {}, field.path));
        if (value === undefined) continue;
        write(body, field.path, value);
        changed.push(field.key);
        if (!sections.includes(field.section)) sections.push(field.section);
    }
    return { body, changed, sections };
}

/**
 * What the server will say about the form, said before it is asked.
 *
 * These repeat rules the gateway enforces and reports as a 422; the
 * gateway stays the authority and nothing here blocks a save. They exist
 * so the limit is next to the field while the operator is typing, instead
 * of in an error list after the fact.
 *
 * @returns {Record<string, string>} message per field key
 */
export function settingsFormWarnings(form) {
    const warnings = {};
    const num = (key) => (form[key] === '' ? NaN : Number(form[key]));

    const maxInput = num('maxInputTokens');
    if (maxInput <= 0) warnings.maxInputTokens = 'Must be greater than 0.';

    if (form.strategy === 'compact') {
        const trigger = num('compactTrigger');
        const retain = num('compactRetain');
        if (trigger < 0.5 || trigger > 0.95) warnings.compactTrigger = 'Must be between 0.50 and 0.95.';
        if (retain < 0.2 || retain > 0.6) {
            warnings.compactRetain = 'Must be between 0.20 and 0.60.';
        } else if (!isNaN(trigger) && retain > trigger - 0.1 + 1e-9) {
            warnings.compactRetain = `Must be at least 0.10 below the trigger (${form.compactTrigger}).`;
        }
    }

    const maxContext = num('maxContextTokens');
    if (!isNaN(maxInput) && maxContext < maxInput) {
        warnings.maxContextTokens = `Must be at least the context input budget (${maxInput.toLocaleString()}).`;
    }

    if (num('toolTimeout') <= 0) warnings.toolTimeout = 'Must be greater than 0.';
    if (num('geminiCacheTtl') <= 0) warnings.geminiCacheTtl = 'Must be greater than 0.';

    // Provider and model for summaries travel as a pair.
    const hasModel = (form.summaryModel || '').trim() !== '';
    const hasProvider = (form.summaryProvider || '') !== '';
    if (hasModel && !hasProvider) warnings.summaryProvider = 'Choose a provider for the summary model.';
    if (hasProvider && !hasModel) warnings.summaryModel = 'Name a model for the summary provider.';

    return warnings;
}

/**
 * What to tell the operator when a save did not go through whole.
 *
 * Server settings and Debug mode are stored by two requests, so one can be
 * stored while the other is refused. The heading says which is which; a
 * blanket "Not saved." would be false for the half that was.
 *
 * @param {{ok: boolean, reasons: string[]}|null} server  `PATCH /settings`, or null if not sent
 * @param {{ok: boolean, reasons: string[]}|null} debug   `PUT /agents/{id}`, or null if not sent
 * @param {boolean} readBack  the stored settings could be read after the PATCH
 * @returns {{title: string, items: string[]}|null} null when everything was stored and read
 */
export function saveProblem(server, debug, readBack) {
    const serverFailed = !!server && !server.ok;
    const debugFailed = !!debug && !debug.ok;
    const items = [...(server?.reasons || []), ...(debug?.reasons || [])];

    if (serverFailed && debugFailed) return { title: 'Not saved.', items };
    if (serverFailed) {
        return { title: debug ? 'Debug mode saved. Server settings not saved.' : 'Not saved.', items };
    }
    if (debugFailed) {
        return { title: server ? 'Server settings saved. Debug mode not saved.' : 'Debug mode not saved.', items };
    }
    if (server && !readBack) {
        return {
            title: 'Saved, but not read back.',
            items: ['The stored values could not be read from the server, so the fields you changed still show as unsaved. Saving again is harmless and reads them again.'],
        };
    }
    return null;
}
