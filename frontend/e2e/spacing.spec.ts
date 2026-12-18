/**
 * Vertical rhythm of the transcript.
 *
 * The transcript has one spacing scale: rows that belong together sit close,
 * separate blocks sit further apart, and a new turn from the operator sits
 * furthest. These specs measure the gaps a browser actually lays out, on long
 * content, so a later change to one margin cannot quietly flatten the scale.
 *
 * Set `ALMS_UI_SHOTS=<dir>` to also write screenshots for design review.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { CHAT, HEPH, HEPH_CHAT, installConsole } from "./console-fixtures";

const SHOTS = process.env.ALMS_UI_SHOTS;
const ATLAS_KEY = "alms_active_session_11111111-1111-4111-8111-111111111111";

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function openReport(page: Page, theme: "dark" | "light" = "dark") {
  await installConsole(page, { idle: true, longDm: true });
  await page.addInitScript(
    ([themeValue, atlasKey, chat, hephKey, report, heph]) => {
      localStorage.setItem("alms_theme", themeValue);
      localStorage.setItem(atlasKey, chat);
      localStorage.setItem(hephKey, report);
      localStorage.setItem("alms_active_agent", heph);
    },
    [theme, ATLAS_KEY, CHAT, `alms_active_session_${HEPH}`, HEPH_CHAT, HEPH],
  );
  await page.goto(".");
  await expect(page.locator(".session-head-agent")).toHaveText("heph");
  await expect(page.locator("#messages .markdown-body h1")).toHaveText("Landlock audit");
  await page.evaluate(() => document.fonts.ready);
}

/** Vertical distance from the bottom of `a` to the top of `b`. */
async function gap(a: Locator, b: Locator) {
  const [first, second] = await Promise.all([a.boundingBox(), b.boundingBox()]);
  if (!first || !second) throw new Error("gap: element is not laid out");
  return Math.round(second.y - (first.y + first.height));
}

async function scrollShots(page: Page, prefix: string) {
  if (!SHOTS) return;
  const log = page.locator("#messages");
  const height = await log.evaluate((el) => el.scrollHeight - el.clientHeight);
  let index = 1;
  for (let top = 0; top <= height; top += 520) {
    await log.evaluate((el, y) => {
      el.scrollTo(0, y);
    }, top);
    await shot(page, `${prefix}-${index}`);
    index += 1;
  }
}

test("a long report: turns are further apart than the rows inside them", async ({ page }) => {
  await openReport(page);
  await scrollShots(page, "desktop-dark-report");
  const log = page.locator("#messages");
  const rows = log.locator(":scope > *");

  // A run of tool calls reads as one block: no air between its rows.
  const tools = log.locator(".tc-row");
  await expect(tools).toHaveCount(10);
  const betweenTools = await gap(tools.nth(1), tools.nth(2));
  expect(betweenTools).toBeLessThanOrEqual(2);

  // The operator's second message starts a new turn. Find the row before it.
  const users = log.locator(":scope > .msg.user");
  await expect(users).toHaveCount(2);
  const secondUser = users.nth(1);
  const index = await secondUser.evaluate((el) =>
    Array.from(el.parentElement?.children ?? []).indexOf(el),
  );
  const turnGap = await gap(rows.nth(index - 1), secondUser);
  const replyGap = await gap(secondUser, rows.nth(index + 1));

  // The agent's opening line and the tool calls it announced.
  const opening = log.locator(":scope > .msg.agent").first();
  const firstTools = log.locator(":scope > .tc-group, :scope > .tc-row").first();
  const stepGap = await gap(opening, firstTools);

  expect(turnGap).toBeGreaterThanOrEqual(24);
  expect(turnGap).toBeGreaterThan(replyGap);
  expect(replyGap).toBeGreaterThan(stepGap);
  expect(stepGap).toBeGreaterThan(betweenTools);
});

test("rendered markdown: a heading sits nearer to what it heads than to what came before", async ({
  page,
}) => {
  await openReport(page);
  const body = page.locator("#messages .markdown-body", { hasText: "Landlock audit" });

  const h2 = body.locator("h2", { hasText: "Where they disagree" });
  const before = h2.locator("xpath=preceding-sibling::*[1]");
  const after = h2.locator("xpath=following-sibling::*[1]");
  const above = await gap(before, h2);
  const below = await gap(h2, after);
  expect(above).toBeGreaterThanOrEqual(below * 2);

  // Paragraphs are apart by less than a line, list items by less than that.
  const paragraphs = body.locator(":scope > p");
  const lineHeight = await paragraphs
    .first()
    .evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  const items = body.locator(":scope > ol > li");
  const itemGap = await gap(items.nth(0), items.nth(1));
  const codeBlock = body.locator(".code-block-wrapper, pre").first();
  const codeGap = await gap(codeBlock.locator("xpath=preceding-sibling::*[1]"), codeBlock);
  expect(itemGap).toBeGreaterThan(0);
  expect(itemGap).toBeLessThan(lineHeight);
  expect(codeGap).toBeGreaterThanOrEqual(itemGap);
  expect(codeGap).toBeLessThan(above);

  // The block rules must not outrank the heading and rule distances. A code
  // block, a table or a quote sets 16px after itself for prose only: a
  // heading that follows keeps its own distance, and so does a rule.
  const margin = (target: Locator) =>
    target.evaluate((el) => parseFloat(getComputedStyle(el).marginTop));
  const prev = (target: Locator) => target.locator("xpath=preceding-sibling::*[1]");
  const isCode = (target: Locator) =>
    target.evaluate((el) => el.matches("pre, .code-block-wrapper"));

  // "Code block, then the next section": the commonest shape in a report.
  const afterCode = body.locator("h2", { hasText: "Open questions" });
  expect(await isCode(prev(afterCode))).toBe(true);
  expect(await margin(afterCode)).toBe(32);
  expect(await gap(prev(afterCode), afterCode)).toBe(32);

  // A rule after a table.
  const rule = body.locator("hr");
  expect(await prev(rule).evaluate((el) => el.tagName)).toBe("TABLE");
  expect(await margin(rule)).toBe(24);

  // A code block straight after a sub-heading belongs to that heading, as a
  // paragraph or a table there would.
  const underHeading = body
    .locator("h3", { hasText: "Check a host" })
    .locator("xpath=following-sibling::*[1]");
  expect(await isCode(underHeading)).toBe(true);
  expect(await margin(underHeading)).toBe(8);
  const tableUnderHeading = body
    .locator("h3", { hasText: "Kernel support" })
    .locator("xpath=following-sibling::*[1]");
  expect(await margin(tableUnderHeading)).toBe(8);

  // Prose after a block, and a block after prose, are both set off.
  expect(await margin(codeBlock)).toBe(16);
  expect(await margin(codeBlock.locator("xpath=following-sibling::*[1]"))).toBe(16);

  // The table is a block of its own and is not wider than the message.
  const table = body.locator("table").first();
  const [tableBox, bodyBox] = await Promise.all([table.boundingBox(), body.boundingBox()]);
  expect(tableBox && bodyBox && tableBox.width <= bodyBox.width + 1).toBe(true);
});

test("a long DM: each message is apart from the next, and the work between them is closer", async ({
  page,
}) => {
  await installConsole(page, { idle: true, longDm: true });
  await page.addInitScript(
    ([key, chat]) => {
      localStorage.setItem("alms_theme", "dark");
      localStorage.setItem(key, chat);
    },
    [ATLAS_KEY, CHAT],
  );
  await page.goto(".");
  await page.locator(".session-item", { hasText: "atlas and heph" }).click();
  const thread = page.locator(".dm-thread");
  await expect(thread.locator(".dm-msg-bubble").first()).toBeVisible();
  const children = thread.locator(":scope > *");
  await shot(page, "desktop-dark-dm-long");
  await thread.evaluate((el) => {
    el.scrollTo(0, el.scrollHeight);
  });
  await shot(page, "desktop-dark-dm-long-end");
  const count = await children.count();
  expect(count).toBeGreaterThanOrEqual(7);
  for (let i = 1; i < count; i += 1) {
    expect(await gap(children.nth(i - 1), children.nth(i))).toBeGreaterThanOrEqual(8);
  }
});

test("light theme: the same report, on the same scale", async ({ page }) => {
  await openReport(page, "light");
  await scrollShots(page, "desktop-light-report");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // The scale is theme-independent: a theme must not bring its own margins.
  const log = page.locator("#messages");
  const rows = log.locator(":scope > *");
  const second = log.locator(":scope > .msg.user").nth(1);
  const index = await second.evaluate((el) =>
    Array.from(el.parentElement?.children ?? []).indexOf(el),
  );
  expect(await gap(rows.nth(index - 1), second)).toBe(32);
  const tools = log.locator(".tc-row");
  expect(await gap(tools.nth(1), tools.nth(2))).toBeLessThanOrEqual(2);
  expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test.describe("narrow viewport", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  for (const theme of ["dark", "light"] as const) {
    test(`a long report fits a phone width without sideways scroll (${theme})`, async ({
      page,
    }) => {
      await openReport(page, theme);
      await scrollShots(page, `narrow-${theme}-report`);
      const log = page.locator("#messages");

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

      // Density: the scale tightens with the width, and keeps its order.
      const users = log.locator(":scope > .msg.user");
      const rows = log.locator(":scope > *");
      const index = await users
        .nth(1)
        .evaluate((el) => Array.from(el.parentElement?.children ?? []).indexOf(el));
      const turnGap = await gap(rows.nth(index - 1), users.nth(1));
      const tools = log.locator(".tc-row");
      expect(turnGap).toBeGreaterThanOrEqual(20);
      expect(turnGap).toBeLessThanOrEqual(32);
      expect(await gap(tools.nth(1), tools.nth(2))).toBeLessThanOrEqual(2);

      // A table header is not broken inside a word to make a column fit.
      const header = log.locator("table th").first();
      await expect(header).toHaveText("Kernel");
      const oneLine = await header.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length === 1;
      });
      expect(oneLine).toBe(true);
    });
  }

  test("a long DM at a phone width", async ({ page }) => {
    await installConsole(page, { idle: true, longDm: true });
    await page.addInitScript(
      ([key, chat]) => {
        localStorage.setItem("alms_theme", "dark");
        localStorage.setItem(key, chat);
      },
      [ATLAS_KEY, CHAT],
    );
    await page.goto(".");
    await page.getByRole("button", { name: "Open sessions" }).click();
    await page.locator(".session-item", { hasText: "atlas and heph" }).click();
    await expect(page.locator(".dm-thread .dm-msg-bubble").first()).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, "narrow-dark-dm-long");
  });
});
