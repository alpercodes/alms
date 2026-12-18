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
  await expect(settings).toContainText("API Keys");
  await shot(page, "desktop-dark-settings");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);

  await page.getByRole("button", { name: "Agent settings" }).click();
  const agent = page.getByRole("dialog", { name: "atlas settings" });
  await expect(agent).toBeVisible();
  await expect(agent).toContainText("Context-window inspection");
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
