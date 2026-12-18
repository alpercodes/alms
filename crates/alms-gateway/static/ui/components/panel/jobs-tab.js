import { html, useEffect, useSignal } from '../../deps.js';
import {
    jobs, captureJobMutationGeneration, replaceJobs,
    createOptimisticJob, confirmOptimisticJobCreate, rollbackOptimisticJobCreate,
    cancelOptimisticJob, confirmOptimisticJobCancel, rollbackOptimisticJobCancel,
} from '../../state/jobs.js';
import { agents, activeAgentId } from '../../state/agents.js';
import { activePanelTab } from '../../state/panel.js';
import { listJobs, createJob, cancelJob } from '../../api/jobs.js';
import { fmtDate } from '../../utils/format.js';

let optimisticJobSequence = 0;

const PRESETS = [
    { label: '1m',   cron: '* * * * *',       desc: 'Every minute' },
    { label: '5m',   cron: '*/5 * * * *',     desc: 'Every 5 minutes' },
    { label: '15m',  cron: '*/15 * * * *',    desc: 'Every 15 minutes' },
    { label: '30m',  cron: '*/30 * * * *',    desc: 'Every 30 minutes' },
    { label: '1h',   cron: '0 * * * *',       desc: 'Every hour' },
    { label: '6h',   cron: '0 */6 * * *',     desc: 'Every 6 hours' },
    { label: '12h',  cron: '0 */12 * * *',    desc: 'Every 12 hours' },
    { label: '1d',   cron: '0 0 * * *',       desc: 'Daily at midnight' },
];

function isCancellableStatus(status) {
    return status === 'pending' || status === 'active';
}

function jobStatusLabel(job) {
    const status = job.status || 'active';
    if (!job.terminal_reason) return status;
    return `${status} (${job.terminal_reason.replaceAll('_', ' ')})`;
}

function retryLabel(job) {
    if (!job.retry_count) return '';
    return `${job.retry_count} dispatch ${job.retry_count === 1 ? 'retry' : 'retries'}`;
}

/** Human-readable description of a cron expression. */
function describeCron(expr) {
    if (!expr) return '';
    const preset = PRESETS.find(p => p.cron === expr.trim());
    if (preset) return preset.desc;
    const parts = expr.trim().split(/\s+/);
    if (parts.length !== 5) return 'Invalid cron (need 5 fields)';
    return expr;
}

/** Format a Date as a datetime-local input value (YYYY-MM-DDTHH:MM). */
function formatLocalDatetime(d) {
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Round a Date up to the nearest future minute. */
function defaultRunAt() {
    const d = new Date(Date.now() + 5 * 60_000); // 5 minutes from now
    d.setSeconds(0, 0);
    return formatLocalDatetime(d);
}

/** Current local datetime (floored to the minute) for the min attribute. */
function nowLocal() {
    const d = new Date();
    d.setSeconds(0, 0);
    return formatLocalDatetime(d);
}

async function refreshJobs() {
    const mutationGeneration = captureJobMutationGeneration();
    try {
        const data = await listJobs();
        replaceJobs(data.jobs || data || [], mutationGeneration);
    } catch (err) {
        console.error('[jobs] fetch failed:', err);
    }
}

export function JobsTab() {
    const scheduleMode = useSignal('recurring'); // 'recurring' | 'once'
    const cron = useSignal('');
    const runAt = useSignal(defaultRunAt());
    const prompt = useSignal('');
    const agentId = useSignal(activeAgentId.value || '');
    const error = useSignal('');
    const success = useSignal('');
    const loading = useSignal(false);
    const customMode = useSignal(false);

    useEffect(() => {
        if (activePanelTab.value === 'jobs') refreshJobs();
    }, [activePanelTab.value]);

    useEffect(() => { agentId.value = activeAgentId.value || ''; }, [activeAgentId.value]);

    const cronDesc = describeCron(cron.value);

    // Determine if the form is valid for submission.
    const hasSchedule = scheduleMode.value === 'once'
        ? !!runAt.value
        : !!cron.value.trim();
    const canSubmit = !!agentId.value && hasSchedule && !!prompt.value.trim();

    const onCreate = async () => {
        if (!canSubmit) return;
        error.value = '';
        success.value = '';
        loading.value = true;
        let optimisticId = null;
        try {
            let schedule;
            if (scheduleMode.value === 'once') {
                const localDate = new Date(runAt.value);
                if (isNaN(localDate.getTime())) {
                    error.value = 'Invalid date/time. Please select a valid date.';
                    loading.value = false;
                    return;
                }
                schedule = { type: 'once', run_at: localDate.toISOString() };
            } else {
                schedule = { type: 'recurring', cron: cron.value.trim() };
            }

            const request = {
                agent_id: agentId.value,
                schedule,
                prompt: prompt.value.trim(),
            };
            optimisticId = 'optimistic-job-' + (++optimisticJobSequence);
            createOptimisticJob({
                id: optimisticId,
                ...request,
                status: 'pending',
                next_run_at: null,
                last_run_at: null,
            });

            const created = await createJob(request);
            confirmOptimisticJobCreate(optimisticId, created);
            optimisticId = null;
            cron.value = '';
            prompt.value = '';
            customMode.value = false;
            runAt.value = defaultRunAt();
            success.value = scheduleMode.value === 'once'
                ? 'Job scheduled (one-time).'
                : 'Recurring job created.';
            setTimeout(() => { success.value = ''; }, 4000);
        } catch (err) {
            if (optimisticId) rollbackOptimisticJobCreate(optimisticId);
            const msg = err.error?.message || err.message || '';
            error.value = msg || 'Failed to create job. Check that all fields are filled and the schedule is valid.';
        } finally {
            loading.value = false;
        }
    };

    const onCancel = async (id) => {
        error.value = '';
        cancelOptimisticJob(id);
        try {
            const cancelled = await cancelJob(id);
            confirmOptimisticJobCancel(id, cancelled);
        } catch (err) {
            rollbackOptimisticJobCancel(id);
            if (err.status === 409) {
                await refreshJobs();
            }
            error.value = err.error?.message || err.message || 'Failed to cancel job';
        }
    };

    return html`
        <div>
            <div class="jobs-form">
                <select class="jobs-select" aria-label="Agent that runs the job" value=${agentId.value}
                        onChange=${e => { agentId.value = e.target.value; }}>
                    ${agents.value.map(a => html`
                        <option value=${a.id}>${a.name}</option>
                    `)}
                </select>

                <div class="schedule-mode-toggle">
                    <button class="cron-btn ${scheduleMode.value === 'recurring' ? 'active' : ''}"
                            onClick=${() => { scheduleMode.value = 'recurring'; }}>
                        Recurring
                    </button>
                    <button class="cron-btn ${scheduleMode.value === 'once' ? 'active' : ''}"
                            onClick=${() => { scheduleMode.value = 'once'; }}>
                        Run once
                    </button>
                </div>

                ${scheduleMode.value === 'recurring' ? html`
                    <div class="cron-presets">
                        ${PRESETS.map(p => html`
                            <button class="cron-btn ${cron.value === p.cron ? 'active' : ''}"
                                    title=${p.desc}
                                    onClick=${() => { cron.value = p.cron; customMode.value = false; }}>
                                ${p.label}
                            </button>
                        `)}
                        <button class="cron-btn ${customMode.value ? 'active' : ''}"
                                title="Custom cron expression"
                                onClick=${() => { customMode.value = true; cron.value = ''; }}>
                            custom
                        </button>
                    </div>

                    ${customMode.value && html`
                        <input class="jobs-input" type="text" placeholder="min hour dom mon dow"
                               aria-label="Cron expression"
                               value=${cron.value}
                               onInput=${e => { cron.value = e.target.value; }} />
                    `}

                    ${cron.value && html`
                        <div class="cron-preview">${cronDesc}</div>
                    `}
                ` : html`
                    <input class="jobs-input" type="datetime-local" aria-label="Run at"
                           value=${runAt.value}
                           min=${nowLocal()}
                           onInput=${e => { runAt.value = e.target.value; }} />
                `}

                <textarea class="jobs-textarea" rows="2" placeholder="What should the agent do?"
                          aria-label="Prompt for the agent"
                          value=${prompt.value}
                          onInput=${e => { prompt.value = e.target.value; }}></textarea>

                ${!agentId.value && html`
                    <div class="empty-state">
                        No agents available. Create an agent first.
                    </div>
                `}

                <button class="jobs-submit" onClick=${onCreate}
                        disabled=${loading.value || !canSubmit}>
                    ${loading.value ? 'Scheduling\u2026' : 'Schedule job'}
                </button>
            </div>

            ${success.value && html`<div class="jobs-success">${success.value}</div>`}
            ${error.value && html`<div class="jobs-error">${error.value}</div>`}

            <div class="jobs-divider"></div>

            ${jobs.value.length === 0
                ? html`<div class="jobs-empty">No scheduled jobs</div>`
                : jobs.value.map(j => html`
                    <div class="job-item">
                        <div class="job-prompt">${j.prompt || j.task || '(no prompt)'}</div>
                        <div class="job-meta">
                            <span>${describeCron(j.schedule?.cron) || (j.schedule?.type === 'once' ? 'Once at ' + fmtDate(j.schedule.run_at) : JSON.stringify(j.schedule))}</span>
                            ${j.next_run_at && html`<span>Next: ${fmtDate(j.next_run_at)}</span>`}
                            ${j.last_run_at && html`<span>Last run: ${fmtDate(j.last_run_at)}</span>`}
                            ${retryLabel(j) && html`<span>${retryLabel(j)}</span>`}
                            ${j.last_error && html`<span class="job-last-error">Last error: ${j.last_error}</span>`}
                        </div>
                        <span class="tag job-status job-status-${j.status || 'active'}">${jobStatusLabel(j)}</span>
                        ${isCancellableStatus(j.status || 'active') && !j.optimistic && html`
                            <button class="job-cancel" onClick=${() => onCancel(j.id)}>Cancel</button>
                        `}
                    </div>
                `)
            }
        </div>
    `;
}
