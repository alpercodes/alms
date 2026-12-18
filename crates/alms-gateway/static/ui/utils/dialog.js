/**
 * Shared behaviour for the two modal dialogs (Settings, Agent settings).
 *
 * `focusOnMount` is a ref callback: it moves focus into the dialog the
 * first time the element appears, so Escape and Tab act on the dialog
 * rather than on whatever opened it. It marks the element so that later
 * re-renders, which call the ref again, leave the operator's focus alone.
 */
export function focusOnMount(el) {
    if (!el || el.dataset.focused) return;
    el.dataset.focused = '1';
    el.focus({ preventScroll: true });
}

/** Build a keydown handler that closes the dialog on Escape. */
export function closeOnEscape(onClose) {
    return (e) => {
        if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
        }
    };
}
