import { html, useEffect, useState } from '../../deps.js';
import { focusOnMount, dialogKeys } from '../../utils/dialog.js';
import { IconX } from '../../utils/icons.js';

/**
 * The frame both settings dialogs are built in: Settings (the server) and
 * Agent settings (one agent).
 *
 *   ┌──────────────────────────────────────────────┐
 *   │ Title                                    [x] │
 *   │ what this dialog changes, and when           │
 *   ├────────────┬─────────────────────────────────┤
 *   │ Section    │ Section title                   │
 *   │ Section  ● │ what the section is for         │
 *   │ Section    │                                 │
 *   │            │ Label      [ control ] unit     │
 *   │            │            help                 │
 *   ├────────────┴─────────────────────────────────┤
 *   │ 2 unsaved changes      [Cancel] [Save changes]│
 *   └──────────────────────────────────────────────┘
 *
 * The dialog has a fixed size. Only the pane scrolls, so the section list
 * and the Save button never move, and moving between sections does not
 * make the dialog jump. Below 720px the section list lies across the top
 * and the dialog fills the screen.
 *
 * The section list is a tablist: arrow keys move between sections, and
 * Tab goes from the list into the section. A section with unsaved changes
 * carries an amber mark, the console's colour for "waiting for you".
 *
 * Props:
 *   name        prefix for element ids, unique per dialog
 *   title       dialog heading
 *   lead        one or two sentences under the heading (optional)
 *   sections    [{ id, label, title?, lead?, group? }], in order. `group`
 *               starts a new block in the list, set apart by a rule.
 *   active      id of the section showing
 *   onSelect    (id) => void
 *   unsaved     ids of sections holding unsaved changes
 *   onClose     () => void
 *   footer      what the footer holds: status and buttons
 *   children    the body of the active section
 */
/** Where the section list turns from a column into a row. */
const NARROW = '(max-width: 720px)';

export function SettingsDialog({
    name, title, lead, sections, active, onSelect, unsaved = [], onClose, footer, children,
}) {
    const current = sections.find(s => s.id === active) || sections[0];
    const tabId = (id) => `${name}-tab-${id}`;

    // The list is a column, and a wrapping row below the breakpoint that
    // styles/dialogs.css lays it out by. Say which, from the same query.
    const [stacked, setStacked] = useState(() => window.matchMedia(NARROW).matches);
    useEffect(() => {
        const query = window.matchMedia(NARROW);
        const onChange = () => setStacked(query.matches);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, []);

    // A new section starts at its top, whatever the last one was scrolled to.
    useEffect(() => {
        const pane = document.getElementById(`${name}-pane`);
        if (pane) pane.scrollTop = 0;
    }, [current.id]);

    // Focus can fall out of the dialog to <body>: a control that had it
    // is removed, or becomes disabled. Keys pressed there never reach the
    // overlay's handler, so catch them here: Escape still closes, and Tab
    // comes back in.
    useEffect(() => {
        const onKey = (e) => {
            const dialog = document.getElementById(`${name}-dialog`);
            if (!dialog || dialog.contains(e.target)) return;
            if (e.key === 'Escape') {
                onClose();
            } else if (e.key === 'Tab') {
                e.preventDefault();
                dialog.focus();
            }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [name, onClose]);

    const onNavKeyDown = (e) => {
        const focused = sections.findIndex(s => tabId(s.id) === e.target.id);
        const idx = focused >= 0 ? focused : sections.findIndex(s => s.id === current.id);
        let next = -1;
        // Both axes: the list is a column at desktop widths and a row
        // that wraps at phone widths.
        if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (idx + 1) % sections.length;
        else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (idx - 1 + sections.length) % sections.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = sections.length - 1;
        if (next < 0) return;
        e.preventDefault();
        onSelect(sections[next].id);
        // By id, not by selected state: the button exists already, the
        // attribute that marks it selected lands a frame later.
        const btn = document.getElementById(tabId(sections[next].id));
        if (btn) btn.focus();
    };

    // A click beside the dialog closes it only when that loses nothing.
    // With edits waiting, leaving takes Cancel, the close button or Escape.
    const onOverlayClick = (e) => {
        if (e.target === e.currentTarget && unsaved.length === 0) onClose();
    };

    return html`
        <div class="settings-overlay open" onClick=${onOverlayClick} onKeyDown=${dialogKeys(onClose)}>
            <div class="settings-modal" role="dialog" aria-modal="true" id=${`${name}-dialog`}
                 aria-labelledby=${`${name}-title`} tabindex="-1" ref=${focusOnMount}>
                <header class="sd-head">
                    <div class="sd-head-text">
                        <h2 id=${`${name}-title`}>${title}</h2>
                        ${lead && html`<p class="sd-lead">${lead}</p>`}
                    </div>
                    <button class="icon-btn sd-close" type="button"
                            aria-label=${`Close ${title}`} title="Close"
                            onClick=${onClose}><${IconX} /></button>
                </header>

                <div class="sd-nav" role="tablist" aria-label=${`${title} sections`}
                     aria-orientation=${stacked ? 'horizontal' : 'vertical'} onKeyDown=${onNavKeyDown}>
                    ${sections.map(s => {
                        const selected = s.id === current.id;
                        const dirty = unsaved.includes(s.id);
                        return html`
                            <button class="sd-tab ${selected ? 'active' : ''} ${s.group ? 'sd-tab--group' : ''}"
                                    type="button" key=${s.id}
                                    role="tab"
                                    id=${tabId(s.id)}
                                    aria-selected=${selected}
                                    aria-label=${dirty ? `${s.label}, unsaved changes` : undefined}
                                    aria-controls=${`${name}-pane`}
                                    tabindex=${selected ? 0 : -1}
                                    onClick=${() => onSelect(s.id)}>
                                <span class="sd-tab-label">${s.label}</span>
                                ${dirty && html`<span class="sd-tab-mark" aria-hidden="true"></span>`}
                            </button>
                        `;
                    })}
                </div>

                <div class="sd-pane" id=${`${name}-pane`} role="tabpanel"
                     aria-labelledby=${tabId(current.id)}>
                    <h3 class="sd-pane-title">${current.title || current.label}</h3>
                    ${current.lead && html`<p class="sd-pane-lead">${current.lead}</p>`}
                    ${children}
                </div>

                <footer class="sd-foot">${footer}</footer>
            </div>
        </div>
    `;
}

/**
 * The footer both dialogs share: what state the form is in, then the two
 * buttons.
 *
 * The status line always says one thing: nothing to save, how many changes
 * are waiting, that a save is running, that it worked, or why it did not.
 * Save is disabled while there is nothing to save, and the other button
 * reads Close then, since there is nothing to cancel. Save is not disabled
 * while a save runs: it has focus then, and disabling it would drop it.
 *
 * `error` is `{ title, items }`: a heading that says what was and was not
 * saved, and the reasons. A save can half work, so the heading is the
 * caller's to word.
 */
export function SaveBar({ count, saving, saved, error, onSave, onClose }) {
    let status = 'No unsaved changes';
    let cls = '';
    if (saving) {
        status = 'Saving\u2026';
    } else if (count > 0) {
        status = count === 1 ? '1 unsaved change' : `${count} unsaved changes`;
        cls = 'sd-status--unsaved';
    } else if (saved) {
        status = saved;
        cls = 'sd-status--saved';
    }
    return html`
        ${error && html`
            <div class="sd-error" role="alert">
                <strong>${error.title}</strong>
                ${error.items.length > 1
                    ? html`<ul>${error.items.map(m => html`<li key=${m}>${m}</li>`)}</ul>`
                    : html` ${error.items[0] || ''}`}
            </div>
        `}
        <div class="sd-foot-row">
            <p class="sd-status ${cls}" role="status">
                ${cls && html`<span class="lamp ${cls === 'sd-status--saved' ? 'lamp--ok' : 'lamp--hold'}" aria-hidden="true"></span>`}
                <span>${status}</span>
            </p>
            <button class="settings-cancel" type="button" onClick=${onClose}>
                ${count > 0 ? 'Cancel' : 'Close'}
            </button>
            <button class="settings-save" type="button"
                    onClick=${() => { if (!saving) onSave(); }}
                    disabled=${count === 0}>
                Save changes
            </button>
        </div>
    `;
}

/**
 * After a save that worked, Save is disabled: there is nothing left to
 * send. It had focus, and a disabled button cannot keep it, so hand focus
 * to the button beside it.
 */
export function focusAfterSave(name) {
    requestAnimationFrame(() => {
        const close = document.querySelector(`#${name}-dialog .settings-cancel`);
        if (close) close.focus();
    });
}
