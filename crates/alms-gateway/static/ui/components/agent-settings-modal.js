import { html, useSignal } from '../deps.js';
import { agents, replaceAgents } from '../state/agents.js';
import { serverDefaults } from '../state/settings.js';
import { listAgents, updateAgent } from '../api/agents.js';
import { MODEL_SUGGESTIONS, ModelDisplay, ProviderDisplay, providerName } from '../utils/model-display.js';
import { agentFormFrom, agentFormWarnings, buildAgentPatch } from '../utils/agent-patch.js';
import { DEBUG_MODE_HINT, SUMMARY_HINT, providerScopeHint } from './settings-copy.js';
import { SettingsDialog, SaveBar, focusAfterSave } from './settings/dialog.js';
import { Field, NumberInput, Switch, Choice } from './settings/fields.js';

const SECTIONS = [
    {
        id: 'general',
        label: 'General',
        lead: 'What this agent runs on and how far it may act without asking. Anything left on the server default follows Settings.',
    },
    {
        id: 'reasoning',
        label: 'Reasoning',
        lead: providerScopeHint('row'),
    },
    {
        id: 'summaries',
        label: 'Summaries',
        lead: `${SUMMARY_HINT} Leave both on the server default to follow Settings.`,
    },
    {
        id: 'telegram',
        label: 'Telegram',
        title: 'Telegram bot',
        lead: 'A bot token gives this agent its own Telegram bot. A change takes effect after the server restarts.',
    },
    {
        id: 'debug',
        label: 'Debug',
    },
];

const REASONING_EFFORTS = ['minimal', 'low', 'medium', 'high'];
// The providers an agent can be pinned to from here.
const AGENT_PROVIDERS = ['openai', 'anthropic', 'openrouter'];
const SUMMARY_PROVIDERS = ['openai', 'anthropic', 'openrouter', 'gemini'];

const fmt = (n) => Number(n).toLocaleString();

/** How the server default for a budget reads inside its option. */
function budgetDefault(value) {
    if (value == null) return 'unset';
    return value === 0 ? 'off' : `${fmt(value)} tokens`;
}

/**
 * A reasoning budget: follow the server, switch it off for this agent, or
 * give this agent its own number. The number field shows only for the
 * third, and choosing it does not fall back while the field is empty.
 */
function BudgetField({ id, label, mode, draft, serverValue, changed, warn, onMode, onDraft }) {
    const options = [
        { value: 'inherit', label: `Server default (${budgetDefault(serverValue)})` },
        { value: 'disable', label: 'Off' },
        { value: 'custom', label: 'Custom' },
    ];
    return html`
        <${Field} id=${id} label=${label} group changed=${changed} warn=${warn}
                  below=${mode === 'custom' && html`
                      <div class="sf-control sf-control--follow">
                          <${NumberInput} attrs=${{ id: `${id}-value`, 'aria-label': `${label}, tokens` }}
                              unit="tokens" min="0" step="1024"
                              value=${draft} onInput=${onDraft} />
                      </div>
                  `}>
            ${(a) => html`
                <${Choice} attrs=${a} name=${id} inline value=${mode} options=${options}
                           onChange=${onMode} />
            `}
        <//>
    `;
}

/** Re-read the agent list. Resolves to whether it could be read. */
async function refreshAgents() {
    try {
        const data = await listAgents();
        replaceAgents(data.agents || data || []);
        return true;
    } catch (err) {
        console.error('[agents] fetch failed:', err);
        return false;
    }
}

/**
 * Agent settings: one agent's overrides of the server defaults.
 *
 * Every field here starts on the server default and says so; setting it
 * makes it this agent's own. The form is compared with the stored record,
 * the differences are counted in the footer and marked where they are,
 * and Save sends only those in one `PUT /agents/{id}`.
 *
 * `agent` is the record the dialog was opened for. The live record of the
 * same id is read from the agents list on every render, so that after a
 * save the form is compared with what was stored and not with what the
 * dialog opened on. If the list cannot be re-read after a save, the record
 * the save itself returned stands in for it.
 */
export function AgentEditModal({ agent: opened, onClose }) {
    // The record a save returned, held only while the agent list could not
    // be re-read after it. It is newer than the list, so it wins.
    const returned = useSignal(null);
    const agent = returned.value || agents.value.find(a => a.id === opened.id) || opened;

    const section = useSignal('general');
    const form = useSignal(agentFormFrom(agent));
    const saving = useSignal(false);
    const saved = useSignal('');
    const error = useSignal(null);

    const defaults = serverDefaults.value;
    const serverModelId = defaults.model || '';
    const serverProvider = defaults.provider || '';
    const serverPosture = defaults.posture || 'guarded';
    const llm = defaults.llm || {};
    const serverSummaryProvider = defaults.context?.summary_provider || '';
    const serverSummaryModel = defaults.context?.summary_model || '';
    const llmProviders = defaults.llm_providers || [];

    const f = form.value;
    const set = (key) => (value) => {
        form.value = { ...form.value, [key]: value };
        saved.value = '';
    };
    const patch = buildAgentPatch(f, agent);
    const warnings = agentFormWarnings(f);
    const changed = (key) => patch.changed.includes(key);

    const onSave = async () => {
        saving.value = true;
        saved.value = '';
        error.value = null;
        try {
            // The PUT answers with the record as stored. That, not the list
            // refresh after it, is what the form is rebuilt from when the
            // refresh fails: the list would still hold the old values.
            const record = await updateAgent(agent.id, patch.body);
            const listed = await refreshAgents();
            const stored = listed
                ? agents.value.find(a => a.id === agent.id) || record
                : record;
            returned.value = listed ? null : stored;
            form.value = agentFormFrom(stored);
            const outcome = patch.changed.includes('telegram')
                ? 'Saved. The Telegram change needs a server restart.'
                : 'Saved. Applies from the next run.';
            saved.value = listed
                ? outcome
                : `${outcome} The agent list could not be refreshed, so other views may show the old values until it is.`;
            focusAfterSave('agent-edit');
        } catch (err) {
            error.value = {
                title: 'Not saved.',
                items: [err.error?.message || err.message || 'The server did not accept the request.'],
            };
        } finally {
            saving.value = false;
        }
    };

    const hasTelegram = !!agent.has_telegram;
    const agentProviders = f.provider && !AGENT_PROVIDERS.includes(f.provider)
        ? [...AGENT_PROVIDERS, f.provider]
        : AGENT_PROVIDERS;
    const summaryList = llmProviders.length > 0 ? llmProviders : SUMMARY_PROVIDERS;
    const summaryProviders = f.summaryProvider && !summaryList.includes(f.summaryProvider)
        ? [...summaryList, f.summaryProvider]
        : summaryList;
    const postures = [
        { value: '', label: `Server default (${serverPosture})` },
        { value: 'guarded', label: 'Guarded', desc: 'Asks you before a risky tool call.' },
        { value: 'full_control', label: 'Full control', desc: 'Runs every tool without asking.' },
        { value: 'autonomous', label: 'Autonomous', desc: 'Runs every tool without asking, and expects nobody to be watching: for background agents, scheduled jobs and subagents.' },
    ];
    const telegramActions = [
        { value: 'keep', label: hasTelegram ? 'Keep it' : 'None' },
        { value: 'set', label: hasTelegram ? 'Replace it' : 'Set a token' },
        ...(hasTelegram ? [{ value: 'remove', label: 'Remove it' }] : []),
    ];

    const body = {
        general: () => html`
            <${Field} id="agent-description" label="Description" changed=${changed('description')}
                      hint="A line about what this agent is for. Optional.">
                ${(a) => html`
                    <input ...${a} class="settings-input" type="text"
                           value=${f.description}
                           onInput=${e => set('description')(e.target.value)} />
                `}
            <//>
            <${Field} id="agent-model" label="Model" changed=${changed('model')}
                      hint="Leave empty to use the server default."
                      below=${html`
                          <p class="sf-readback">
                              Runs on <${ModelDisplay} value=${f.model.trim()} defaultValue=${serverModelId} />
                              ${f.model.trim() && html`
                                  <button class="link-btn" type="button"
                                          onClick=${() => {
                                              set('model')('');
                                              // This button goes away with the override.
                                              const input = document.getElementById('agent-model');
                                              if (input) input.focus();
                                          }}>Use the server default</button>
                              `}
                          </p>
                      `}>
                ${(a) => html`
                    <input ...${a} class="settings-input sf-mono" type="text"
                           list="agent-model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${serverModelId || 'server default'}
                           value=${f.model}
                           onInput=${e => set('model')(e.target.value)} />
                    <datalist id="agent-model-suggestions">
                        ${MODEL_SUGGESTIONS.map(m => html`<option value=${m} key=${m} />`)}
                    </datalist>
                `}
            <//>
            <${Field} id="agent-provider" label="Provider" changed=${changed('provider')}
                      below=${html`
                          <p class="sf-readback">
                              Runs on <${ProviderDisplay} value=${f.provider} defaultValue=${serverProvider || 'openai'} />
                          </p>
                      `}>
                ${(a) => html`
                    <select ...${a} class="settings-select" value=${f.provider}
                            onChange=${e => set('provider')(e.target.value)}>
                        <option value="">Server default (${providerName(serverProvider || 'openai')})</option>
                        ${agentProviders.map(p => html`<option value=${p} key=${p}>${providerName(p)}</option>`)}
                    </select>
                `}
            <//>
            <${Field} id="agent-posture" label="Posture" group changed=${changed('posture')}>
                ${(a) => html`
                    <${Choice} attrs=${a} name="agent-posture" value=${f.posture}
                               options=${postures} onChange=${set('posture')} />
                `}
            <//>
        `,

        reasoning: () => html`
            <${BudgetField} id="agent-thinking" label="Anthropic thinking budget"
                mode=${f.thinkingMode} draft=${f.thinkingDraft}
                serverValue=${llm.anthropic?.thinking_budget_tokens}
                changed=${changed('thinking')} warn=${warnings.thinking}
                onMode=${m => { form.value = { ...form.value, thinkingMode: m, thinkingDraft: m === 'custom' ? form.value.thinkingDraft : '' }; saved.value = ''; }}
                onDraft=${set('thinkingDraft')} />
            <${Field} id="agent-effort" label="OpenAI reasoning effort" changed=${changed('effort')}>
                ${(a) => html`
                    <select ...${a} class="settings-select" value=${f.effort}
                            onChange=${e => set('effort')(e.target.value)}>
                        <option value="">Server default (${llm.openai?.reasoning_effort || 'no override'})</option>
                        ${REASONING_EFFORTS.map(e => html`<option value=${e} key=${e}>${e[0].toUpperCase() + e.slice(1)}</option>`)}
                    </select>
                `}
            <//>
            <${BudgetField} id="agent-gemini" label="Gemini thinking budget"
                mode=${f.geminiMode} draft=${f.geminiDraft}
                serverValue=${llm.gemini?.thinking_budget}
                changed=${changed('gemini')} warn=${warnings.gemini}
                onMode=${m => { form.value = { ...form.value, geminiMode: m, geminiDraft: m === 'custom' ? form.value.geminiDraft : '' }; saved.value = ''; }}
                onDraft=${set('geminiDraft')} />
        `,

        summaries: () => html`
            <${Field} id="agent-summary-provider" label="Provider"
                      changed=${changed('summaryProvider')} warn=${warnings.summaryProvider}>
                ${(a) => html`
                    <select ...${a} class="settings-select" value=${f.summaryProvider}
                            onChange=${e => set('summaryProvider')(e.target.value)}>
                        <option value="">Server default (${serverSummaryProvider ? providerName(serverSummaryProvider) : 'same as the agent'})</option>
                        ${summaryProviders.map(p => html`<option value=${p} key=${p}>${providerName(p)}</option>`)}
                    </select>
                `}
            <//>
            <${Field} id="agent-summary-model" label="Model"
                      changed=${changed('summaryModel')} warn=${warnings.summaryModel}>
                ${(a) => html`
                    <input ...${a} class="settings-input sf-mono" type="text"
                           list="agent-summary-model-suggestions" spellcheck="false" autocomplete="off"
                           placeholder=${serverSummaryModel || 'server default'}
                           value=${f.summaryModel}
                           onInput=${e => set('summaryModel')(e.target.value)} />
                    <datalist id="agent-summary-model-suggestions">
                        ${MODEL_SUGGESTIONS.map(m => html`<option value=${m} key=${m} />`)}
                    </datalist>
                `}
            <//>
        `,

        telegram: () => html`
            <div class="sf">
                <span class="sf-label">Stored token</span>
                <div class="sf-body">
                    <p class="key-state">
                        <span class="lamp ${hasTelegram ? 'lamp--ok' : 'lamp--off'}" aria-hidden="true"></span>
                        <span>${hasTelegram ? 'A token is stored. It is never shown.' : 'None.'}</span>
                    </p>
                </div>
            </div>
            <${Field} id="agent-telegram" label="Change" group
                      changed=${changed('telegram')} warn=${warnings.telegram}
                      below=${f.telegramAction === 'set' && html`
                          <div class="sf-control sf-control--follow">
                              <input class="settings-input sf-mono" type="password"
                                     id="agent-telegram-token"
                                     aria-label="Telegram bot token"
                                     autocomplete="off" spellcheck="false"
                                     placeholder="Paste the bot token"
                                     value=${f.telegramToken}
                                     onInput=${e => set('telegramToken')(e.target.value)} />
                          </div>
                      `}>
                ${(a) => html`
                    <${Choice} attrs=${a} name="agent-telegram" inline value=${f.telegramAction}
                               options=${telegramActions}
                               onChange=${v => { form.value = { ...form.value, telegramAction: v, telegramToken: v === 'set' ? form.value.telegramToken : '' }; saved.value = ''; }} />
                `}
            <//>
        `,

        debug: () => html`
            <${Field} id="agent-debug" label="Context-window inspection"
                      changed=${changed('debugMode')} hint=${DEBUG_MODE_HINT}>
                ${(a) => html`<${Switch} attrs=${a} checked=${f.debugMode} onChange=${set('debugMode')} />`}
            <//>
        `,
    };

    return html`
        <${SettingsDialog}
            name="agent-edit"
            title=${`${agent.name} settings`}
            sections=${SECTIONS}
            active=${section.value}
            onSelect=${id => { section.value = id; }}
            unsaved=${patch.sections}
            onClose=${onClose}
            footer=${html`
                <${SaveBar} count=${patch.changed.length} saving=${saving.value} saved=${saved.value}
                            error=${error.value} onSave=${onSave} onClose=${onClose} />
            `}>
            ${(body[section.value] || body.general)()}
        <//>
    `;
}
