/**
 * The Agent settings dialog's form, as data.
 *
 * `agentFormFrom(agent)` fills the form from a stored agent record and
 * `buildAgentPatch(form, agent)` turns the form back into the
 * `PUT /agents/{id}` body, holding only what differs from the record. The
 * dialog uses the same diff to mark unsaved fields, so "is this field
 * dirty?" and "is this field sent?" cannot give two answers.
 *
 * Kept free of `deps.js` so it runs under Node and Vitest without a DOM.
 */
import { debugModePatchDelta } from './debug-mode-patch.js';

/**
 * How a stored budget override reads as a choice:
 *
 *   null / undefined   'inherit'  no override; the server default applies
 *   0                  'disable'  switched off for this agent
 *   any positive       'custom'   this agent's own value
 */
export function modeFromBudget(value) {
    if (value == null) return 'inherit';
    if (value === 0) return 'disable';
    return 'custom';
}

const budgetDraft = (value) => (value && value > 0 ? String(value) : '');

/** The form as the dialog shows it for an agent record. */
export function agentFormFrom(agent) {
    return {
        description: agent.description || '',
        model: agent.model || '',
        provider: agent.provider || '',
        posture: agent.posture || '',

        // Each reasoning knob is a mode and a draft, kept apart so that
        // choosing Custom does not fall back to Inherit while the value
        // is still empty.
        thinkingMode: modeFromBudget(agent.thinking_budget_tokens),
        thinkingDraft: budgetDraft(agent.thinking_budget_tokens),
        // `reasoning_effort` has no "off": '' inherits, anything else overrides.
        effort: agent.reasoning_effort || '',
        geminiMode: modeFromBudget(agent.gemini_thinking_budget),
        geminiDraft: budgetDraft(agent.gemini_thinking_budget),

        summaryProvider: agent.summary_provider || '',
        summaryModel: agent.summary_model || '',

        debugMode: !!agent.debug_mode,

        // The token itself never leaves the server; `has_telegram` is all
        // the record says. So the form holds an intent, not a value.
        telegramAction: 'keep', // 'keep' | 'set' | 'remove'
        telegramToken: '',
    };
}

/** Body keys per form field, for marking what is unsaved. */
const FIELD_OF = {
    description: 'description',
    model: 'model',
    provider: 'provider',
    posture: 'posture',
    thinking_budget_tokens: 'thinking',
    clear_thinking_budget_tokens: 'thinking',
    reasoning_effort: 'effort',
    clear_reasoning_effort: 'effort',
    gemini_thinking_budget: 'gemini',
    clear_gemini_thinking_budget: 'gemini',
    summary_provider: 'summaryProvider',
    clear_summary_provider: 'summaryProvider',
    summary_model: 'summaryModel',
    clear_summary_model: 'summaryModel',
    debug_mode: 'debugMode',
    telegram_token: 'telegram',
};

/** The dialog section each field is shown in. */
const SECTION_OF = {
    description: 'general',
    model: 'general',
    provider: 'general',
    posture: 'general',
    thinking: 'reasoning',
    effort: 'reasoning',
    gemini: 'reasoning',
    summaryProvider: 'summaries',
    summaryModel: 'summaries',
    telegram: 'telegram',
    debugMode: 'debug',
};

/** One budget knob: a value, a `clear_*` flag, or nothing. Never two. */
function budgetDelta(body, key, mode, draft, current) {
    if (mode === 'inherit') {
        if (current != null) body[`clear_${key}`] = true;
    } else if (mode === 'disable') {
        if (current !== 0) body[key] = 0;
    } else if (mode === 'custom') {
        const n = parseInt(draft, 10);
        if (!isNaN(n) && n >= 0 && n !== current) body[key] = n;
    }
}

/** One half of the summary pair. `""` is malformed on this surface, so a
 *  cleared field goes out as its `clear_*` flag. */
function summaryDelta(body, key, draft, current) {
    const next = (draft || '').trim();
    if (next === (current || '')) return;
    if (next === '') body[`clear_${key}`] = true;
    else body[key] = next;
}

/**
 * Diff the form against the stored record.
 *
 * For every knob the body holds one of: the value, `clear_*: true` (back
 * to the server default, when the record has a value), or nothing. A
 * value and its `clear_*` flag together are a 400 on the server and are
 * never produced here.
 *
 * @returns {{ body: object, changed: string[], sections: string[] }}
 */
export function buildAgentPatch(form, agent) {
    const body = {};

    // An empty string clears these four on the server.
    if (form.description !== (agent.description || '')) body.description = form.description;
    if ((form.model || '') !== (agent.model || '')) body.model = form.model || '';
    if ((form.posture || '') !== (agent.posture || '')) body.posture = form.posture || '';
    if ((form.provider || '') !== (agent.provider || '')) body.provider = form.provider || '';

    if (form.telegramAction === 'set' && form.telegramToken.trim()) {
        body.telegram_token = form.telegramToken.trim();
    } else if (form.telegramAction === 'remove') {
        body.telegram_token = '';
    }

    budgetDelta(body, 'thinking_budget_tokens', form.thinkingMode, form.thinkingDraft, agent.thinking_budget_tokens);

    const currentEffort = agent.reasoning_effort || null;
    if (form.effort === '') {
        if (currentEffort != null) body.clear_reasoning_effort = true;
    } else if (form.effort !== currentEffort) {
        body.reasoning_effort = form.effort;
    }

    budgetDelta(body, 'gemini_thinking_budget', form.geminiMode, form.geminiDraft, agent.gemini_thinking_budget);

    summaryDelta(body, 'summary_provider', form.summaryProvider, agent.summary_provider);
    summaryDelta(body, 'summary_model', form.summaryModel, agent.summary_model);

    Object.assign(body, debugModePatchDelta(agent.debug_mode, form.debugMode));

    const changed = [];
    const sections = [];
    for (const key of Object.keys(body)) {
        const field = FIELD_OF[key];
        if (!changed.includes(field)) changed.push(field);
        if (!sections.includes(SECTION_OF[field])) sections.push(SECTION_OF[field]);
    }
    return { body, changed, sections };
}

/**
 * What the server will say about the form, said before it is asked. The
 * server stays the authority; nothing here blocks a save.
 *
 * @returns {Record<string, string>} message per field key
 */
export function agentFormWarnings(form) {
    const warnings = {};
    const hasModel = (form.summaryModel || '').trim() !== '';
    const hasProvider = (form.summaryProvider || '') !== '';
    if (hasModel && !hasProvider) warnings.summaryProvider = 'Choose a provider for the summary model.';
    if (hasProvider && !hasModel) warnings.summaryModel = 'Name a model for the summary provider.';
    if (form.thinkingMode === 'custom' && form.thinkingDraft === '') warnings.thinking = 'Enter a token count.';
    if (form.geminiMode === 'custom' && form.geminiDraft === '') warnings.gemini = 'Enter a token count.';
    if (form.telegramAction === 'set' && form.telegramToken.trim() === '') warnings.telegram = 'Paste the bot token.';
    return warnings;
}
