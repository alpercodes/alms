import { html, useSignal, useEffect, useRef } from '../deps.js';
import { serverDefaults, refreshServerDefaults } from '../state/settings.js';
import { patchSettings } from '../api/settings.js';
import { listKeys, setKey, removeKey } from '../api/auth.js';
import { agents, activeAgentId, replaceAgents } from '../state/agents.js';
import { updateAgent, listAgents } from '../api/agents.js';
import { MODEL_SUGGESTIONS, ModelBadge, providerName } from '../utils/model-display.js';
import { debugModePatchDelta } from '../utils/debug-mode-patch.js';
import {
    buildSettingsPatch,
    saveProblem,
    settingsFormFrom,
    settingsFormWarnings,
} from '../utils/settings-patch.js';
import { DEBUG_MODE_HINT, SUMMARY_HINT, providerScopeHint } from './settings-copy.js';
import { SettingsDialog, SaveBar, focusAfterSave } from './settings/dialog.js';
import { Group, Field, NumberInput, Switch, Choice, Facts, durationNote } from './settings/fields.js';
// The four LLM key slots. `VALID_PROVIDERS` in secrets.rs also carries
// `telegram`, which is a channel bot token and has no place in these rows or
// in a model-provider picker. Shared with the onboarding key probe so the two
// cannot drift (PR #163).
import { LLM_PROVIDERS as PROVIDERS } from '../utils/providers.js';

/**
 * Sections, in the order an operator needs them. The first two are what a
 * new install has to get right before a run can succeed; the rest are
 * tuning, and sit below a rule in the list.
 *
 * The gateway's summary-failure message sends the operator to two of these
 * by name, as "Settings (Summaries, ...)" and "Settings (API keys)". Those
 * strings live in crates/alms-runtime/src/summary_failure.rs; a label
 * renamed here has to be renamed there.
 */
const SECTIONS = [
    {
        id: 'keys',
        label: 'API keys',
        lead: 'One key per provider. A key is stored when you save its row, and every run after that uses it, Telegram-triggered runs included.',
    },
    {
        id: 'models',
        label: 'Models',
        lead: 'What agents run on unless they set their own in Agent settings.',
    },
    {
        id: 'summaries',
        label: 'Summaries',
        lead: `${SUMMARY_HINT} Agents can override both in Agent settings.`,
        group: true,
    },
    {
        id: 'reasoning',
        label: 'Reasoning',
        title: 'Reasoning and caching',
        lead: `Defaults for each provider. ${providerScopeHint('block')}`,
    },
    {
        id: 'context',
        label: 'Context',
        lead: 'How conversation history is fitted into the model\u2019s context window.',
    },
    {
        id: 'tools',
        label: 'Tools',
        lead: 'How tools run, for every agent.',
    },
    {
        id: 'sessions',
        label: 'Sessions',
        lead: 'Not enforced yet. The server stores these values but nothing reads them, so no session is capped, archived or deleted because of them.',
    },
    {
        id: 'diagnostics',
        label: 'Diagnostics',
        lead: 'What the server is running, and what it records.',
    },
];

const errorText = (err, fallback) => err.error?.message || err.message || fallback;

/**
 * API keys: one row per provider, each saved on its own.
 *
 * Keys do not wait for the dialog's Save button. A key is a secret that
 * goes to its own endpoint, and holding it in a form until some later
 * click would keep it in the page longer than it needs to be.
 */
function ApiKeys({ keys, failed, defaultProvider, onChanged }) {
    const editing = useSignal(null);
    const removing = useSignal(null);
    const draft = useSignal('');
    const busy = useSignal(false);
    const error = useSignal({ provider: null, text: '' });

    // The control that had focus is gone once a row changes mode; put
    // focus on the row's main action so the keyboard is not left nowhere.
    const focusOn = (id) => {
        requestAnimationFrame(() => {
            const el = document.getElementById(id);
            if (el) el.focus();
        });
    };
    const focusRow = (provider) => focusOn(`key-action-${provider}`);

    const startEdit = (provider) => {
        editing.value = provider;
        removing.value = null;
        draft.value = '';
        error.value = { provider: null, text: '' };
        focusOn(`key-input-${provider}`);
    };
    const stopEdit = (provider) => {
        editing.value = null;
        draft.value = '';
        focusRow(provider);
    };

    const onSave = async (provider) => {
        const key = draft.value.trim();
        if (!key) return;
        busy.value = true;
        error.value = { provider: null, text: '' };
        try {
            await setKey(provider, key);
            await onChanged();
            stopEdit(provider);
        } catch (err) {
            error.value = { provider, text: errorText(err, 'The key was not saved.') };
        } finally {
            busy.value = false;
        }
    };

    const onRemove = async (provider) => {
        busy.value = true;
        error.value = { provider: null, text: '' };
        try {
            await removeKey(provider);
            await onChanged();
            removing.value = null;
            focusRow(provider);
        } catch (err) {
            error.value = { provider, text: errorText(err, 'The key was not removed.') };
        } finally {
            busy.value = false;
        }
    };

    return html`
        ${failed && html`
            <p class="sf-warn sf-warn--block" role="alert">
                The stored keys could not be read, so the list below may be out of date.
                <button class="link-btn" type="button" onClick=${onChanged}>Try again</button>
            </p>
        `}
        <ul class="key-list">
            ${PROVIDERS.map(p => {
                const info = keys.find(k => k.provider === p);
                const configured = !!info?.configured;
                const stored = configured && info.source === 'secrets';
                const name = providerName(p);
                const isDefault = p === defaultProvider;

                return html`
                    <li class="key-row" key=${p}>
                        <div class="key-id">
                            <span class="key-name">${name}</span>
                            ${isDefault && html`<span class="tag" title="Agents use this provider unless they set their own">Default provider</span>`}
                        </div>

                        ${editing.value === p ? html`
                            <div class="key-edit">
                                <input class="settings-input" type="password"
                                       autocomplete="off" spellcheck="false"
                                       id=${`key-input-${p}`}
                                       aria-label=${`${name} API key`}
                                       placeholder="Paste the key"
                                       value=${draft.value}
                                       onInput=${e => { draft.value = e.target.value; }}
                                       onKeyDown=${e => {
                                           if (e.key === 'Enter') onSave(p);
                                           // Escape leaves the field, not the dialog.
                                           if (e.key === 'Escape') { e.stopPropagation(); stopEdit(p); }
                                       }} />
                                <button class="btn btn-primary" type="button" onClick=${() => onSave(p)}
                                        disabled=${busy.value || !draft.value.trim()}>
                                    ${busy.value ? 'Saving\u2026' : 'Save key'}
                                </button>
                                <button class="btn btn-quiet" type="button" onClick=${() => stopEdit(p)}>Cancel</button>
                            </div>
                        ` : removing.value === p ? html`
                            <div class="key-state">
                                <span class="key-confirm">Remove the stored ${name} key? Runs on ${name} will fail without one.</span>
                            </div>
                            <div class="key-actions">
                                <button class="btn btn-danger" type="button"
                                        disabled=${busy.value}
                                        onClick=${() => onRemove(p)}>Remove key</button>
                                <button class="btn btn-quiet" type="button" id=${`key-keep-${p}`}
                                        onClick=${() => { removing.value = null; focusRow(p); }}>Keep</button>
                            </div>
                        ` : html`
                            <div class="key-state">
                                <span class="lamp ${configured ? 'lamp--ok' : 'lamp--off'}" aria-hidden="true"></span>
                                ${configured
                                    ? html`<span>Stored</span><code class="key-masked">${info.key || ''}</code>`
                                    : html`<span class="key-none">No key</span>`}
                            </div>
                            <div class="key-actions">
                                <button class="btn btn-quiet" type="button" id=${`key-action-${p}`}
                                        aria-label=${`${configured ? 'Replace' : 'Add'} ${name} key`}
                                        onClick=${() => startEdit(p)}>
                                    ${configured ? 'Replace' : 'Add key'}
                                </button>
                                ${stored && html`
                                    <button class="btn key-remove" type="button"
                                            aria-label=${`Remove ${name} key`}
                                            onClick=${() => {
                                                removing.value = p;
                                                error.value = { provider: null, text: '' };
                                                // Focus lands on the safe answer: a held
                                                // or repeated Enter must not remove a key.
                                                focusOn(`key-keep-${p}`);
                                            }}>Remove</button>
                                `}
                            </div>
                        `}
                        ${error.value.provider === p && html`
                            <p class="sf-warn key-error" role="alert">${error.value.text}</p>
                        `}
                    </li>
                `;
            })}
        </ul>
    `;
}

/** `<option>`s for a provider picker, from the server's own list. */
function providerOptions(defaults, current) {
    const list = defaults.llm_providers && defaults.llm_providers.length > 0
        ? defaults.llm_providers
        : PROVIDERS;
    // A stored value the list does not know still has to show as itself.
    const all = current && !list.includes(current) ? [...list, current] : list;
    return all.map(p => html`<option value=${p} key=${p}>${providerName(p)}</option>`);
}

/**
 * Settings: the server's configuration.
 *
 * API keys are saved row by row. Everything else is one form: fields are
 * compared with what the server reports, the differences are counted in
 * the footer and marked where they are, and Save sends only those in one
 * `PATCH /settings`. The exception is Debug mode in Diagnostics, which
 * belongs to the selected agent and goes to `PUT /agents/{id}`.
 *
 * `section` names the section showing when the dialog opens.
 *
 * Values an agent can override (model, provider, posture, reasoning
 * budgets, the summary pair) are the defaults here and are overridden in
 * Agent settings.
 */
export function SettingsModal({ open, section: opensOn = 'keys', onClose }) {
    const section = useSignal(opensOn);
    const form = useSignal(settingsFormFrom({}));
    const debugMode = useSignal(false);

    const keys = useSignal([]);
    const keysFailed = useSignal(false);

    const saving = useSignal(false);
    const saved = useSignal('');
    const error = useSignal(null);
    // Counts the times the dialog has opened. A save that is still out
    // when the dialog is closed and opened again belongs to the earlier
    // opening: it compares this number before and after to find out.
    const opening = useRef(0);

    const refreshKeys = async () => {
        try {
            const data = await listKeys();
            keys.value = data.keys || [];
            keysFailed.value = false;
        } catch (err) {
            console.error('[auth] list keys failed:', err);
            keysFailed.value = true;
        }
    };

    const storedDebugMode = () => {
        const active = agents.value.find(a => a.id === activeAgentId.value);
        return !!(active && active.debug_mode);
    };

    /** Fill the form from what the server reports now. */
    const reset = () => {
        form.value = settingsFormFrom(serverDefaults.value);
        debugMode.value = storedDebugMode();
    };

    useEffect(() => {
        if (!open) return;
        opening.current += 1;
        saving.value = false;
        section.value = SECTIONS.some(s => s.id === opensOn) ? opensOn : 'keys';
        saved.value = '';
        error.value = null;
        reset();
        refreshKeys();
    }, [open]);

    if (!open) return null;

    const defaults = serverDefaults.value;
    const tools = defaults.tools || {};
    const log = defaults.logging || {};
    const llm = defaults.llm || {};
    const f = form.value;
    const set = (key) => (value) => {
        form.value = { ...form.value, [key]: value };
        saved.value = '';
    };

    const patch = buildSettingsPatch(f, defaults);
    const warnings = settingsFormWarnings(f);
    const activeAgent = agents.value.find(a => a.id === activeAgentId.value);
    const debugDelta = activeAgent ? debugModePatchDelta(activeAgent.debug_mode, debugMode.value) : {};
    const debugChanged = Object.keys(debugDelta).length > 0;

    const changed = (key) => patch.changed.includes(key);
    const count = patch.changed.length + (debugChanged ? 1 : 0);
    const unsaved = debugChanged && !patch.sections.includes('diagnostics')
        ? [...patch.sections, 'diagnostics']
        : patch.sections;

    /**
     * Send what changed. The server settings go in one PATCH holding only
     * the fields that differ; Debug mode, being the agent's, goes
     * separately. The dialog stays open either way: on success the footer
     * says so, on failure the form keeps what was typed.
     */
    const onSave = async () => {
        saving.value = true;
        saved.value = '';
        // The form as it is being sent. `patch` was built from it.
        const sent = f;
        // What the form holds for the values stored before this save, which
        // is what a dialog reopened during the save is filled with.
        const before = settingsFormFrom(defaults);
        const openedAs = opening.current;
        // True once the dialog has been closed and opened again since the
        // click. The form on screen is then a new one, not the one sent.
        const reopened = () => opening.current !== openedAs;

        // The two halves are stored separately, so either can fail alone.
        // `null` means that half had nothing to send.
        let server = null;      // { ok, reasons }
        let debug = null;       // { ok, reasons }
        let readBack = true;

        if (patch.changed.length > 0) {
            try {
                await patchSettings(patch.body);
                server = { ok: true, reasons: [] };
            } catch (err) {
                // A 422 carries { errors: [...] }, one line per rejected field.
                const reasons = Array.isArray(err.errors) && err.errors.length > 0
                    ? err.errors
                    : [err.message || 'The server did not accept the request.'];
                server = { ok: false, reasons };
            }
            if (server.ok) {
                readBack = await refreshServerDefaults();
                // The gateway stores some values in another form than they
                // were typed: it trims the summary pair and clears a blank
                // sandbox root. Show what it stored. Left as typed, such a
                // field would differ from the stored value for ever and
                // count as unsaved after every save.
                //
                // Only the fields that were sent are taken from the server,
                // and only where they still hold what was sent. The request
                // takes time, and anything typed while it was in flight is
                // an edit of its own: it stays, and counts as unsaved.
                //
                // A dialog reopened meanwhile was filled from the values
                // stored before the save. Those are not edits: left alone
                // they would read as "change it back". There a sent field
                // takes the stored value where it still holds the old one.
                if (readBack) {
                    const stored = settingsFormFrom(serverDefaults.value);
                    const untouched = reopened() ? before : sent;
                    const next = { ...form.value };
                    for (const key of patch.changed) {
                        if (next[key] === untouched[key]) next[key] = stored[key];
                    }
                    form.value = next;
                }
            }
        }

        if (debugChanged) {
            try {
                await updateAgent(activeAgent.id, debugDelta);
                debug = { ok: true, reasons: [] };
            } catch (err) {
                debug = { ok: false, reasons: [errorText(err, 'The server did not accept the request.')] };
            }
            if (debug.ok) {
                // So Agent settings shows the new value without a reload.
                // If the list cannot be read, the one field that was just
                // stored is set in place: the PUT succeeded, so it is true.
                try {
                    const data = await listAgents();
                    if (!data || !Array.isArray(data.agents)) throw new Error('no agent list');
                    replaceAgents(data.agents);
                } catch (err) {
                    console.error('[agents] refresh after debug save failed:', err);
                    replaceAgents(agents.value.map(a => (
                        a.id === activeAgent.id ? { ...a, ...debugDelta } : a
                    )));
                }
            }
        }

        // The outcome belongs to the opening that sent it. A dialog opened
        // again since then started clean and says nothing about a save it
        // did not make; its form was brought up to date above.
        if (reopened()) {
            // Debug mode is one agent's. `activeAgent` is the agent this
            // save was sent for; the switch on screen now belongs to
            // whichever agent is selected. If the operator switched agent
            // before reopening, the stored value is not that agent's, and
            // carrying it over would flip the switch for the wrong one.
            if (debug?.ok
                && activeAgentId.value === activeAgent.id
                && debugMode.value === !debugDelta.debug_mode) {
                debugMode.value = !!debugDelta.debug_mode;
            }
            return;
        }

        saving.value = false;
        const problem = saveProblem(server, debug, readBack);
        error.value = problem;
        if (problem) return;
        saved.value = 'Saved. Applies from the next run.';
        // Save is about to be disabled, unless something was typed while
        // the request ran: then it stays enabled and keeps its focus.
        const left = buildSettingsPatch(form.value, serverDefaults.value).changed.length;
        const debugLeft = Object.keys(debugModePatchDelta(storedDebugMode(), debugMode.value)).length;
        if (left + debugLeft === 0) focusAfterSave('settings');
    };

    // A provider chosen here with no key stored is a run that will fail.
    // Only said when the key list loaded and the provider is one of its slots.
    const lacksKey = (provider) => !keysFailed.value
        && keys.value.length > 0
        && PROVIDERS.includes(provider)
        && !keys.value.find(k => k.provider === provider)?.configured;
    const noKeyWarning = (provider, what) => html`
        No ${providerName(provider)} key is stored, so ${what} will fail.
        ${' '}<button class="link-btn" type="button" onClick=${() => { section.value = 'keys'; }}>Add a key</button>
    `;
    const enabledTools = tools.enabled || defaults.enabled_tools || [];
    const strategies = [
        { value: 'truncate', label: 'Truncate', desc: 'Drop the oldest messages to fit the budget.' },
        { value: 'compact', label: 'Compact', desc: 'Summarise older history and keep recent messages word for word.' },
    ];
    if (!strategies.some(s => s.value === f.strategy)) {
        strategies.push({ value: f.strategy, label: f.strategy, desc: 'The current value, set outside this dialog.' });
    }
    const policies = [
        { value: 'sandboxed', label: 'Sandboxed', desc: 'Keeps the shell in the project root and, on Linux, under Landlock.' },
        { value: 'unrestricted', label: 'Unrestricted', desc: 'Removes both limits, for every agent.' },
    ];
    if (!policies.some(p => p.value === f.shellPolicy)) {
        policies.push({ value: f.shellPolicy, label: f.shellPolicy, desc: 'The current value, set outside this dialog.' });
    }

    const modelSuggestions = html`
        <datalist id="model-suggestions">
            ${MODEL_SUGGESTIONS.map(m => html`<option value=${m} key=${m}></option>`)}
        </datalist>
    `;

    const body = {
        keys: () => html`
            <${ApiKeys} keys=${keys.value} failed=${keysFailed.value}
                        defaultProvider=${defaults.provider} onChanged=${refreshKeys} />
        `,

        models: () => html`
            <${Field} id="set-provider" label="Provider" changed=${changed('provider')}
                      warn=${lacksKey(f.provider) && noKeyWarning(f.provider, 'runs on it')}>
                ${(a) => html`
                    <select ...${a} class="settings-select" value=${f.provider}
                            onChange=${e => set('provider')(e.target.value)}>
                        ${providerOptions(defaults, f.provider)}
                    </select>
                `}
            <//>
            <${Field} id="set-model" label="Model" changed=${changed('model')}
                      hint="Any model id the provider accepts, for example claude-sonnet-4-6."
                      below=${f.model.trim() && html`
                          <p class="sf-readback"><${ModelBadge} modelId=${f.model.trim()} /></p>
                      `}>
                ${(a) => html`
                    <input ...${a} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${defaults.model || 'model id'}
                           value=${f.model}
                           onInput=${e => set('model')(e.target.value)} />
                    ${modelSuggestions}
                `}
            <//>
        `,

        // Its own section, not a corner of Context: the pair is used for
        // compaction summaries and for episodic memory after a run.
        summaries: () => html`
            <${Field} id="set-summary-provider" label="Provider"
                      changed=${changed('summaryProvider')}
                      warn=${warnings.summaryProvider
                          || (lacksKey(f.summaryProvider) && noKeyWarning(f.summaryProvider, 'summaries'))}>
                ${(a) => html`
                    <select ...${a} class="settings-select" value=${f.summaryProvider}
                            onChange=${e => set('summaryProvider')(e.target.value)}>
                        <option value="">Same as the agent</option>
                        ${providerOptions(defaults, f.summaryProvider)}
                    </select>
                `}
            <//>
            <${Field} id="set-summary-model" label="Model"
                      changed=${changed('summaryModel')} warn=${warnings.summaryModel}
                      below=${f.summaryModel.trim() && html`
                          <p class="sf-readback"><${ModelBadge} modelId=${f.summaryModel.trim()} /></p>
                      `}>
                ${(a) => html`
                    <input ...${a} class="settings-input sf-mono" type="text"
                           list="model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder="Same as the agent"
                           value=${f.summaryModel}
                           onInput=${e => set('summaryModel')(e.target.value)} />
                    ${modelSuggestions}
                `}
            <//>
        `,

        reasoning: () => html`
            <${Group} title="Anthropic">
                <${Field} id="set-anthropic-thinking" label="Thinking budget"
                          changed=${changed('anthropicThinking')}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="tokens" min="0" step="1024"
                            placeholder=${llm.anthropic?.thinking_budget_tokens != null ? String(llm.anthropic.thinking_budget_tokens) : 'unset'}
                            value=${f.anthropicThinking} onInput=${set('anthropicThinking')} />
                    `}
                <//>
                <${Field} id="set-anthropic-cache" label="Prompt cache"
                          changed=${changed('anthropicCache')}
                          hint="Caches the stable request prefix for 5 minutes.">
                    ${(a) => html`<${Switch} attrs=${a} checked=${f.anthropicCache} onChange=${set('anthropicCache')} />`}
                <//>
            <//>

            <${Group} title="OpenAI and OpenRouter">
                <${Field} id="set-openai-effort" label="Reasoning effort"
                          changed=${changed('openaiEffort')}
                          hint="Reasoning models only (o-series, GPT-5, Grok); dropped on any other model.">
                    ${(a) => html`
                        <select ...${a} class="settings-select sf-select--short" value=${f.openaiEffort}
                                onChange=${e => set('openaiEffort')(e.target.value)}>
                            <option value="">No override</option>
                            <option value="minimal">Minimal</option>
                            <option value="low">Low</option>
                            <option value="medium">Medium</option>
                            <option value="high">High</option>
                        </select>
                    `}
                <//>
            <//>

            <${Group} title="Gemini">
                <${Field} id="set-gemini-thinking" label="Thinking budget"
                          changed=${changed('geminiThinking')}
                          hint="Extended-thinking budget. 0 turns it off; blank keeps the current value.">
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="tokens" min="0" step="1024"
                            placeholder=${llm.gemini?.thinking_budget != null ? String(llm.gemini.thinking_budget) : 'unset'}
                            value=${f.geminiThinking} onInput=${set('geminiThinking')} />
                    `}
                <//>
                <${Field} id="set-gemini-cache" label="Context cache"
                          changed=${changed('geminiCache')}
                          hint="Needs a 32k-token prefix; below that Gemini ignores it.">
                    ${(a) => html`<${Switch} attrs=${a} checked=${f.geminiCache} onChange=${set('geminiCache')} />`}
                <//>
                <${Field} id="set-gemini-ttl" label="Cache lifetime"
                          changed=${changed('geminiCacheTtl')} warn=${warnings.geminiCacheTtl}
                          hint="How long Gemini keeps a cached prefix. Must be greater than 0.">
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="seconds" note=${durationNote(f.geminiCacheTtl)}
                            min="1" step="60"
                            placeholder=${llm.gemini?.cache_ttl_seconds != null ? String(llm.gemini.cache_ttl_seconds) : '300'}
                            value=${f.geminiCacheTtl} onInput=${set('geminiCacheTtl')} />
                    `}
                <//>
            <//>
        `,

        context: () => html`
            <${Field} id="set-strategy" label="When history is too long" group
                      changed=${changed('strategy')}>
                ${(a) => html`
                    <${Choice} attrs=${a} name="set-strategy" value=${f.strategy}
                               options=${strategies} onChange=${set('strategy')} />
                `}
            <//>
            <${Field} id="set-max-input" label="Input budget"
                      changed=${changed('maxInputTokens')} warn=${warnings.maxInputTokens}
                      hint="Tokens per request. Set it to your model\u2019s context window.">
                ${(a) => html`
                    <${NumberInput} attrs=${a} unit="tokens" size="lg" min="1" step="1000"
                        value=${f.maxInputTokens} onInput=${set('maxInputTokens')} />
                `}
            <//>
            ${f.strategy === 'compact' && html`
                <${Field} id="set-compact-trigger" label="Compact at"
                          changed=${changed('compactTrigger')} warn=${warnings.compactTrigger}
                          hint="Compact once history fills this share of the budget. 0.50 to 0.95.">
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="of the budget" size="sm"
                            min="0.50" max="0.95" step="0.05"
                            value=${f.compactTrigger} onInput=${set('compactTrigger')} />
                    `}
                <//>
                <${Field} id="set-compact-retain" label="Keep afterwards"
                          changed=${changed('compactRetain')} warn=${warnings.compactRetain}
                          hint="Recent history kept word for word. 0.20 to 0.60, and at least 0.10 below the trigger.">
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="of the budget" size="sm"
                            min="0.20" max="0.60" step="0.05"
                            value=${f.compactRetain} onInput=${set('compactRetain')} />
                    `}
                <//>
            `}
        `,

        tools: () => html`
            <${Field} id="set-shell-policy" label="Shell" group
                      changed=${changed('shellPolicy')}
                      warn=${f.shellPolicy === 'unrestricted' && 'Every agent\u2019s shell can reach the whole machine.'}>
                ${(a) => html`
                    <${Choice} attrs=${a} name="set-shell-policy" value=${f.shellPolicy}
                               options=${policies} onChange=${set('shellPolicy')} />
                `}
            <//>
            <${Field} id="set-sandbox-root" label="Sandbox root"
                      changed=${changed('sandboxRoot')}
                      hint="Gateway runs are rooted at the project root, not here. A path that doesn\u2019t exist makes runs fail.">
                ${(a) => html`
                    <input ...${a} class="settings-input sf-mono" type="text" spellcheck="false"
                           placeholder="."
                           value=${f.sandboxRoot}
                           onInput=${e => set('sandboxRoot')(e.target.value)} />
                `}
            <//>
            <div class="sf">
                <span class="sf-label">Enabled tools</span>
                <div class="sf-body">
                    ${enabledTools.length === 0
                        ? html`<p class="sf-static">None reported.</p>`
                        : html`
                            <ul class="sf-tags" aria-label=${`${enabledTools.length} enabled tools`}>
                                ${enabledTools.map(t => html`<li class="tag sf-mono" key=${t}>${t}</li>`)}
                            </ul>
                        `}
                </div>
            </div>

            <!-- #112: both are validated and stored, and no tool reads them.
                 Saying so in one place beats two rows that look live. -->
            <${Group} title="Not enforced yet"
                      note="The server stores these two values but no tool reads them, so setting them has no effect.">
                <${Field} id="set-tool-timeout" label="Tool timeout"
                          changed=${changed('toolTimeout')} warn=${warnings.toolTimeout}>
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="seconds" note=${durationNote(f.toolTimeout)} min="1"
                            value=${f.toolTimeout} onInput=${set('toolTimeout')} />
                    `}
                <//>
                <${Field} id="set-max-output" label="Output limit" changed=${changed('maxOutputBytes')}>
                    ${(a) => html`
                        <${NumberInput} attrs=${a} unit="bytes" size="lg" min="1"
                            value=${f.maxOutputBytes} onInput=${set('maxOutputBytes')} />
                    `}
                <//>
            <//>
        `,

        sessions: () => html`
            <${Field} id="set-max-messages" label="Message limit" changed=${changed('maxMessages')}>
                ${(a) => html`
                    <${NumberInput} attrs=${a} unit="messages" min="1"
                        value=${f.maxMessages} onInput=${set('maxMessages')} />
                `}
            <//>
            <${Field} id="set-max-context" label="Context limit"
                      changed=${changed('maxContextTokens')} warn=${warnings.maxContextTokens}
                      hint="At least the input budget under Context.">
                ${(a) => html`
                    <${NumberInput} attrs=${a} unit="tokens" size="lg" min="1" step="1000"
                        value=${f.maxContextTokens} onInput=${set('maxContextTokens')} />
                `}
            <//>
            <${Field} id="set-idle-timeout" label="Idle timeout" changed=${changed('idleTimeout')}>
                ${(a) => html`
                    <${NumberInput} attrs=${a} unit="seconds" note=${durationNote(f.idleTimeout)} min="0"
                        value=${f.idleTimeout} onInput=${set('idleTimeout')} />
                `}
            <//>
            <${Field} id="set-auto-archive" label="Auto-archive" changed=${changed('autoArchive')}>
                ${(a) => html`<${Switch} attrs=${a} checked=${f.autoArchive} onChange=${set('autoArchive')} />`}
            <//>
            <${Field} id="set-archive-ttl" label="Archive TTL" changed=${changed('archiveTtl')}>
                ${(a) => html`
                    <${NumberInput} attrs=${a} unit="seconds" note=${durationNote(f.archiveTtl)} min="0"
                        value=${f.archiveTtl} onInput=${set('archiveTtl')} />
                `}
            <//>
        `,

        diagnostics: () => html`
            <!-- Debug mode is the agent's, not the server's (#1003): it goes
                 to PUT /agents/{id}. It is kept here as well because this is
                 where an operator looks first for "show me the context". -->
            <${Group} title="Context inspection">
                <${Field} id="set-debug"
                          label=${activeAgent ? `Debug mode for ${activeAgent.name}` : 'Debug mode'}
                          changed=${debugChanged}
                          hint=${activeAgent
                              ? `${DEBUG_MODE_HINT} For the selected agent only; the same switch is in Agent settings.`
                              : 'Select an agent first. Debug mode is set per agent.'}>
                    ${(a) => html`
                        <${Switch} attrs=${a} checked=${debugMode.value} disabled=${!activeAgent}
                                   onChange=${v => { debugMode.value = v; saved.value = ''; }} />
                    `}
                <//>
            <//>

            <${Group} title="Logging" note=${html`Read here, changed in <code>alms.toml</code>. Restart the server afterwards.`}>
                <${Facts} rows=${[
                    ['File logging', log.file_enabled != null ? (log.file_enabled ? 'On' : 'Off') : 'Unknown'],
                    ['Level', log.file_level || 'Unknown'],
                    ['Rotation', log.rotation || 'Unknown'],
                    ['Directory', log.log_dir || 'data/logs/ (the default)'],
                ]} />
            <//>

            <${Group} title="Server">
                <${Facts} rows=${[
                    ['Version', defaults.version || 'Unknown'],
                    ['Base URL', defaults.base_url || 'Unknown'],
                    ['Default posture', defaults.posture || 'Unknown'],
                    ['Stream timeout', `${defaults.stream_chunk_timeout_secs || 180} seconds`],
                    ['Reference', html`<code>docs/config.md</code>`],
                ]} />
            <//>
        `,
    };

    return html`
        <${SettingsDialog}
            name="settings"
            title="Settings"
            lead=${html`
                Changes apply from the next run. Telegram-triggered runs take only the API keys from here; the rest they always read from <code>alms.toml</code> and the environment.
            `}
            sections=${SECTIONS}
            active=${section.value}
            onSelect=${id => { section.value = id; }}
            unsaved=${unsaved}
            onClose=${onClose}
            footer=${html`
                <${SaveBar} count=${count} saving=${saving.value} saved=${saved.value}
                            error=${error.value} onSave=${onSave} onClose=${onClose} />
            `}>
            ${(body[section.value] || body.keys)()}
        <//>
    `;
}
