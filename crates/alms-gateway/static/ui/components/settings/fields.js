import { html } from '../../deps.js';

/**
 * Form parts shared by the two settings dialogs.
 *
 * Every row has the same shape, so a section reads down two straight
 * edges: labels on the left, controls on the right.
 *
 *   Label            [ control ] unit
 *                    help: what it does and what a sane value is
 *                    warning, when the value will be rejected
 *
 * A row with an unsaved value carries an amber bar on its left edge.
 */

/** A titled block of rows inside a section. */
export function Group({ title, note, children }) {
    const id = `sf-group-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    return html`
        <section class="sf-group" aria-labelledby=${id}>
            <h4 class="sf-group-title" id=${id}>${title}</h4>
            ${note && html`<p class="sf-group-note">${note}</p>`}
            ${children}
        </section>
    `;
}

/**
 * One labelled row.
 *
 * `children` is a function. It is called with the attributes that tie the
 * control to its label, help and warning, to be spread onto the control:
 *
 *   <${Field} id="set-model" label="Model" hint="Any model id.">
 *       ${(a) => html`<input ...${a} class="settings-input" />`}
 *   <//>
 *
 * Props:
 *   id       id of the control; the label, help and warning ids derive from it
 *   label    the label text
 *   hint     help under the control (string or markup)
 *   warn     a value the server will reject, said before saving
 *   changed  the value differs from what is stored
 *   group    the control is a set of radios: label it as a group instead
 *   below    extra markup under the control and above the help
 */
export function Field({ id, label, hint, warn, changed, group, below, children }) {
    // The unsaved state is part of the control's description, not of its
    // name: a field is still called "Model" after it has been edited.
    const described = [hint && `${id}-hint`, warn && `${id}-warn`, changed && `${id}-state`]
        .filter(Boolean).join(' ');
    const attrs = group
        ? { 'aria-labelledby': `${id}-label` }
        : { id };
    if (described) attrs['aria-describedby'] = described;
    if (warn) attrs['aria-invalid'] = 'true';

    return html`
        <div class="sf ${changed ? 'sf--changed' : ''} ${warn ? 'sf--warn' : ''}">
            ${group
                ? html`<span class="sf-label" id=${`${id}-label`}>${label}</span>`
                : html`<label class="sf-label" for=${id}>${label}</label>`}
            <div class="sf-body">
                <div class="sf-control">${children(attrs)}</div>
                ${below}
                ${hint && html`<p class="sf-hint" id=${`${id}-hint`}>${hint}</p>`}
                ${warn && html`<p class="sf-warn" id=${`${id}-warn`}>${warn}</p>`}
                ${changed && html`<span class="sr-only" id=${`${id}-state`}>Not saved yet.</span>`}
            </div>
        </div>
    `;
}

/** A number with its unit beside it, so no label needs "(seconds)". */
export function NumberInput({ attrs, value, onInput, unit, size = 'md', note, ...rest }) {
    return html`
        <input ...${attrs} ...${rest} class="settings-input sf-num sf-num--${size}" type="number"
               inputmode="numeric"
               value=${value}
               onInput=${e => onInput(e.target.value)} />
        ${unit && html`<span class="sf-unit">${unit}</span>`}
        ${note && html`<span class="sf-unit sf-unit--note">${note}</span>`}
    `;
}

/**
 * An on/off switch. The control is a checkbox with the switch role; the
 * word beside it repeats the state for sighted users and is hidden from
 * assistive technology, which announces the state itself.
 */
export function Switch({ attrs, checked, onChange, disabled }) {
    return html`
        <input ...${attrs} class="sf-switch" type="checkbox" role="switch"
               checked=${checked}
               disabled=${disabled}
               onChange=${e => onChange(e.target.checked)} />
        <span class="sf-switch-text" aria-hidden="true">${checked ? 'On' : 'Off'}</span>
    `;
}

/**
 * A choice between a few options, each with a line saying what it does.
 * Native radios: arrow keys move the choice, Tab moves past the group.
 *
 * `options` is [{ value, label, desc? }].
 */
export function Choice({ attrs, name, value, options, onChange, inline }) {
    return html`
        <div ...${attrs} class="sf-choice ${inline ? 'sf-choice--inline' : ''}" role="radiogroup">
            ${options.map(o => html`
                <label class="sf-option ${o.value === value ? 'selected' : ''}" key=${o.value}>
                    <input type="radio" name=${name} value=${o.value}
                           checked=${o.value === value}
                           onChange=${() => onChange(o.value)} />
                    <span class="sf-option-text">
                        <span class="sf-option-label">${o.label}</span>
                        ${o.desc && html`<span class="sf-option-desc">${o.desc}</span>`}
                    </span>
                </label>
            `)}
        </div>
    `;
}

/** Values the dialog shows and cannot change: a label and a value per line. */
export function Facts({ rows }) {
    return html`
        <dl class="sf-facts">
            ${rows.map(([label, value]) => html`
                <div class="sf-fact" key=${label}>
                    <dt>${label}</dt>
                    <dd>${value}</dd>
                </div>
            `)}
        </dl>
    `;
}

/** Seconds, read back in the largest unit that fits: "1 h", "2 d". */
export function durationNote(value) {
    const secs = Number(value);
    if (value === '' || !Number.isFinite(secs) || secs < 60) return '';
    const units = [[86400, 'd'], [3600, 'h'], [60, 'min']];
    for (const [size, unit] of units) {
        if (secs >= size) {
            const n = secs / size;
            return `= ${Number.isInteger(n) ? n : n.toFixed(1)} ${unit}`;
        }
    }
    return '';
}
