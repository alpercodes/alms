/**
 * Shared keyboard and focus behaviour for the two modal dialogs (Settings,
 * Agent settings).
 *
 * A dialog built from these does what `aria-modal` promises:
 *   - focus moves into it when it opens,
 *   - Tab and Shift+Tab stay inside it,
 *   - Escape closes it,
 *   - focus goes back to the control that opened it when it closes.
 */

const FOCUSABLE = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    'summary',
    '[tabindex]:not([tabindex="-1"])',
].join(',');

/** Controls that opened the dialogs now showing, innermost last. */
const openers = [];

/**
 * Ref callback for the dialog element.
 *
 * Preact calls a ref with the element on mount and with `null` on unmount,
 * and only then, because this function's identity never changes. On mount
 * it remembers what had focus and moves focus into the dialog. On unmount
 * it puts focus back, provided that control is still in the document.
 */
export function focusOnMount(el) {
    if (el) {
        openers.push(document.activeElement);
        el.focus({ preventScroll: true });
        return;
    }
    const opener = openers.pop();
    if (opener && typeof opener.focus === 'function' && document.contains(opener)) {
        opener.focus({ preventScroll: true });
    }
}

/** The elements Tab can land on inside `root`, in order. */
export function focusableWithin(root) {
    // tabindex="-1" takes an element out of the Tab order whatever it is:
    // the unselected tabs of a tablist are buttons, and Tab skips them.
    return Array.from(root.querySelectorAll(FOCUSABLE))
        .filter(el => el.getAttribute('tabindex') !== '-1' && el.getClientRects().length > 0);
}

/**
 * Keep Tab inside `root`. Call from a keydown handler; returns true when
 * it handled the key.
 */
export function containTab(e, root) {
    if (e.key !== 'Tab' || !root) return false;
    const items = focusableWithin(root);
    if (items.length === 0) {
        e.preventDefault();
        return true;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === root || !root.contains(active))) {
        e.preventDefault();
        last.focus();
        return true;
    }
    if (!e.shiftKey && (active === last || !root.contains(active))) {
        e.preventDefault();
        first.focus();
        return true;
    }
    return false;
}

/**
 * Keydown handler for a dialog overlay: Escape closes, Tab is contained
 * in the `[role="dialog"]` inside the overlay.
 */
export function dialogKeys(onClose) {
    return (e) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
            return;
        }
        containTab(e, e.currentTarget.querySelector('[role="dialog"]'));
    };
}
