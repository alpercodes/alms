# Frontend architecture and migration

The browser UI is built with Preact, Vite, and strict TypeScript and embedded
into the Rust gateway. A validated compatibility boundary allows the remaining
JavaScript screens to migrate one at a time. The visual design and layout are
described under [Design system](#design-system) below.

## Layout

- `crates/alms-gateway/static/ui/` remains the editable UI source.
- `frontend/` contains strict TypeScript contracts, the mandatory runtime bridge,
  Vitest coverage, and Playwright smoke tests.
- `crates/alms-gateway/static/ui-dist/` is deterministic Vite output. It is
  committed because `rust-embed` needs assets during a Rust-only build.
- `crates/alms-gateway/src/server/routes.rs` embeds only `static/ui-dist/`.

The source `index.html` loads `typed-entry.ts` before the existing
`app.js`. The entry installs `globalThis.__almsContracts`, which lets
existing JavaScript opt into strict Zod validation without a flag-day rewrite.
The central API client and both SSE hooks decode raw JSON inside that guarded
boundary, then validate every payload before store actions mutate state.
All currently consumed REST surfaces and SSE event types have explicit schemas;
unknown routes and event types are rejected rather than bypassing the boundary.

Contract failures are logged, rejected, and shown in a visible alert. They do
not continue into state stores. Persisted SSE failures trigger an authoritative
REST reconciliation before the stream resumes beyond the rejected frame.

### When a stream cannot connect

Both SSE hooks (`hooks/use-session-stream.js`, `hooks/use-agent-events.js`) run
the same reconnect loop, and report to `state/stream-health.js`:

- A healthy stream that drops is left to the browser's native reconnect first.
  Any error before `open` is a failed attempt, whatever the `readyState`; the
  hook closes the source and reopens it itself after 2, 4, 8, 16 and then every
  30 s. It never gives up, and there is one backoff timer per stream.
- At `STREAM_BANNER_AFTER_FAILURES` (4) consecutive failures, about 15 s, the
  hook calls `markStreamReconnecting`. The banner reads "Live updates lost.
  Reconnecting…" and the status line turns amber. The retries carry on.
- The failure count resets only on `open`, on a manual retry, and on a fresh
  open (navigation). `open` is also the only thing that takes the banner down
  for a stream that is still wanted, so it clears by itself when a background
  retry connects. A backoff reopen or a manual retry never clears it.
- The banner's button and the browser `online` event call
  `reconnectAllStreams()`: reopen now, backoff back to 2 s. A stream that is
  connected is left alone.
- The banner is up while any stream is down, so it clears once every stream
  that was down has opened.
- If an agent's session list cannot be loaded (`loadAgentSessions` in
  `hooks/use-boot.js`), the activity feed is opened anyway, so that a switch of
  agent during an outage still leaves a stream retrying.
- `markStreamDead` is the other state, "stopped": a frame that broke the
  contract with no event id to resume after, or a failed reconciliation. The
  hook has closed the stream and is not retrying, the banner reads "Live updates
  stopped" with a Reconnect button, and a click moves it into the loop above.

The banner's sentence (`role="alert"`) is the one live announcement; the status
lines drop their `role="status"` while it is up. Its button is a plain
`<button>` outside the alert.

## Pinned toolchain

- Node.js is pinned in `.node-version`.
- npm is pinned by `packageManager` and the CI install step.
- Exact dependency versions live in `package-lock.json`.

ALMS is not deployed and does not require compatibility with an older frontend
build, so the exact versions in `package-lock.json` are the supported baseline.
Markdown sanitizing, signal-driven activity, normalized entity updates, and DM
collapsible behavior have focused regression coverage.

### Dev-tooling overrides

`package.json` forces `minimatch` to 11.0.8, outside the `^10` ranges declared
by `eslint` 10.7.0 (`^10.2.4`) and `@typescript-eslint/typescript-estree`
8.63.0 (`^10.2.2`). The override came in at 11.0.1 (#199, 2026-11) to clear
GHSA-g3hv-75wg-m249, which has no 10.x fix. It moved to 11.0.8 (2026-12) for
GHSA-cf2h-pxjq-68xw (high; 11.0.0-11.0.6, a regression the 11.0.1 override
itself brought in) and GHSA-c859-jr93-m5j4 (moderate; 7.4.0-11.0.7); 11.0.8 is
the smallest release that clears both. `@eslint/config-array` 0.23.7 now
declares `^11.0.5` and no longer needs the override. Compatibility was checked
against `eslint` 10.7.0, `@eslint/config-array` 0.23.7 and `typescript-eslint`
8.63.0, so re-check their `minimatch` use when bumping them: npm applies the
override silently and `npm ls` still exits 0. Remove it once `eslint` and
`typescript-eslint` accept a patched `minimatch`.

## Runtime dependency baseline

These are the packages that reach the browser. Bumping any of them is a
decision, not a drift — record the reasoning here when you do.

| Package | Version | Why this version |
|---|---|---|
| `preact` | 10.29.7 | Rendering core. Still 10.x; no major taken. |
| `@preact/signals` | 2.9.3 | State primitive. See the 2.x note below. |
| `htm` | 3.1.1 | Tagged-template JSX alternative; no build step for legacy screens. |
| `marked` | 18.0.6 | Markdown for assistant message bodies. See the 15 -> 18 note below. |
| `dompurify` | 3.5.0 | Sanitizes `marked` output. Minor bumps only; security-relevant, keep current. Moved 3.4.12 -> 3.4.14 for GHSA-55q2-fjhq-7xh7 (#1250), then 3.4.14 -> 3.4.16 for GHSA-p98j-92pf-mc4p, then 3.4.16 -> 3.4.17 for GHSA-cg2g-xh64-v4q7, GHSA-mrv2-3pqr-j5jr and GHSA-c6gr-qvv4-5v3f, then 3.4.17 -> 3.5.0 for GHSA-qm7q-q8h9-jg8q and GHSA-hrxw-jjj6-2g2j — see the notes below. |
| `zod` | 4.6.6 | Schemas for the validated contract boundary. Moved 4.4.3 -> 4.6.6 for GHSA-mrhx-c7xc-m3w5 — see the note below. |

### Why `marked` is on 18.x rather than the 15.0.4 the CDN importmap pinned

Phase 5 (#1227) replaced the CDN importmap with a bundled, lockfile-pinned set
and moved `marked` across three majors in the same commit, unreviewed. #1232
audited that after the fact and kept the upgrade. The UI-relevant breaking
changes are:

- **v16** — packaging only: minified `lib/` output, `marked.min.js` and
  `lib/marked.cjs` removed, minimum Node raised to 20. We consume the ESM
  build through Vite on Node 22, so none of it reaches us.
- **v17** — list tokenizer rework: consecutive text tokens in lists, a
  simplified `listItem` renderer, checkbox tokens moved into the list
  tokenizer, loose-list text promoted to paragraph tokens. Rendering-relevant
  in principle. We override no renderers and call plain `marked.parse()`, so
  we only see the output shapes.
- **v18** — trailing blank lines are trimmed from block tokens, and the
  package moved to TypeScript 6.

Rendering output was diffed between 15.0.4 and 18.0.6 across ~45 markdown
inputs covering exactly those areas (tight/loose/ordered/nested lists, task
lists, lazy continuations, fenced and indented code, tables, blockquotes,
HTML blocks, trailing-blank-line variants). Three differences, all benign:

1. Loose task lists no longer emit a stray newline between the checkbox and
   its label (`<input …> \none` became `<input …> one`). HTML collapses that
   whitespace, so it was never visible — v18 is simply tidier.
2. Trailing blank lines after a raw HTML block are dropped. Whitespace-only.
3. `- ` on its own is now an empty list item instead of a literal `- `
   paragraph, which is the CommonMark-correct reading.

No regressions, so the upgrade stands. The important consumer to protect is
`utils/code-copy.js`, which parses `<pre><code class="language-x">…</code></pre>`
and strips the single trailing newline `marked` appends to fenced blocks —
precisely the kind of thing v18's block-token trimming could have removed. It
does not: the newline is still emitted, and `frontend/markdown-rendering.test.ts`
now pins that shape along with GFM soft breaks, task-list checkboxes surviving
sanitization, the `afterSanitizeAttributes` new-tab hook, and the XSS vectors.

### Why `dompurify` moved 3.4.12 -> 3.4.14

`npm audit` flagged GHSA-55q2-fjhq-7xh7 (moderate, CVSS 5.1) against
`dompurify <= 3.4.12` (#1250). Unlike the undici (#1243) and nanoid (#1249)
advisories, this is a direct production dependency that ships to the browser
and sanitizes every rendered assistant message, so the bump was checked against
how we actually call it rather than applied blind.

**We were not exposed.** The advisory needs two non-default preconditions
*together*: `IN_PLACE: true`, and a `beforeSanitizeElements` /
`uponSanitizeElement` hook that detaches the node it is inspecting. Given both,
`_sanitizeElements()` returns early without calling `_neutralizeSubtree()`, and
the detached subtree never enters `DOMPurify.removed` either — so a descendant
`<img>` keeps an attacker-supplied `onload` and fires it after `sanitize()`
returns, even though the returned root is clean.

`static/ui/deps.js` meets neither condition. It calls `DOMPurify.sanitize(raw)`
on a string with **no config object at all** — no `IN_PLACE`, no `RETURN_DOM*`,
no `ADD_TAGS` / `ALLOWED_ATTR` / `ALLOWED_TAGS` — and registers one
`afterSanitizeAttributes` hook that only sets `target` / `rel` on anchors. That
hook detaches nothing, and it runs at a hook point the vulnerable branch never
reaches. There is also no object left for the bug to act on: with string input
the dirty tree is built inside DOMPurify in an inert document and we consume
only the returned serialized HTML, so no caller holds a detached node for a
queued resource event to fire on. The advisory's own PoC depends on the
*application* building and retaining the dirty root; ours never sees one.

**One measured behaviour change.** 3.4.14's notes describe "another refactoring
run … flattened attribute validation", which is exactly the kind of change that
moves an allow-list quietly, so the two versions were diffed rather than
trusted. A 56-case differential of the full `renderMarkdown()` pipeline (same
`marked` options, same hook) covered ordinary markdown, raw HTML in model
output, `<form>` / `<iframe>` / `<object>` / `<template>` / `<style>`, URL
schemes (`javascript:`, `data:`, `vbscript:`, whitespace-obfuscated), MathML and
SVG mutation-XSS classics, DOM clobbering (`name="ownerDocument"`,
`name="body"`), custom elements, `is=`, and deep nesting. Exactly one output
differs: the SVG `pointer-events` and `vector-effect` presentation attributes on
`<rect>` are stripped by 3.4.12 and kept by 3.4.14. That is the documented
3.4.14 allow-list addition, and both attributes are presentational — no script
surface, no URL surface. Every other case, including all the hostile ones, was
byte-identical, so nothing `utils/code-copy.js` or
`utils/decorate-code-blocks.js` parses moved. Which DOM that differential ran
under isn't recorded. Under jsdom, its clobbering cases could not reach
`<form>` named-property clobbering at all (see the 3.4.16 note below). Run in
headless Chromium during the 3.4.16 bump, this bump's 86 cases plus six
form-clobbering cases still differ between 3.4.12 and 3.4.14 only in that SVG
case. `_isClobbered()` is identical in the two versions, so there was no form
change for jsdom to miss.

**3.4.14 rather than the minimum patch 3.4.13.** 3.4.13 clears the advisory on
its own; 3.4.14 is latest and avoids a second bump shortly after. Its extra fix
— bypasses when risky tags are allow-listed — is *not* a second exposure being
closed here, because we allow-list nothing.

`frontend/markdown-rendering.test.ts` pins the outcome: string-in / string-out
with the stock deny-list still applied (the configuration shape that keeps the
advisory inapplicable), the single 3.4.14 delta above, and inline-SVG active
content still failing closed.

**Audit threshold.** `ui:audit` is `npm audit --audit-level=moderate`. At `high`
this advisory would not have surfaced at all, which is why the threshold dropped
in the same change. The tree is clean at every level today, so `low` would pass
too — `moderate` is a deliberate coverage-versus-noise choice, since `low`
findings here are overwhelmingly transitive dev-tooling churn and a gate that
cries wolf gets waved through. The level lives in `package.json`; `ci.yml` calls
`npm run ui:audit` and deliberately does not name one.

### Why `dompurify` moved 3.4.14 -> 3.4.16

`npm audit` flagged GHSA-p98j-92pf-mc4p (low, CVSS 4.0 score 2.3) against
`dompurify >= 3.4.13, <= 3.4.15`. It is what GHSA-55q2-fjhq-7xh7's fix left
open. That fix neutralizes a hook-detached subtree only at the
`beforeSanitizeElements` and `uponSanitizeElement` sites. So under
`IN_PLACE: true`, a hook that removes a node from `afterSanitizeElements` or
`afterSanitizeAttributes` still leaves `on*` handlers armed on the detached
descendants.

**We are not exposed, for the same structural reason as before.** The advisory
needs both preconditions. `static/ui/deps.js` does register an
`afterSanitizeAttributes` hook, one of the two named sites, but the hook only
sets `target` / `rel` on anchors and detaches nothing. And `sanitize(raw)` runs
on a string with no config, so there is no `IN_PLACE` and no caller-owned live
tree. The bump is taken because this is the sanitizer for every rendered
message and the patch is a drop-in for how we call it, not because ALMS was
reachable. At `low` the advisory alone would not have failed the `moderate`
gate; it arrived alongside dev-only `undici` and `brace-expansion` advisories
that did.

**One behaviour change, fail-closed, and invisible to jsdom.** 3.4.15's
clobbering hardening makes `_isClobbered()` also flag a `<form>` whose
`removeAttributeNode` or `getAttributeNode` is shadowed by one of the form's
named properties. HTML creates those from the form's `<img>` elements and its
listed elements (`input` other than `type="image"`, `button`, `select`,
`textarea`, `fieldset`, `output`, `object`), keyed by `name` or `id`. That
includes an `<object>`, which DOMPurify would strip anyway, because the form is
checked before its children. It also includes a control after the form that
joins it with `form="…"`. `<form><input name="removeAttributeNode"></form>` now
renders as nothing (3.4.14: `<form><input></form>`), and anything inside such a
form goes with it. Chromium shows this. jsdom doesn't, because it doesn't
implement `[LegacyOverrideBuiltIns]` on `HTMLFormElement`, so neither the
86-case jsdom differential nor the Vitest suite can observe it. Re-run in
headless Chromium against the committed `deps` chunks, those 86 cases are still
byte-identical across 3.4.14 and 3.4.16; only added form cases of this shape
differ. A Vitest pin would pass on both versions, so there isn't one. 3.4.16's
hook-detach re-checks are no-ops for our hook, which detaches nothing. 3.4.15's
shadow-root change and 3.4.16's `IN_PLACE` fixes only apply to DOM-node input,
which we never pass. 3.4.16 also moves DOMPurify's build from rollup to
rolldown. The pins in `frontend/markdown-rendering.test.ts` stand unchanged.

### Why `dompurify` moved 3.4.16 -> 3.4.17

`npm audit` flagged three advisories against `dompurify <= 3.4.16`, all
published 2026-10-22 and all fixed in 3.4.17:

- GHSA-cg2g-xh64-v4q7 (critical, CVSS 4.0 score 9.2; `>= 3.4.4`). With
  `SAFE_FOR_TEMPLATES: true` and a DOM-returning mode (`RETURN_DOM`,
  `RETURN_DOM_FRAGMENT` or `IN_PLACE`), a template expression split across text
  nodes inside an attached shadow root survives, because the post-walk re-scrub
  never enters shadow roots.
- GHSA-mrv2-3pqr-j5jr (high, 7.6). What the 3.4.16 fix for GHSA-p98j-92pf-mc4p
  left open: under `IN_PLACE: true`, a hook that removes the current node's
  parent, or a sibling not yet visited, leaves that subtree's `on*` handlers
  armed.
- GHSA-c6gr-qvv4-5v3f (low). With `PARSER_MEDIA_TYPE: 'application/xhtml+xml'`,
  the guard that drops `attributeName="href"` from SMIL `<animate>` / `<set>`
  compares a case-preserved name against `attributename` and never fires.

**We are not exposed to any of them.** Each needs non-default configuration, and
`static/ui/deps.js` still calls `DOMPurify.sanitize(raw)` on a string with no
config object. So there is no `SAFE_FOR_TEMPLATES`, no `RETURN_DOM*`, no
`IN_PLACE`, and no `PARSER_MEDIA_TYPE`. The default `text/html` parser
lowercases `attributeName`, so that guard works. The one hook sets `target` /
`rel` on anchors and removes nothing. v0.2.3 loads 3.2.4 from esm.sh with the
same call shape, so it is in range for the second and third advisories but not
exposed to them either. The bump is taken because this is the sanitizer for
every rendered message and the patch is a drop-in for how we call it.

**No measured behaviour change.** 3.4.17 also "hardened several smaller edge
cases (namespaces, literal-text elements, `isValidAttribute()`)". Two of those
reach our path. The namespace check now reads `namespaceURI` and `nodeName`
through cached prototype getters instead of the element's own, clobberable,
properties. And `SAFE_FOR_XML`, on by default, now drops an HTML literal-text
element whose text holds `<` followed by `/`, `!` or a word character, not only
its own closing tag. `<style>` is the only such element the default allow-list
keeps, and 3.4.16 already drops it in exactly those cases: its generic check
removes a text-only element whose `textContent` and `innerHTML` both hold
markup, and a raw-text element's `innerHTML` is its text. A 42-case
differential of the `renderMarkdown()` pipeline (same `marked` options, same
hook) was run in headless Chromium, where `<form>` named-property clobbering is
live, against the npm `dist/purify.js` builds of both versions. It covered
ordinary markdown, task lists and fenced code, `<style>` blocks with and without
markup-like text, `onerror` / `<script>` / `javascript:` vectors, SVG and
MathML mutation-XSS shapes, SMIL `attributeName`, `<template>`, custom elements
and `is=`, and `<form>` controls named after every getter the namespace change
touches (`namespaceURI`, `tagName`, `nodeName`, `parentNode`, `nodeType`,
`childNodes`, `attributes`), including a control joined with `form="…"` and
forms inside `<svg>` and `<math>`. All 42 are byte-identical across 3.4.16 and
3.4.17. So are the 21 non-form cases under jsdom. The `IN_PLACE`, shadow-root
and `isValidAttribute()` changes apply only to DOM-node input or to an API we
don't call. The pins in `frontend/markdown-rendering.test.ts` stand unchanged.

### Why `dompurify` moved 3.4.17 -> 3.5.0

`npm audit` flagged two advisories against 3.4.17:

- GHSA-qm7q-q8h9-jg8q (moderate, CVSS 6.1; `< 3.4.18`) and GHSA-hrxw-jjj6-2g2j
  (high; `< 3.5.0`). With `SAFE_FOR_TEMPLATES: true`, a nested `<form>` or an
  orphaned end tag lets a template expression reassemble when the sanitized
  output is parsed again.

**We are not exposed to either.** Both need `SAFE_FOR_TEMPLATES`, and
`static/ui/deps.js` still calls `DOMPurify.sanitize(raw)` on a string with no
config object. v0.2.3 loads 3.2.4 from esm.sh with the same call, in range for
both and not exposed to either. 3.5.0 is the smallest release that clears both;
3.5.1 (2026-12-02) was a few days old when this was taken and adds nothing on
our path.

**One output change, fail-closed.** The 3.4.18 and 3.5.0 notes list behaviour
changes, and `purify.ts` was largely rewritten, so the differential was rerun:
58 cases of the `renderMarkdown()` pipeline (same `marked` options, same hook),
in jsdom and in headless Chromium where `<form>` named-property clobbering is
live, against the npm builds of both versions. It covered ordinary GFM; links
with `javascript:`, `data:`, `matrix:` and `xmpp:`; `onerror` / `<script>`;
`<style>`, `<textarea>`, `<title>`, `<xmp>` and `<plaintext>`; attribute
breakouts (`-->`, `</script>`, `</title>`, `]]>`); comments; SVG and MathML
mutation-XSS shapes; SMIL `attributeName`; `<template>`; custom elements and
`is=`; `<form>` controls named `attributes`, `nodeName`, `namespaceURI`,
`nodeType`, `childNodes`, `removeAttributeNode`, `getAttributeNode`,
`parentNode` and `tagName`, including one joined with `form="…"`; `<body>` /
`<html>` wrappers; and `<selectedcontent>`.
57 are byte-identical in both environments. The one change: 3.4.18 removed
`part`, `inputmode`, `exportparts` and `enterkeyhint` from the SVG tag
allow-list, so inside an `<svg>` they are now dropped and their text kept. It
is pinned in `frontend/markdown-rendering.test.ts`. The rest of the upstream
changes (`SAFE_FOR_TEMPLATES`, `IN_PLACE`, `CUSTOM_ELEMENT_HANDLING`, hook and
config re-entry, `WHOLE_DOCUMENT`, DOM-node input, `RETURN_DOM` types) apply to
configuration or input we don't use.

### Why `zod` moved 4.4.3 -> 4.6.6

`npm audit` flagged GHSA-mrhx-c7xc-m3w5 (high, CVSS 4.0 score 8.2;
CVE-2023-54404) against `zod < 4.6.6`. An array, set or map with an upper size
bound (`.max()`, `.length()`, `.size()`) checked that bound only after parsing
every element. An oversized input whose elements fail therefore built one issue
per element before the bound was reported, enough to exhaust memory. 4.6.6
(colinhacks/zod#6652) checks leading size bounds before walking the elements.
The advisory's description also mentions an array with no length constraint,
but the fix adds the pre-check only for bounded collections. An unbounded array
with many bad elements reports one issue per element, before and after.

**We are not exposed.** zod runs in the browser, at the contract boundary in
`frontend/contracts.ts`, against JSON from the gateway that served the page.
None of its 15 `z.array()` schemas declares a size bound, and it has no
`z.set()` or `z.map()`, so the gated path doesn't exist in our schemas. For
unbounded collections, 4.6.6 parses exactly as 4.4.3 did. The bump is taken
because zod is in the shipped bundle and the gate is a required check.

**4.6.6 is the minimum, two minors up.** No 4.4.x or 4.5.x release carries the
fix. 4.5.0 and 4.6.0 list soundness fixes as potentially breaking, so each one
was checked against the schemas:

- String `.min()` / `.max()` / `.length()` count code points instead of UTF-16
  code units (4.5). Our only string bound is `.min(1)`, which any non-empty
  string meets either way.
- Stricter formats: `z.iso.datetime()` requires seconds (4.5), and `z.ipv6()`,
  `z.ulid()`, `z.httpUrl()` and `z.emoji()` tighten (4.5, 4.6). We use none of
  them. Our only format is `z.string().uuid()`, which is unchanged.
- A `__proto__` key is always stripped from object and record input (4.5). For
  our shapes — `z.json()` payloads such as tool-call `params` / `result`, both
  records, and the `.passthrough()` objects — 4.4.3 already dropped it. The
  cases 4.5 closes (a schema that declares `__proto__`, a record key transform)
  don't occur here.
- A record's key schema governs only the keys it matches (4.5). Both our records
  use `z.string()` keys, which match every key.
- `safeParse()` builds its error lazily and without a stack trace, and error
  maps run on the first read of `error` (4.5, 4.6). `parseAtBoundary()` reads
  `result.error.issues` straight away and uses only each issue's `path` and
  `message`. No error map or `z.config()` is set.
- Schema methods are memoized on the prototype instead of bound per instance
  (4.5). Nothing detaches a method from a schema.
- Numeric-enum `.options`, the base64 and email patterns, JSON Schema output and
  the metadata getters (4.6). None of them is used.
- 4.6.6's own type fix declares a record's input and output as members
  (colinhacks/zod#6645). Both `tsc` projects in `ui:typecheck` pass.

A 22-case differential of the contract schemas' shapes across 4.4.3 and 4.6.6
was identical in `data` and in every issue's `path`, `code` and `message`. It
covered `__proto__` keys at the top level and nested inside `z.json()`, astral
and lone-surrogate strings against `.min(1)`, UUID variants, integer bounds, the
participants tuple, a discriminated union, and an array with failing elements.

zod 4.6.6 is published with npm provenance (`npm audit signatures` verifies
it). Its release notes say six malicious commits pushed to zod's `main` on
2026-09-21 were reverted the same day and never published, and that 4.6.6's
provenance names a pre-rewrite commit with identical contents.

In the rebuilt `static/ui-dist/`, two chunks change content: `index`, which
bundles zod, and `deps`, which bundles dompurify. The other chunks and
`index.html` change, if at all, only in the hashed file names they reference.

### Why `@preact/signals` is on 2.x

Same origin — bundled at 2.9.3 where the importmap pinned 1.3.0. The
behavioral change that matters is that **2.x defers DOM updates by an
animation frame** instead of applying them synchronously. Two consequences:

- Tests that mutate a signal must await the flush (`waitFor`, or `act`).
  Asserting synchronously after `signal.value = …` will read stale DOM.
- There is no background-tab stall: the scheduler races
  `requestAnimationFrame` against a 35 ms `setTimeout`, so updates still land
  when rAF is throttled or absent.

The load-bearing consumer is the sidebar active-run dot in `session-list.js`.
That dot has churned repeatedly (#1211 -> #1216 -> #1220 -> #1225 -> #1226 ->
#1228) and nothing covered it; #1239 came close to pinning it permanently *on*
via an unreconciled `Queued` row, but that was caught in review and fixed
before merge. `frontend/sidebar-activity-reactivity.test.ts` now drives the
real production path — SSE activity event -> core store -> `backgroundRuns`
computed -> `SessionList` row class — and asserts a run starting on a
**non-selected** row lights that row, which is the exact #1211 symptom.
Verified passing under 2.9.3. The #1239 near-miss is the argument for it: an
expensive review pass caught what a cheap test would have caught earlier.

### Correction: the "read signals in the component body" rule

`session-list.js` used to explain its shape by claiming that reading the
signals inside the `hasActiveRun` helper left non-selected rows unsubscribed
under @preact/signals 1.3.0, and that hoisting the reads into the component
body was what fixed #1211. **That was a misdiagnosis, and it is corrected in
the code as of #1232.** Three things establish it:

- @preact/signals tracks dependencies dynamically for the whole render pass
  (`__r` enters a per-component effect, keyed on a global current-computation
  pointer). Read depth cannot matter by construction — any `.value` read while
  that pointer is set is captured, body or five frames down.
- The pre-#1216 code already read `bgRuns.value` during render, and for a
  non-selected row the `&&` short-circuited straight into it. The subscription
  the fix claimed to add was already there.
- #1220 later fixed the same symptom with the actual root cause: the sidebar
  subscribed only to the active agent's per-agent SSE feed, so activity on
  another agent's session never arrived. `bgRuns` was not failing to be
  observed — it was failing to change.

What survives is narrower and still worth keeping: a `.value` that is never
*evaluated* is never subscribed, so a `&&` short-circuit that skips a read
genuinely can drop a subscription. Evaluating the signals at the call site
guarantees all three are read on every render. That is a real hazard and
independent of where the read sits.

## Design system

The console's look is defined in `static/ui/styles/tokens.css`. Read its header
before adding a colour.

**Colour means state.** Chrome is neutral. The six hues are the ones glass-cockpit
displays use, applied to agents:

| Token | Night | Day | Means |
|---|---|---|---|
| `--act` | `#5fd3e6` | `#006b7d` | Something the operator can act on: links, focus, primary buttons, the operator's own messages |
| `--auto` | `#e79be0` | `#96278a` | Agents acting on their own: DMs, subagents, scheduled jobs, notifications |
| `--ok` | `#6bd08f` | `#17703f` | Normal, finished well |
| `--hold` | `#f4b740` | `#8a5600` | Waiting for the operator, or a caution |
| `--fail` | `#ff7a70` | `#bd3124` | Failed, or a destructive control |
| `--busy` | `#ffffff` | `#14202b` | In progress |

Surfaces are `--panel` (work area), `--well` (recessed: session column, inspector,
code, inputs) and `--raised` (dialogs, the approval card). Text is `--ink`,
`--ink-2`, `--ink-3`. Every text pairing in use meets WCAG AA (4.5:1), hover
states included, and
`--line-strong`, the control border, is at least 3:1 against the surface it sits
on. Re-check both themes when changing any of these.

A colour is never the only signal. A lamp (`.lamp`) always sits beside the words
that say the same thing, and tool rows carry `done` / `failed` / `running` as text.

**Type** is B612 for the interface and B612 Mono for machine text (commands, paths,
tool names, code). B612 was commissioned by Airbus for flight-deck displays and is
drawn to stay legible on a screen read for hours, with unambiguous `0`/`O` and
`1`/`l`/`I`. Mono is for literals only, never for labels or prose. Labels are
sentence case.

**Layout** is three columns: the session column, the work area, and the inspector.

- The session column (`components/sidebar/index.js`) holds the wordmark, the
  connection state, the server posture, every session, and the system-wide entry
  points (Agents, Jobs, Settings). There is no global header at desktop widths.
- The work area (`app.js`) has a header naming the agent and what it is doing, the
  transcript, and the composer. Views scoped to the agent or session on screen
  (Workspace, Timeline, Runs, Audit, Agent settings) open from that header.
- The inspector (`components/panel/index.js`) shows one of six views and has a tab
  strip listing all of them.

Below 900px the session column becomes a drawer opened from a top bar
(`components/header.js`), and the inspector covers the work area.

**The rail** is the one drawn structure. It runs down the left of the transcript
and each event hangs a marker on it: a cyan ring for the operator, a solid dot for
the agent, a small dot per tool call coloured by outcome, an amber diamond where
the run is stopped for a decision, a magenta ring for a subagent or job report.
The markers are CSS pseudo-elements on the direct children of `.transcript`, so a
new kind of row gets a marker by adding one rule in `styles/transcript.css`.

**Pending approvals** appear twice on purpose: as a card in the transcript where
the tool call happened, and as a strip above the composer
(`components/chat/decision-strip.js`) that cannot scroll out of view. The header
status says the same. Keep all three in step.

**The approval card always shows the exact request**: the full JSON the gateway
holds, every key, untruncated, not behind a disclosure and not in a scroll box.
The structured summary above it (`renderParams`, shared with tool rows) is a
reading aid and leaves things out: a shell call's `env`, an `http_get`'s headers,
any text past 200 characters. Never let the summary stand in for the request.
`console.spec.ts` pins this.

**Motion** is limited to state: the pulse on an in-progress lamp, the spinner, the
streaming cursor. `prefers-reduced-motion` turns all of it off.

### Fonts

`@fontsource/b612` and `@fontsource/b612-mono` (5.3.1, OFL-1.1) are
devDependencies. `tokens.css` references five latin `woff2` files from them by
path, and Vite copies those into `static/ui-dist/assets/` with hashed names, about
87 kB in total. No JavaScript from either package ships. The console loads nothing
from another origin.

Only the latin subset is bundled (U+0000-00FF and a few punctuation marks). Other
characters, such as ş, ğ, İ, ł, arrows and box-drawing, fall back glyph by glyph to
the next font in the stack. In B612 Mono that can put `tree` output or a table out
of alignment. Both packages ship the latin subset and nothing else, so covering more
would mean a different source for the fonts, not another file from these packages.

The OFL asks that the licence travel with the fonts. Each package's `LICENSE` is
copied to `static/ui/public/licenses/`, which Vite publishes beside the assets, so
the gateway serves them at `/ui/licenses/`. Refresh those two files when bumping
either package.

### Browser coverage of the shell

`frontend/e2e/console.spec.ts` drives the shell against
`frontend/e2e/console-fixtures.ts`, a populated console (three agents, every
session type, a pending approval). It pins that every view stays reachable, that
Approve and Deny are reachable from the keyboard, and that the layout holds at
390px. To write screenshots of each state for design review:

```bash
ALMS_UI_SHOTS=/absolute/output/dir npx playwright test console.spec.ts
```

Use a directory outside `test-results/`, which Playwright clears on every run.

## Commands

```bash
npm ci
npm run ui:dev
npm run ui:check
npm run ui:build
npm run ui:test:e2e
```

`npm run ui:dev` proxies API and SSE paths to `http://127.0.0.1:8080` by
default. Set `ALMS_GATEWAY_URL` to point at a gateway on another origin.

`npm run ui:build` replaces `static/ui-dist/`. Commit the generated output
with its source change. CI rebuilds it and fails for tracked drift or omitted
untracked chunks. `make ci` installs the pinned frontend dependencies and runs
the non-browser frontend gates; Playwright is available as
`make frontend-test-e2e` and runs in the dedicated GitHub frontend job.

## State ownership and migration rule

New frontend code is strict TypeScript. Existing JavaScript migrates
screen-by-screen behind the mandatory runtime bridge. The typed core store owns
the authoritative normalized representations of agents, sessions, runs,
activity, messages, and jobs. Legacy screens may consume compatibility signals,
but server-entity writes go through named store actions. Snapshot-plus-buffer
reconciliation, lifecycle revisions, event cursors, and mutation generations
prevent stale network responses from regressing newer state.
