/**
 * The redesigned console shell, driven against a populated fixture.
 *
 * These specs pin what the redesign must not lose: every view stays
 * reachable, a pending approval cannot scroll out of sight, Approve and
 * Deny are reachable from the keyboard, and the layout still works at a
 * phone width.
 *
 * Set `ALMS_UI_SHOTS=<dir>` to also write screenshots of each state, in
 * both themes, for design review. Without it nothing is written.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Page } from "@playwright/test";

import { APPROVAL, CHAT, installConsole } from "./console-fixtures";

const SHOTS = process.env.ALMS_UI_SHOTS;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  // Let colour transitions from the last interaction settle.
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function open(page: Page, theme: "dark" | "light" = "dark") {
  await page.addInitScript(
    ([key, value, sessionKey, sessionId]) => {
      localStorage.setItem(key, value);
      localStorage.setItem(sessionKey, sessionId);
    },
    ["alms_theme", theme, "alms_active_session_11111111-1111-4111-8111-111111111111", CHAT],
  );
  await page.goto(".");
  await expect(page.locator(".session-head-agent")).toHaveText("atlas");
}

const VIEWS = ["Workspace", "Timeline", "Runs", "Audit", "Agents", "Jobs"] as const;

test("the transcript shows the run on the rail, and a pending approval is pinned", async ({
  page,
}) => {
  await installConsole(page);
  await open(page);

  const transcript = page.locator("#messages");
  await expect(transcript.locator(".msg.user .msg-label")).toHaveText("You");
  await expect(transcript.locator(".msg.agent .msg-label").first()).toHaveText("atlas");
  await expect(transcript.locator(".tc-row")).toHaveCount(5);
  await expect(transcript.locator(".tc-row.tc-fail")).toHaveCount(1);
  await expect(transcript.locator(".sa-card")).toContainText("reviewer");

  // The approval is in the transcript where the call happened...
  const card = page.locator(".approval-card");
  await expect(card).toContainText("Approval needed");
  await expect(card).toContainText("UPDATE_GOLDEN=1 cargo test");
  // ...and stated again where it cannot scroll away.
  await expect(page.locator(".decision-strip")).toContainText("waiting for your decision");
  await expect(page.locator(".session-head-status")).toHaveText("Waiting for your decision");
  // The stopped run's own "Thinking" row would contradict the card.
  await expect(transcript.locator(".msg--status")).toHaveCount(0);

  await shot(page, "desktop-dark-transcript");
  await page.locator("#messages").evaluate((el) => {
    el.scrollTo(0, 0);
  });
  await shot(page, "desktop-dark-transcript-top");
  await page.locator(".tc-row.tc-fail").click();
  await expect(page.locator(".tc-row.tc-fail .tc-detail")).toBeVisible();
  await page.locator(".tc-row.tc-fail").scrollIntoViewIfNeeded();
  await shot(page, "desktop-dark-tool-open");
});

test("the approval card shows everything in the request without a click", async ({ page }) => {
  // The summary on the card is the transcript row's renderer, which shows a
  // shell call as its `command` alone. `env` is merged into the child's
  // environment, so `LD_PRELOAD` here changes what "ls -la" runs. If the card
  // showed only the summary, an operator would approve a request they never
  // saw. Nothing below is allowed to need a click, a hover or a scroll box.
  await installConsole(page, {
    approval: {
      tool: "shell",
      params: {
        command: "ls -la",
        env: { LD_PRELOAD: "/tmp/evil.so" },
        run_in_background: true,
        timeout_secs: 900,
      },
    },
  });
  await open(page);

  const card = page.locator(".approval-card");
  const exact = card.locator(".approval-card-raw");
  await expect(exact).toBeVisible();
  await expect(exact).toContainText('"command": "ls -la"');
  await expect(exact).toContainText('"LD_PRELOAD": "/tmp/evil.so"');
  await expect(exact).toContainText('"run_in_background": true');
  await expect(exact).toContainText('"timeout_secs": 900');
  // Not inside a closed disclosure, and not clipped by a scroll box.
  await expect(card.locator("details")).toHaveCount(0);
  expect(await exact.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  await shot(page, "desktop-dark-approval-env");
});

test("the approval card does not truncate a long request", async ({ page }) => {
  // The row renderer cuts send_message text at 200 characters.
  const tail = "and then delete the release branch.";
  const message = `${"Please review the migration plan carefully. ".repeat(6)}${tail}`;
  await installConsole(page, {
    approval: {
      tool: "http_get",
      params: {
        url: "https://example.test/hook",
        headers: { Authorization: "Bearer abc123" },
        note: message,
      },
    },
  });
  await open(page);

  const exact = page.locator(".approval-card .approval-card-raw");
  await expect(exact).toContainText('"Authorization": "Bearer abc123"');
  await expect(exact).toContainText(tail);
});

test("dialogs keep Tab inside and give focus back when they close", async ({ page }) => {
  await installConsole(page, { idle: true });
  await open(page);

  const opener = page.locator(".side-nav").getByRole("button", { name: "Settings" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeFocused();

  // Shift+Tab from the dialog wraps to its last control; Tab from there
  // wraps to its first. Focus never reaches the page behind.
  // Save is disabled while nothing is unsaved, so the last control is Close.
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Close Settings" })).toBeFocused();
  // With a change waiting, Save is the last control instead.
  await dialog.getByRole("tab", { name: "Tools" }).click();
  await dialog.getByLabel("Sandbox root").fill("./work");
  await dialog.getByRole("button", { name: "Close Settings" }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Save changes" })).toBeFocused();
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  // The inspector hands focus back the same way, from its close button and
  // from Escape.
  const runs = page.locator(".view-switch").getByRole("button", { name: "Runs", exact: true });
  await runs.click();
  await page.getByRole("button", { name: "Close inspector" }).click();
  await expect(runs).toBeFocused();
  await runs.click();
  await page.getByRole("tab", { name: "Runs", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("#panel")).toHaveCount(0);
  await expect(runs).toBeFocused();
});

test("Escape inside an inspector field keeps the inspector and the draft", async ({ page }) => {
  // The Workspace editor keeps its draft in component state, so closing the
  // inspector discards it. Escape closes the inspector from its chrome, and
  // must not from inside a field.
  await installConsole(page, { idle: true });
  await open(page);

  await page
    .locator(".view-switch")
    .getByRole("button", { name: "Workspace", exact: true })
    .click();
  const editor = page.locator(".ws-textarea").first();
  await expect(editor).toHaveValue(/Coordinator/);
  // The editor copies the loaded file into its draft in an effect, a frame
  // after it mounts. Let that land before typing, as any person would.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  await editor.fill("# atlas\n\nUnsaved line.");
  await expect(editor).toHaveValue("# atlas\n\nUnsaved line.");
  await page.keyboard.press("Escape");
  await expect(page.locator("#panel")).toBeVisible();
  await expect(editor).toHaveValue("# atlas\n\nUnsaved line.");

  // Same for the Jobs prompt and the new-agent name.
  await page.getByRole("tab", { name: "Jobs", exact: true }).click();
  const prompt = page.getByRole("textbox", { name: "Prompt for the agent" });
  await prompt.fill("Run make ci.");
  await page.keyboard.press("Escape");
  await expect(prompt).toHaveValue("Run make ci.");
  await page.getByRole("tab", { name: "Agents", exact: true }).click();
  const name = page.getByRole("textbox", { name: "Agent name" });
  await name.fill("larry");
  await page.keyboard.press("Escape");
  await expect(name).toHaveValue("larry");

  // From a tab, Escape still closes it.
  await page.getByRole("tab", { name: "Agents", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator("#panel")).toHaveCount(0);
});

test("Enter on an agent card's Edit button opens the editor", async ({ page }) => {
  // The card is itself a keyboard target (Enter selects the agent). Its
  // handler used to swallow Enter from the buttons inside it too, so Edit
  // could only be reached with a mouse.
  await installConsole(page, { idle: true });
  await open(page);

  await page.locator(".side-nav").getByRole("button", { name: "Agents", exact: true }).click();
  const heph = page.locator(".agent-card", { hasText: "heph" });
  await heph.getByRole("button", { name: "Edit" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "heph settings" })).toBeVisible();
  // It did not select heph on the way.
  await expect(page.locator(".session-head-agent")).toHaveText("atlas");
  await page.keyboard.press("Escape");

  // Enter on the card itself still selects the agent.
  await heph.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".session-head-agent")).toHaveText("heph");
});

test("when a stream has stopped for good, the status line says so and the banner announces it once", async ({
  page,
}) => {
  // Not a connection failure: the stream delivered a frame the console
  // cannot recover from, so it closed the stream and is not retrying.
  await installConsole(page, { idle: true, streamsDown: true });
  await open(page);

  const banner = page.locator(".stream-dead-banner");
  await expect(banner).toContainText("Live updates stopped");
  // Exactly "Reconnect": a substring match would also accept the
  // "Reconnecting…" of the other state.
  await expect(banner.locator(".stream-dead-banner-action")).toHaveText("Reconnect");

  // "Connected" beside that banner would contradict it.
  const status = page.locator("#sidebar #status");
  await expect(status).toHaveText("Live updates stopped");
  await expect(page.locator(".side-status .lamp")).toHaveClass(/lamp--hold/);
  await expect(page.locator(".side-status .lamp")).not.toHaveClass(/lamp--ok/);

  // One announcement, not two: the banner's sentence is the alert, and the
  // status line stands down as a live region while it is up. The button is
  // outside the alert and is a button to assistive tech.
  await expect(banner.getByRole("alert")).toHaveCount(1);
  await expect(banner.getByRole("alert")).toHaveText(/^Live updates stopped\./);
  await expect(banner.getByRole("button", { name: "Reconnect", exact: true })).toBeVisible();
  await expect(status).not.toHaveAttribute("role", "status");
  await shot(page, "desktop-dark-stream-dead");
});

// A gateway that cannot be reached. The console reopens each stream after
// 2, 4, 8, 16 and then every 30 s, for ever. The 4th failure in a row, at
// about 14 s, raises the banner; the retries carry on behind it, and the
// first one that connects takes it down again. `page.clock` drives the
// console's timers. The clock also keeps running in real time, so every
// "not yet" check below leaves seconds of margin.

/**
 * Advance the console's clock a second at a time. A reopen that a timer
 * fires only fails once the browser has heard back from the network, so
 * `runFor` in one piece would fire a single retry and stop there: the next
 * one is not scheduled until the failure arrives. The short real wait
 * after each step is for that.
 */
async function advance(page: Page, seconds: number) {
  for (let i = 0; i < seconds; i += 1) {
    await page.clock.runFor(1_000);
    await page.waitForTimeout(40);
  }
}
for (const mode of ["502", "refused"] as const) {
  test(`a gateway that stays down (${mode}) raises the banner at about 15 s, and it clears itself when the gateway returns`, async ({
    page,
  }) => {
    const streamFault: { mode: "502" | "refused" | null } = { mode };
    await page.clock.install();
    await installConsole(page, { idle: true, streamFault });
    await open(page);

    const banner = page.locator(".stream-dead-banner");
    const status = page.locator("#sidebar #status");
    await expect(banner).toHaveCount(0);

    // 10 s in: three failures (0, 2, 6 s). Too early to say anything.
    await advance(page, 10);
    await expect(banner).toHaveCount(0);
    await expect(status).toHaveText("Connected");

    // 17 s in: the 4th failure was at 14 s.
    await advance(page, 7);
    await expect(banner).toContainText("Live updates lost. Reconnecting");
    await expect(banner.locator(".stream-dead-banner-action")).toHaveText("Retry now");
    await expect(status).toHaveText("Reconnecting…");
    await expect(page.locator(".side-status .lamp")).toHaveClass(/lamp--hold/);
    // Still one announcement, not two, and the button is a real button.
    await expect(banner.getByRole("alert")).toHaveCount(1);
    await expect(banner.getByRole("alert")).toHaveText(/^Live updates lost\./);
    await expect(banner.getByRole("button", { name: "Retry now", exact: true })).toBeVisible();
    await expect(status).not.toHaveAttribute("role", "status");
    await shot(page, `desktop-dark-stream-reconnecting-${mode}`);

    // It keeps trying, and the banner stays up while it does: past the
    // retries at 30 and 62 s.
    await advance(page, 60);
    await expect(banner).toHaveCount(1);

    // The gateway comes back. Nobody clicks anything: the next background
    // retry (at 92 s) connects, and the banner and the amber status go.
    streamFault.mode = null;
    await expect(banner).toHaveCount(1);
    await advance(page, 30);
    await expect(banner).toHaveCount(0);
    await expect(status).toHaveText("Connected");
    await expect(page.locator(".side-status .lamp")).toHaveClass(/lamp--ok/);

    // And it stays gone.
    await page.clock.runFor(120_000);
    await expect(banner).toHaveCount(0);
  });

  test(`the banner's button retries at once (${mode})`, async ({ page }) => {
    const streamFault: { mode: "502" | "refused" | null } = { mode };
    await page.clock.install();
    await installConsole(page, { idle: true, streamFault });
    await open(page);

    // Get to the 30 s plateau: failures at 14, 30 and 62 s, next retry at 92 s.
    const banner = page.locator(".stream-dead-banner");
    await advance(page, 70);
    const retryNow = banner.getByRole("button", { name: "Retry now", exact: true });
    await expect(retryNow).toBeVisible();

    // The gateway comes back. The click reopens the streams now, with the
    // clock left alone and the background retry some 20 s away, so this is
    // not that retry arriving. (A click while the gateway is still down
    // keeps the banner up; the behaviour suites pin that, because here the
    // 2 s retry that follows such a click would race the next step.)
    streamFault.mode = null;
    await retryNow.click();
    await expect(banner).toHaveCount(0);
    await expect(page.locator("#sidebar #status")).toHaveText("Connected");

    await page.clock.runFor(120_000);
    await expect(banner).toHaveCount(0);
  });
}

test("switching agent while the gateway is down keeps the console retrying", async ({ page }) => {
  // The switch closes both streams, and the activity feed used to be
  // reopened only after the new agent's session list had loaded. With the
  // gateway down that load fails, so no stream was left: nothing retried,
  // no banner, and the status line read "Connected" for good.
  const streamFault: { mode: "502" | "refused" | null } = { mode: "refused" };
  const sessionsFault = { refused: false };
  await page.clock.install();
  await installConsole(page, { idle: true, streamFault, sessionsFault });
  await open(page);

  const banner = page.locator(".stream-dead-banner");
  const status = page.locator("#sidebar #status");
  await advance(page, 17);
  await expect(banner).toContainText("Live updates lost");

  // REST is down as well by now. Select heph.
  sessionsFault.refused = true;
  await page.locator(".side-nav").getByRole("button", { name: "Agents", exact: true }).click();
  await page.locator(".agent-card", { hasText: "heph" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".session-head-agent")).toHaveText("heph");

  // The feed is retrying for the new agent: four more failures, and the
  // banner is back.
  await advance(page, 20);
  await expect(banner).toContainText("Live updates lost");
  await expect(status).toHaveText("Reconnecting…");

  // And when the gateway returns it clears by itself, as anywhere else.
  streamFault.mode = null;
  sessionsFault.refused = false;
  await advance(page, 35);
  await expect(banner).toHaveCount(0);
  await expect(status).toHaveText("Connected");
});

test("Approve and Deny are reachable from the keyboard and send the decision", async ({ page }) => {
  const decisions: unknown[] = [];
  await installConsole(page, { onDecision: (d) => decisions.push(d) });
  await open(page);

  // Scroll the card out of view; the strip must still take the operator to it.
  await page.locator("#messages").evaluate((el) => {
    el.scrollTo(0, 0);
  });
  await page.getByRole("button", { name: "Review" }).click();
  await expect(page.locator(`#approval-${APPROVAL}`)).toBeFocused();

  // From the card, Tab walks its contents in order and reaches Approve
  // before Deny. How many stops come first (the request disclosure, a
  // scrollable request) is not what this pins.
  const approve = page.getByRole("button", { name: "Approve" });
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    if (await approve.evaluate((el) => el === document.activeElement)) break;
  }
  await expect(approve).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Deny" })).toBeFocused();

  await page.keyboard.press("Enter");
  await expect.poll(() => decisions).toEqual([{ decision: "deny" }]);
});

test("every inspector view opens, and the tab strip switches between them", async ({ page }) => {
  await installConsole(page);
  await open(page);

  // Agent- and session-scoped views open from the session header.
  for (const name of ["Workspace", "Timeline", "Runs", "Audit"]) {
    await page.locator(".view-switch").getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  }
  // System-wide views open from the session column.
  for (const name of ["Agents", "Jobs"]) {
    await page.locator(".side-nav").getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  }

  // Once open, all six are one click (or one arrow key) apart.
  for (const name of VIEWS) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expect(page.getByRole("tabpanel")).not.toBeEmpty();
    await shot(page, `desktop-dark-inspector-${name.toLowerCase()}`);
  }
  await page.getByRole("tab", { name: "Workspace", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Timeline", exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: "Timeline", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  );

  await page.getByRole("button", { name: "Close inspector" }).click();
  await expect(page.locator("#panel")).toHaveCount(0);
});

test("Settings and Agent settings open as dialogs and close on Escape", async ({ page }) => {
  await installConsole(page);
  await open(page);

  await page.locator(".side-nav").getByRole("button", { name: "Settings" }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  await expect(settings).toContainText("One key per provider.");
  await expect(settings.getByRole("button", { name: "Replace OpenRouter key" })).toBeVisible();
  await shot(page, "desktop-dark-settings");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  await page.getByRole("button", { name: "Agent settings" }).click();
  const agent = page.getByRole("dialog", { name: "atlas settings" });
  await expect(agent).toBeVisible();
  await expect(agent.getByLabel("Description")).toBeVisible();
  await agent.getByRole("tab", { name: "Debug" }).click();
  await expect(agent.getByRole("switch", { name: "Context-window inspection" })).toBeVisible();
  await shot(page, "desktop-dark-agent-settings");
  await page.keyboard.press("Escape");
  await expect(agent).toHaveCount(0);
});

test("a DM session renders as a read-only conversation between two agents", async ({ page }) => {
  await installConsole(page);
  await open(page);

  await page.locator(".session-item", { hasText: "atlas and heph" }).click();
  await expect(page.locator(".dm-view-header")).toContainText("atlas and heph");
  await expect(page.locator(".dm-view-header")).toContainText("Read-only");
  await expect(page.locator(".dm-msg")).toHaveCount(3);
  await expect(page.locator("#prompt")).toHaveCount(0);
  await expect(page.locator(".dm-msg-right .dm-msg-name")).toHaveText("heph");
  await shot(page, "desktop-dark-dm");
});

test("a session that went badly shows the failure, the warning and the job report", async ({
  page,
}) => {
  await installConsole(page, { idle: true });
  await open(page);

  await page.locator(".session-item", { hasText: "release-notes-0.2.4" }).click();
  const transcript = page.locator("#messages");
  await expect(transcript.locator(".msg-warning")).toContainText("History was compacted");
  await expect(transcript.locator(".msg-error")).toContainText("429 rate limited");
  await expect(transcript.locator(".run-boundary--failed")).toContainText("run failed");
  await expect(transcript.locator(".job-card")).toContainText("nightly-ci");
  await expect(transcript.locator(".job-card")).toContainText("Completed");
  await expect(page.getByRole("button", { name: "Open job session" })).toBeVisible();
  await shot(page, "desktop-dark-failures");

  // The job report leads to the read-only session the job ran in.
  await page.getByRole("button", { name: "Open job session" }).click();
  await expect(page.locator(".internal-session-header")).toContainText("heph job session");
  await expect(page.locator(".internal-session-header")).toContainText("Read-only");
  await expect(page.locator("#prompt")).toHaveCount(0);
  await shot(page, "desktop-dark-job-session");
});

test("first-run setup keeps the connection state, theme and Settings within reach", async ({
  page,
}) => {
  await page.route("**/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/settings") {
      const { settingsFixture } = await import("./fixtures");
      return route.fulfill({
        json: settingsFixture("11111111-1111-4111-8111-111111111111", { withAgent: false }),
      });
    }
    if (path === "/auth/keys") return route.fulfill({ json: { keys: [] } });
    if (path === "/sessions") return route.fulfill({ json: { sessions: [] } });
    if (path === "/runs") return route.fulfill({ json: { runs: [] } });
    if (path.includes("/events")) {
      return route.fulfill({ status: 200, contentType: "text/event-stream", body: "" });
    }
    return route.continue();
  });
  await page.goto(".");

  await expect(page.getByRole("heading", { name: "Welcome to ALMS" })).toBeVisible();
  const bar = page.locator(".setup-bar");
  await expect(bar.getByRole("button", { name: /Switch to (light|dark) theme/ })).toBeVisible();
  await shot(page, "desktop-onboarding");
  await bar.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
});

test("the theme switch changes the theme and remembers it", async ({ page }) => {
  await installConsole(page);
  await open(page, "dark");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => localStorage.getItem("alms_theme"))).toBe("light");
  await shot(page, "desktop-light-transcript");

  await page.locator(".view-switch").getByRole("button", { name: "Runs", exact: true }).click();
  await shot(page, "desktop-light-inspector-runs");
});

test("the theme is set before any module script runs", async ({ page }) => {
  // state/theme.js sets data-theme from a deferred module, after first paint.
  // With every script blocked, only the inline script in index.html can have
  // set it, which is what spares a light-theme operator a dark first frame.
  await page.emulateMedia({ colorScheme: "light" });
  await page.route("**/assets/*.js", (route) => route.abort());
  await page.goto(".");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // A stored choice still wins over the system setting.
  await page.addInitScript(() => {
    localStorage.setItem("alms_theme", "dark");
  });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test.describe("narrow viewport", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  test("the session column is a drawer and the inspector covers the work area", async ({
    page,
  }) => {
    await installConsole(page);
    await open(page);

    const sidebar = page.locator("#sidebar");
    await expect(sidebar).toBeHidden();
    await expect(page.locator(".approval-card")).toBeVisible();
    await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    await shot(page, "narrow-dark-transcript");

    await page.getByRole("button", { name: "Open sessions" }).click();
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "Settings" })).toBeVisible();
    await shot(page, "narrow-dark-sessions");
    await sidebar.getByRole("button", { name: "Close sessions" }).click();
    await expect(sidebar).toBeHidden();

    // Agents and Jobs are reachable only from the drawer at this width.
    // Choosing one must close the drawer, which otherwise sits on top of
    // the view it just opened.
    for (const view of ["Agents", "Jobs"]) {
      await page.getByRole("button", { name: "Open sessions" }).click();
      await sidebar.getByRole("button", { name: view, exact: true }).click();
      await expect(sidebar).toBeHidden();
      await expect(page.locator(".sidebar-backdrop")).toHaveCount(0);
      await expect(page.getByRole("tab", { name: view, exact: true })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await page.getByRole("button", { name: "Close inspector" }).click();
      await expect(page.locator("#panel")).toHaveCount(0);
    }

    // The same by keyboard. The drawer button that had focus is hidden when
    // the drawer closes, and the inspector has no visible opener to return
    // to at this width; neither may drop focus on <body>.
    const menu = page.getByRole("button", { name: "Open sessions" });
    await menu.click();
    await sidebar.getByRole("button", { name: "Jobs", exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Jobs", exact: true })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator("#panel")).toHaveCount(0);
    await expect(menu).toBeFocused();

    // Escape closes the drawer too, and returns focus to the button that opened it.
    await page.getByRole("button", { name: "Open sessions" }).click();
    await sidebar.getByRole("button", { name: "Settings" }).focus();
    await page.keyboard.press("Escape");
    await expect(sidebar).toBeHidden();
    await expect(page.getByRole("button", { name: "Open sessions" })).toBeFocused();

    await page.locator(".view-switch").getByRole("button", { name: "Runs", exact: true }).click();
    await expect(page.getByRole("tabpanel")).toBeVisible();
    await shot(page, "narrow-dark-inspector");
    await page.getByRole("button", { name: "Close inspector" }).click();

    // Nothing may scroll sideways at this width.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("light theme at a narrow width", async ({ page }) => {
    await installConsole(page);
    await open(page, "light");
    await expect(page.locator(".approval-card")).toBeVisible();
    await shot(page, "narrow-light-transcript");
  });
});

test("a run in flight shows its running tool call and lets the operator queue or stop", async ({
  page,
}) => {
  await installConsole(page, { live: true });
  await open(page);

  const transcript = page.locator("#messages");
  await expect(transcript.locator(".tc-row.tc-running")).toContainText("shell");
  await expect(transcript.locator(".tc-row.tc-running")).toContainText("running");
  await expect(page.locator(".decision-strip")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop run" })).toBeVisible();

  // Typing during a run queues the message instead of interrupting.
  await page.locator("#prompt").fill("When that passes, open the PR.");
  await page.keyboard.press("Enter");
  await expect(page.locator("#message-queue")).toContainText("When that passes, open the PR.");
  await expect(page.getByRole("button", { name: "Remove queued message" })).toBeVisible();
  await shot(page, "desktop-dark-live-run");
});

test("with no run and no approval the composer is ready and the agent is idle", async ({
  page,
}) => {
  await installConsole(page, { idle: true });
  await open(page);

  await expect(page.locator(".decision-strip")).toHaveCount(0);
  await expect(page.locator(".session-head-status")).toHaveText("Idle");
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  await expect(page.locator("#prompt")).toHaveAttribute("placeholder", "Message atlas");
});
