import { html } from '../deps.js';

// Inline SVG icons. All are drawn on a 16-unit grid with a 1.5 stroke and
// take their colour from `currentColor`, so a button's text colour and its
// icon never disagree. They are decorative: every caller pairs one with a
// visible label or an aria-label.

const icon = (body, size = 16) => html`<svg class="icon" width=${size} height=${size} viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const IconChat = () => icon(html`<path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z"/>`);
export const IconClock = () => icon(html`<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3l2 1.5"/>`);
export const IconUsers = () => icon(html`<circle cx="6" cy="5.5" r="2.25"/><path d="M2 13c0-2.2 1.8-3.5 4-3.5s4 1.3 4 3.5"/><path d="M10.5 3.6a2.25 2.25 0 010 3.8M12 9.8c1.2.5 2 1.6 2 3.2"/>`);
export const IconFolder = () => icon(html`<path d="M2 4.5a1 1 0 011-1h3l1.5 1.5H13a1 1 0 011 1v6a1 1 0 01-1 1H3a1 1 0 01-1-1z"/>`);
export const IconCalendar = () => icon(html`<rect x="2.5" y="3.5" width="11" height="10" rx="1"/><path d="M5.5 2v3M10.5 2v3M2.5 7h11"/>`);
export const IconShield = () => icon(html`<path d="M8 2l5 2v4c0 3-2.1 4.9-5 6-2.9-1.1-5-3-5-6V4z"/><path d="M6 8l1.5 1.5L10 7"/>`);
export const IconChevronDown = () => icon(html`<path d="M4 6l4 4 4-4"/>`);
export const IconChevronLeft = () => icon(html`<path d="M10 4L6 8l4 4"/>`);
export const IconChevronRight = () => icon(html`<path d="M6 4l4 4-4 4"/>`);
export const IconX = () => icon(html`<path d="M4 4l8 8M12 4l-8 8"/>`);
export const IconSend = () => icon(html`<path d="M8 13V3M8 3L4 7M8 3l4 4"/>`);
export const IconStop = () => icon(html`<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="currentColor"/>`);
export const IconPlay = () => icon(html`<path d="M5 3.5l7 4.5-7 4.5z"/>`);
export const IconGear = () => icon(html`<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2"/>`);
export const IconPlus = () => icon(html`<path d="M8 3.5v9M3.5 8h9"/>`);
export const IconMenu = () => icon(html`<path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11"/>`);
export const IconSun = () => icon(html`<circle cx="8" cy="8" r="2.75"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>`);
export const IconMoon = () => icon(html`<path d="M13 9.5A5.5 5.5 0 016.5 3 5.5 5.5 0 1013 9.5z"/>`);
export const IconRuns = () => icon(html`<path d="M2.5 4h7M2.5 8h11M2.5 12h5"/><circle cx="12" cy="4" r="1.25"/><circle cx="10" cy="12" r="1.25"/>`);
export const IconActivity = () => icon(html`<path d="M1.5 8.5h3l1.5-4 3 7.5 1.5-3.5h4"/>`);
export const IconAudit = () => icon(html`<path d="M4 2.5h6l2.5 2.5v8.5H4z"/><path d="M6.25 8.5l1.25 1.25 2.25-2.5"/>`);
export const IconSliders = () => icon(html`<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6"/><circle cx="10" cy="5" r="1.5"/><circle cx="6" cy="11" r="1.5"/>`);
export const IconArrowLeft = () => icon(html`<path d="M13 8H3M3 8l4-4M3 8l4 4"/>`);
export const IconBell = () => icon(html`<path d="M4 11V7.5a4 4 0 018 0V11l1 1.5H3z"/><path d="M6.75 14h2.5"/>`);
export const IconSwap = () => icon(html`<path d="M2.5 5.5h10M12.5 5.5l-2.5-2.5M13.5 10.5h-10M3.5 10.5l2.5 2.5"/>`);
export const IconBranch = () => icon(html`<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5v6M4.5 9.5c0-2 7-1 7-2"/>`);
export const IconPlane = () => icon(html`<path d="M14 2L2 7l4.5 2L9 14z"/><path d="M6.5 9L14 2"/>`);
export const IconCheck = () => icon(html`<path d="M3.5 8.5l3 3 6-7"/>`);
export const IconRefresh = () => icon(html`<path d="M13 8a5 5 0 11-1.5-3.6"/><path d="M13 3v2.5h-2.5"/>`);
