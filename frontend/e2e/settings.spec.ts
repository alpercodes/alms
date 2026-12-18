/**
 * The two settings dialogs: Settings (the server) and Agent settings.
 *
 * Both are one frame: a list of sections, the section showing, and a footer
 * that counts what is unsaved. These specs pin what the redesign must keep:
 * every setting is reachable from the section list, a save sends exactly the
 * fields that changed and nothing else, a rejected save keeps the form, and
 * the dialogs work from the keyboard and at a phone width.
 *
 * Everything is served by `page.route`. Set `ALMS_UI_SHOTS=<dir>` to also
 * write screenshots of each section for design review.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { ATLAS, CHAT, HEPH, installConsole, type ConsoleOptions } from "./console-fixtures";

const SHOTS = process.env.ALMS_UI_SHOTS;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

async function open(page: Page, options: ConsoleOptions = {}, theme: "dark" | "light" = "dark") {
  await installConsole(page, { idle: true, ...options });
  await page.addInitScript(
    ([themeValue, key, chat]) => {
      localStorage.setItem("alms_theme", themeValue);
      localStorage.setItem(key, chat);
    },
    [theme, `alms_active_session_${ATLAS}`, CHAT],
  );
  await page.goto(".");
  await expect(page.locator(".session-head-agent")).toHaveText("atlas");
}

async function openSettings(page: Page) {
  const narrow = (page.viewportSize()?.width ?? 1280) <= 900;
  if (narrow) await page.getByRole("button", { name: "Open sessions" }).click();
  await page.locator(".side-nav").getByRole("button", { name: "Settings" }).click();
  const dialog = page.getByRole("dialog", { name: "Settings" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function openAgentSettings(page: Page, name = "atlas") {
  await page.getByRole("button", { name: "Agent settings" }).click();
  const dialog = page.getByRole("dialog", { name: `${name} settings` });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** A section's tab, whether or not it is carrying the unsaved mark. */
const section = (dialog: Locator, name: string) =>
  dialog.getByRole("tab", { name: new RegExp(`^${name}(, unsaved changes)?$`) });
const status = (dialog: Locator) => dialog.getByRole("status");
const save = (dialog: Locator) => dialog.getByRole("button", { name: "Save changes" });

const SETTINGS_SECTIONS = [
  "API keys",
  "Models",
  "Summaries",
  "Reasoning",
  "Context",
  "Tools",
  "Sessions",
  "Diagnostics",
] as const;

/** Every control the old one-page dialog had, by the section it now lives in. */
const SETTINGS_CONTROLS: Record<(typeof SETTINGS_SECTIONS)[number], readonly string[]> = {
  "API keys": ["Add OpenAI key", "Add Anthropic key", "Replace OpenRouter key", "Add Gemini key"],
  Models: ["Provider", "Model"],
  Summaries: ["Provider", "Model"],
  Reasoning: [
    "Thinking budget",
    "Prompt cache",
    "Reasoning effort",
    "Context cache",
    "Cache lifetime",
  ],
  Context: ["When history is too long", "Input budget"],
  Tools: ["Shell", "Sandbox root", "Tool timeout", "Output limit"],
  Sessions: ["Message limit", "Context limit", "Idle timeout", "Auto-archive", "Archive TTL"],
  Diagnostics: ["Debug mode for atlas"],
};

test("Settings: every section opens from the list, and every setting is in one of them", async ({
  page,
}) => {
  await open(page);
  const dialog = await openSettings(page);

  const tabs = dialog.getByRole("tab");
  await expect(tabs).toHaveText([...SETTINGS_SECTIONS]);
  await expect(section(dialog, "API keys")).toHaveAttribute("aria-selected", "true");

  for (const name of SETTINGS_SECTIONS) {
    await section(dialog, name).click();
    await expect(section(dialog, name)).toHaveAttribute("aria-selected", "true");
    const panel = dialog.getByRole("tabpanel");
    await expect(panel).toHaveAccessibleName(name);
    for (const control of SETTINGS_CONTROLS[name]) {
      // A control is a labelled field, a labelled group of radios, or a button.
      const found = panel
        .getByLabel(control, { exact: true })
        .or(panel.getByRole("radiogroup", { name: control, exact: true }))
        .or(panel.getByRole("button", { name: control, exact: true }));
      await expect(found.first(), `${name}: ${control}`).toBeVisible();
    }
    await shot(page, `settings-desktop-dark-${name.toLowerCase().replace(/ /g, "-")}`);
  }

  // Values the dialog reports but cannot change are still there to read.
  const panel = dialog.getByRole("tabpanel");
  await expect(panel).toContainText("0.2.4");
  await expect(panel).toContainText("https://api.openai.com/v1");
  await expect(panel).toContainText("daily");
});

test("Settings: the section list is a tablist that the arrow keys walk", async ({ page }) => {
  await open(page);
  const dialog = await openSettings(page);

  await expect(dialog.getByRole("tablist")).toHaveAttribute("aria-orientation", "vertical");
  await section(dialog, "API keys").focus();
  await page.keyboard.press("ArrowDown");
  await expect(section(dialog, "Models")).toBeFocused();
  await expect(section(dialog, "Models")).toHaveAttribute("aria-selected", "true");
  await expect(dialog.getByRole("tabpanel")).toHaveAccessibleName("Models");
  await page.keyboard.press("End");
  await expect(section(dialog, "Diagnostics")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(section(dialog, "API keys")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(section(dialog, "Diagnostics")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(section(dialog, "API keys")).toBeFocused();

  // Tab leaves the list for the section: only the selected tab is a stop.
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Add OpenAI key" })).toBeFocused();
});

test("Settings: saving sends only what changed, in one request, and the dialog says so", async ({
  page,
}) => {
  const patches: unknown[] = [];
  await open(page, { onSettingsPatch: (body) => void patches.push(body) });
  const dialog = await openSettings(page);

  await expect(status(dialog)).toHaveText("No unsaved changes");
  await expect(save(dialog)).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeVisible();

  await section(dialog, "Models").click();
  const model = dialog.getByLabel("Model", { exact: true });
  await expect(model).toHaveValue("anthropic/claude-haiku-5.5");
  await model.fill("z-ai/glm-5.2");
  await expect(status(dialog)).toHaveText("1 unsaved change");
  // The section that holds the change is marked in the list.
  await expect(section(dialog, "Models")).toHaveAccessibleName("Models, unsaved changes");
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeVisible();
  // A stray click beside the dialog does not throw the edit away.
  await page.mouse.click(8, 8);
  await expect(dialog).toBeVisible();
  await expect(model).toHaveValue("z-ai/glm-5.2");

  await section(dialog, "Context").click();
  // The edit made in another section is kept while this one is showing.
  await dialog.getByRole("radio", { name: /^Compact/ }).check();
  await dialog.getByLabel("Compact at").fill("0.85");
  await dialog.getByLabel("Input budget").fill("200000");
  await section(dialog, "Reasoning").click();
  await dialog.getByRole("switch", { name: "Prompt cache" }).uncheck();
  await dialog.getByLabel("Reasoning effort").selectOption("high");
  await expect(status(dialog)).toHaveText("6 unsaved changes");
  await shot(page, "settings-desktop-dark-unsaved");

  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  // Save has nothing left to send and is disabled; focus moved on, not out.
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  expect(patches).toEqual([
    {
      model: "z-ai/glm-5.2",
      context: { strategy: "compact", max_input_tokens: 200000, compact_trigger_pct: 0.85 },
      llm: { anthropic: { prompt_cache_enabled: false }, openai: { reasoning_effort: "high" } },
    },
  ]);
  // Saved values are now the stored ones: nothing is unsaved, nothing is marked.
  await expect(save(dialog)).toBeDisabled();
  await expect(section(dialog, "Models")).toHaveAccessibleName("Models");
  await section(dialog, "Models").click();
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("z-ai/glm-5.2");
  await shot(page, "settings-desktop-dark-saved");

  // A second save with nothing changed is not possible, so nothing is sent.
  expect(patches).toHaveLength(1);
  // With nothing unsaved, a click beside the dialog closes it.
  await page.mouse.click(8, 8);
  await expect(dialog).toHaveCount(0);
});

test("Settings: a rejected save shows each reason and keeps what was typed", async ({ page }) => {
  let reject = true;
  const patches: unknown[] = [];
  await open(page, {
    onSettingsPatch: (body) => {
      patches.push(body);
      return reject
        ? [
            "context.compact_trigger_pct must be in [0.50, 0.95], got 0.99",
            "session.max_context_tokens (1000) must be >= context.max_input_tokens (100000)",
          ]
        : undefined;
    },
  });
  const dialog = await openSettings(page);

  await section(dialog, "Context").click();
  await dialog.getByRole("radio", { name: /^Compact/ }).check();
  const trigger = dialog.getByLabel("Compact at");
  await trigger.fill("0.99");
  // The limit is said beside the field before the server is asked.
  await expect(trigger).toHaveAttribute("aria-invalid", "true");
  await expect(trigger).toHaveAccessibleDescription(/Must be between 0\.50 and 0\.95/);
  await section(dialog, "Sessions").click();
  await dialog.getByLabel("Context limit").fill("1000");
  await expect(dialog.getByLabel("Context limit")).toHaveAccessibleDescription(
    /Must be at least the context input budget/,
  );

  // The server is the authority: the save is still sent, and its answer shown.
  await save(dialog).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("Not saved.");
  await expect(alert.getByRole("listitem")).toHaveCount(2);
  await expect(alert).toContainText("compact_trigger_pct must be in [0.50, 0.95]");
  await expect(status(dialog)).toHaveText("3 unsaved changes");
  await expect(dialog.getByLabel("Context limit")).toHaveValue("1000");
  await shot(page, "settings-desktop-dark-rejected");

  // Fix and save again: the error goes, and the dialog is clean.
  reject = false;
  await dialog.getByLabel("Context limit").fill("120000");
  await section(dialog, "Context").click();
  await dialog.getByLabel("Compact at").fill("0.9");
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(patches[1]).toEqual({
    context: { strategy: "compact", compact_trigger_pct: 0.9 },
    session: { max_context_tokens: 120000 },
  });
  // What the first, rejected request held: the same fields, as typed.
  expect(patches[0]).toEqual({
    context: { strategy: "compact", compact_trigger_pct: 0.99 },
    session: { max_context_tokens: 1000 },
  });
});

test("Settings: an API key is added, replaced and removed from its own row", async ({ page }) => {
  const set: unknown[] = [];
  const removed: string[] = [];
  await open(page, {
    onKeySet: (body) => void set.push(body),
    onKeyRemove: (provider) => void removed.push(provider),
  });
  const dialog = await openSettings(page);
  const row = (name: string) => dialog.getByRole("listitem").filter({ hasText: name });

  await expect(row("OpenRouter")).toContainText("Stored");
  await expect(row("OpenRouter")).toContainText("Default provider");
  await expect(row("Anthropic")).toContainText("No key");

  // Add: the field takes focus, Enter saves, focus returns to the row.
  await dialog.getByRole("button", { name: "Add Anthropic key" }).click();
  const input = dialog.getByLabel("Anthropic API key");
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("type", "password");
  await expect(dialog.getByRole("button", { name: "Save key" })).toBeDisabled();
  await input.fill("  sk-ant-test  ");
  await shot(page, "settings-desktop-dark-key-edit");
  await page.keyboard.press("Enter");
  await expect(row("Anthropic")).toContainText("Stored");
  expect(set).toEqual([{ provider: "anthropic", key: "sk-ant-test" }]);
  await expect(dialog.getByRole("button", { name: "Replace Anthropic key" })).toBeFocused();
  // A key is saved by its row. The form's own Save has nothing to send.
  await expect(save(dialog)).toBeDisabled();

  // Escape in the key field leaves the field, not the dialog.
  await dialog.getByRole("button", { name: "Add Gemini key" }).click();
  await dialog.getByLabel("Gemini API key").fill("half-typed");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Gemini API key")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Add Gemini key" })).toBeFocused();

  // Remove asks once, and Keep backs out.
  await dialog.getByRole("button", { name: "Remove Anthropic key" }).click();
  await expect(row("Anthropic")).toContainText("Remove the stored Anthropic key?");
  // Focus is on the safe answer, so a repeated Enter does not remove the key.
  await expect(dialog.getByRole("button", { name: "Keep" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(row("Anthropic")).toContainText("Stored");
  expect(removed).toEqual([]);
  await expect(dialog.getByRole("button", { name: "Replace Anthropic key" })).toBeFocused();
  await dialog.getByRole("button", { name: "Remove Anthropic key" }).click();
  await dialog.getByRole("button", { name: "Remove key" }).click();
  await expect(row("Anthropic")).toContainText("No key");
  expect(removed).toEqual(["anthropic"]);

  // The default provider with no key is called out where it is chosen.
  await dialog.getByRole("button", { name: "Remove OpenRouter key" }).click();
  await dialog.getByRole("button", { name: "Remove key" }).click();
  await section(dialog, "Models").click();
  const provider = dialog.getByLabel("Provider", { exact: true });
  await expect(provider).toHaveAccessibleDescription(/No OpenRouter key is stored/);
  await dialog.getByRole("button", { name: "Add a key" }).click();
  await expect(section(dialog, "API keys")).toHaveAttribute("aria-selected", "true");
});

test("Settings: Debug mode is saved to the selected agent, not to the server", async ({ page }) => {
  const patches: unknown[] = [];
  const updates: unknown[] = [];
  await open(page, {
    onSettingsPatch: (body) => void patches.push(body),
    onAgentUpdate: (id, body) => void updates.push({ id, body }),
  });
  const dialog = await openSettings(page);

  await section(dialog, "Diagnostics").click();
  const debug = dialog.getByRole("switch", { name: "Debug mode for atlas" });
  await expect(debug).not.toBeChecked();
  await debug.check();
  await expect(status(dialog)).toHaveText("1 unsaved change");
  await expect(section(dialog, "Diagnostics")).toHaveAccessibleName("Diagnostics, unsaved changes");
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  expect(patches).toEqual([]);
  expect(updates).toEqual([{ id: ATLAS, body: { debug_mode: true } }]);

  // Agent settings reads the same stored value.
  await page.keyboard.press("Escape");
  const agent = await openAgentSettings(page);
  await section(agent, "Debug").click();
  await expect(agent.getByRole("switch", { name: "Context-window inspection" })).toBeChecked();
});

test("Settings: Debug mode that was stored is Saved, even if the agent list cannot be re-read", async ({
  page,
}) => {
  // The PUT is what stores it. The list refresh after it only serves other
  // views, and its failure must not be reported as a failed save.
  const readFault = { refused: false };
  const updates: unknown[] = [];
  await open(page, { readFault, onAgentUpdate: (id, body) => void updates.push({ id, body }) });
  const dialog = await openSettings(page);

  await section(dialog, "Diagnostics").click();
  const debug = dialog.getByRole("switch", { name: "Debug mode for atlas" });
  await debug.check();
  readFault.refused = true;
  await save(dialog).click();

  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  expect(updates).toEqual([{ id: ATLAS, body: { debug_mode: true } }]);
  // The stored value is what the form now compares with: nothing is left
  // unsaved, and the switch shows it.
  await expect(debug).toBeChecked();
  await expect(save(dialog)).toBeDisabled();
  await expect(section(dialog, "Diagnostics")).toHaveAccessibleName("Diagnostics");

  // Agent settings reads the same value, from the list patched in place.
  readFault.refused = false;
  await page.keyboard.press("Escape");
  const agent = await openAgentSettings(page);
  await section(agent, "Debug").click();
  await expect(agent.getByRole("switch", { name: "Context-window inspection" })).toBeChecked();
});

test("Settings: what is typed while a save is in flight is kept, and counts as unsaved", async ({
  page,
}) => {
  const patches: unknown[] = [];
  await open(page, { onSettingsPatch: (body) => void patches.push(body) });
  // Hold the PATCH until the test lets it through.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let hold = true;
  await page.route("**/settings", async (route) => {
    if (route.request().method() === "PATCH" && hold) await held;
    await route.fallback();
  });
  const dialog = await openSettings(page);

  await section(dialog, "Summaries").click();
  await dialog.getByLabel("Provider", { exact: true }).selectOption("openrouter");
  const model = dialog.getByLabel("Model", { exact: true });
  await model.fill("z-ai/glm-5.2  ");
  await section(dialog, "Tools").click();
  const root = dialog.getByLabel("Sandbox root");
  await root.fill("./work");
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saving\u2026");

  // While the request is out: a field that was not sent is edited, and one
  // that was sent is edited further.
  await dialog.getByLabel("Tool timeout").fill("45");
  await root.fill("./work/second");
  hold = false;
  release();

  await expect(status(dialog)).toHaveText("2 unsaved changes");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  // Focus is not pulled away from the field being typed in: the move to
  // Close is only for a save that left Save disabled.
  await expect(root).toBeFocused();
  expect(patches).toEqual([
    {
      context: { summary_model: "z-ai/glm-5.2  ", summary_provider: "openrouter" },
      tools: { sandbox_root: "./work" },
    },
  ]);
  // Both edits made in flight survived.
  await expect(dialog.getByLabel("Tool timeout")).toHaveValue("45");
  await expect(root).toHaveValue("./work/second");
  // The field that was sent and left alone took the stored, trimmed form.
  await section(dialog, "Summaries").click();
  await expect(model).toHaveValue("z-ai/glm-5.2");
  await expect(section(dialog, "Summaries")).toHaveAccessibleName("Summaries");
  await expect(section(dialog, "Tools")).toHaveAccessibleName("Tools, unsaved changes");
  // Save still has something to send.
  await expect(save(dialog)).toBeEnabled();

  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  expect(patches[1]).toEqual({ tools: { sandbox_root: "./work/second", timeout_secs: 45 } });
});

test("Settings: closed and reopened while a save is in flight, it shows the saved values and nothing unsaved", async ({
  page,
}) => {
  // Reopening fills the form from the values stored before the save. When
  // the save lands, those must not be kept as if they had been typed: the
  // dialog would offer to change every saved field back.
  const patches: unknown[] = [];
  const updates: unknown[] = [];
  await open(page, {
    onSettingsPatch: (body) => void patches.push(body),
    onAgentUpdate: (_id, body) => void updates.push(body),
  });
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/settings", async (route) => {
    if (route.request().method() === "PATCH") await held;
    await route.fallback();
  });
  let dialog = await openSettings(page);

  await section(dialog, "Summaries").click();
  await dialog.getByLabel("Provider", { exact: true }).selectOption("openrouter");
  await dialog.getByLabel("Model", { exact: true }).fill("z-ai/glm-5.2  ");
  await section(dialog, "Tools").click();
  await dialog.getByLabel("Sandbox root").fill("./work");
  await section(dialog, "Diagnostics").click();
  await dialog.getByRole("switch", { name: "Debug mode for atlas" }).check();
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saving\u2026");

  // Close with the request still out, and open again.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  dialog = await openSettings(page);
  await expect(status(dialog)).toHaveText("No unsaved changes");
  await section(dialog, "Tools").click();
  await expect(dialog.getByLabel("Sandbox root")).toHaveValue(".");

  release();

  // The saved values arrive in the open dialog, as stored.
  await expect(dialog.getByLabel("Sandbox root")).toHaveValue("./work");
  await section(dialog, "Summaries").click();
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("z-ai/glm-5.2");
  await expect(dialog.getByLabel("Provider", { exact: true })).toHaveValue("openrouter");
  await section(dialog, "Diagnostics").click();
  await expect(dialog.getByRole("switch", { name: "Debug mode for atlas" })).toBeChecked();
  expect(updates).toEqual([{ debug_mode: true }]);

  // Nothing is unsaved, nothing is marked, and this opening claims no save.
  await expect(status(dialog)).toHaveText("No unsaved changes");
  await expect(save(dialog)).toBeDisabled();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  for (const name of SETTINGS_SECTIONS) {
    await expect(section(dialog, name)).toHaveAccessibleName(name);
  }
  expect(patches).toHaveLength(1);
});

test("Settings: a stored value the dialog has no option for is shown as itself", async ({
  page,
}) => {
  // Four strategies and other shell policies exist; the dialog offers two of
  // each. A value set in alms.toml must not be drawn as one of those two.
  await open(page);
  const { settingsFixture } = await import("./fixtures");
  const stored = settingsFixture(ATLAS);
  await page.route("**/settings", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: stored }) : route.fallback(),
  );
  await page.reload();
  await expect(page.locator(".session-head-agent")).toHaveText("atlas");
  const dialog = await openSettings(page);

  await section(dialog, "Context").click();
  const strategy = dialog.getByRole("radiogroup", { name: "When history is too long" });
  await expect(strategy.getByRole("radio")).toHaveCount(3);
  await expect(strategy.getByRole("radio", { name: /^sliding_summary/ })).toBeChecked();
  await section(dialog, "Tools").click();
  await expect(
    dialog.getByRole("radiogroup", { name: "Shell" }).getByRole("radio", { name: /^guarded/ }),
  ).toBeChecked();
  await expect(status(dialog)).toHaveText("No unsaved changes");
});

test("Settings: a value the gateway stores in another form is shown as stored, and is not left unsaved", async ({
  page,
}) => {
  // The gateway trims the summary pair and a blank sandbox root. The form
  // must take the stored form after a save: left as typed it would differ
  // from the stored value for ever, stay marked, and resend on every Save.
  const patches: unknown[] = [];
  await open(page, { onSettingsPatch: (body) => void patches.push(body) });
  const dialog = await openSettings(page);

  await section(dialog, "Summaries").click();
  await dialog.getByLabel("Provider", { exact: true }).selectOption("openrouter");
  const model = dialog.getByLabel("Model", { exact: true });
  await model.fill("z-ai/glm-5.2  ");
  await section(dialog, "Tools").click();
  await dialog.getByLabel("Sandbox root").fill("   ");
  await expect(status(dialog)).toHaveText("3 unsaved changes");

  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  // Sent as typed: trimming these is the gateway's job, and the payload is unchanged.
  expect(patches).toEqual([
    {
      context: { summary_model: "z-ai/glm-5.2  ", summary_provider: "openrouter" },
      tools: { sandbox_root: "   " },
    },
  ]);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(save(dialog)).toBeDisabled();
  for (const name of ["Summaries", "Tools"]) {
    await expect(section(dialog, name)).toHaveAccessibleName(name);
  }
  // Shown as stored.
  await section(dialog, "Summaries").click();
  await expect(model).toHaveValue("z-ai/glm-5.2");
  // Nothing is left to lose, so a click beside the dialog closes it again.
  await page.mouse.click(8, 8);
  await expect(dialog).toHaveCount(0);
  expect(patches).toHaveLength(1);
});

test("Settings: saved but not readable back is said, and is not called unsaved or failed", async ({
  page,
}) => {
  const readFault = { refused: false };
  const patches: unknown[] = [];
  await open(page, { readFault, onSettingsPatch: (body) => void patches.push(body) });
  const dialog = await openSettings(page);

  await section(dialog, "Tools").click();
  await dialog.getByLabel("Sandbox root").fill("./work");
  readFault.refused = true;
  await save(dialog).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("Saved, but not read back.");
  await expect(alert).not.toContainText("Not saved.");
  await expect(dialog.getByLabel("Sandbox root")).toHaveValue("./work");
  expect(patches).toEqual([{ tools: { sandbox_root: "./work" } }]);

  // Once the gateway can be read, saving again reads it and the dialog is clean.
  readFault.refused = false;
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(save(dialog)).toBeDisabled();
});

test("Settings: when only Debug mode is refused, the heading says the server settings were saved", async ({
  page,
}) => {
  const patches: unknown[] = [];
  await open(page, { onSettingsPatch: (body) => void patches.push(body) });
  await page.route(`**/agents/${ATLAS}`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 500,
          json: { error: { code: "INTERNAL", message: "registry is locked" } },
        })
      : route.fallback(),
  );
  const dialog = await openSettings(page);

  await section(dialog, "Tools").click();
  await dialog.getByLabel("Sandbox root").fill("./work");
  await section(dialog, "Diagnostics").click();
  await dialog.getByRole("switch", { name: "Debug mode for atlas" }).check();
  await expect(status(dialog)).toHaveText("2 unsaved changes");

  await save(dialog).click();
  const alert = dialog.getByRole("alert");
  await expect(alert).toContainText("Server settings saved. Debug mode not saved.");
  await expect(alert).toContainText("registry is locked");
  expect(patches).toEqual([{ tools: { sandbox_root: "./work" } }]);
  // Only the half that was refused is still waiting.
  await expect(status(dialog)).toHaveText("1 unsaved change");
  await expect(section(dialog, "Tools")).toHaveAccessibleName("Tools");
  await expect(section(dialog, "Diagnostics")).toHaveAccessibleName("Diagnostics, unsaved changes");
});

const AGENT_SECTIONS = ["General", "Reasoning", "Summaries", "Telegram", "Debug"] as const;

test("Agent settings: every section opens, and a save sends only the overrides that changed", async ({
  page,
}) => {
  const updates: { id: string; body: unknown }[] = [];
  await open(page, { onAgentUpdate: (id, body) => void updates.push({ id, body }) });
  const dialog = await openAgentSettings(page);

  await expect(dialog.getByRole("tab")).toHaveText([...AGENT_SECTIONS]);
  await expect(status(dialog)).toHaveText("No unsaved changes");
  await expect(save(dialog)).toBeDisabled();

  // General: everything starts on the server default and says which.
  const panel = dialog.getByRole("tabpanel");
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("");
  await expect(panel).toContainText("Claude Haiku 5.5");
  await expect(dialog.getByRole("radio", { name: "Server default (guarded)" })).toBeChecked();
  await shot(page, "agent-desktop-dark-general");

  await dialog.getByLabel("Description").fill("Coordinator");
  await dialog.getByLabel("Model", { exact: true }).fill("claude-sonnet-4-6");
  await dialog.getByLabel("Provider", { exact: true }).selectOption("anthropic");
  await dialog.getByRole("radio", { name: /^Full control/ }).check();

  await section(dialog, "Reasoning").click();
  const thinking = dialog.getByRole("radiogroup", { name: "Anthropic thinking budget" });
  await expect(thinking.getByRole("radio", { name: "Server default (off)" })).toBeChecked();
  await thinking.getByRole("radio", { name: "Custom" }).check();
  // Custom with no number yet is said, and sends nothing.
  await expect(thinking).toHaveAccessibleDescription(/Enter a token count/);
  await dialog.getByLabel("Anthropic thinking budget, tokens").fill("8192");
  await dialog.getByLabel("OpenAI reasoning effort").selectOption("low");
  await dialog
    .getByRole("radiogroup", { name: "Gemini thinking budget" })
    .getByRole("radio", { name: "Off" })
    .check();
  await shot(page, "agent-desktop-dark-reasoning");

  await section(dialog, "Summaries").click();
  await dialog.getByLabel("Provider", { exact: true }).selectOption("openrouter");
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveAccessibleDescription(
    /Name a model for the summary provider/,
  );
  await dialog.getByLabel("Model", { exact: true }).fill("z-ai/glm-5.2");
  await shot(page, "agent-desktop-dark-summaries");

  await section(dialog, "Telegram").click();
  await expect(dialog.getByRole("tabpanel")).toContainText("Stored tokenNone.");
  await dialog.getByRole("radio", { name: "Set a token" }).check();
  await dialog.getByLabel("Telegram bot token").fill("123:abc");
  await shot(page, "agent-desktop-dark-telegram");

  await section(dialog, "Debug").click();
  await dialog.getByRole("switch", { name: "Context-window inspection" }).check();
  await shot(page, "agent-desktop-dark-debug");

  await expect(status(dialog)).toHaveText("11 unsaved changes");
  for (const name of AGENT_SECTIONS) {
    await expect(section(dialog, name)).toHaveAccessibleName(`${name}, unsaved changes`);
  }

  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. The Telegram change needs a server restart.");
  expect(updates).toEqual([
    {
      id: ATLAS,
      body: {
        description: "Coordinator",
        model: "claude-sonnet-4-6",
        posture: "full_control",
        provider: "anthropic",
        telegram_token: "123:abc",
        thinking_budget_tokens: 8192,
        reasoning_effort: "low",
        gemini_thinking_budget: 0,
        summary_provider: "openrouter",
        summary_model: "z-ai/glm-5.2",
        debug_mode: true,
      },
    },
  ]);
  await expect(save(dialog)).toBeDisabled();

  // The form now shows the stored record: a token is held, and going back to
  // the server defaults sends the clear flags, not empty values.
  await section(dialog, "Telegram").click();
  await expect(dialog.getByRole("tabpanel")).toContainText("A token is stored.");
  await dialog.getByRole("radio", { name: "Remove it" }).check();
  await section(dialog, "Reasoning").click();
  await dialog
    .getByRole("radiogroup", { name: "Anthropic thinking budget" })
    .getByRole("radio", { name: /^Server default/ })
    .check();
  await dialog.getByLabel("OpenAI reasoning effort").selectOption("");
  await section(dialog, "Summaries").click();
  await dialog.getByLabel("Provider", { exact: true }).selectOption("");
  await dialog.getByLabel("Model", { exact: true }).fill("");
  await section(dialog, "General").click();
  await dialog.getByRole("button", { name: "Use the server default" }).click();
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("");
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. The Telegram change needs a server restart.");
  expect(updates[1]?.body).toEqual({
    model: "",
    telegram_token: "",
    clear_thinking_budget_tokens: true,
    clear_reasoning_effort: true,
    clear_summary_provider: true,
    clear_summary_model: true,
  });
});

test("Agent settings: opened from the Agents view it edits that agent, and a failed save keeps the form", async ({
  page,
}) => {
  await open(page);
  await page.route(`**/agents/${HEPH}`, (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({
          status: 400,
          json: { error: { code: "UNKNOWN_PROVIDER", message: "unknown provider 'mystery'" } },
        })
      : route.fallback(),
  );

  await page.locator(".side-nav").getByRole("button", { name: "Agents", exact: true }).click();
  await page
    .locator(".agent-card", { hasText: "heph" })
    .getByRole("button", { name: "Edit" })
    .click();
  const dialog = page.getByRole("dialog", { name: "heph settings" });
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("Description").fill("Builds features");
  await save(dialog).click();
  await expect(dialog.getByRole("alert")).toContainText("unknown provider 'mystery'");
  await expect(status(dialog)).toHaveText("1 unsaved change");
  await expect(dialog.getByLabel("Description")).toHaveValue("Builds features");

  // Cancel throws the edit away and gives focus back to the card's button.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".agent-card", { hasText: "heph" }).getByRole("button", { name: "Edit" }),
  ).toBeFocused();
});

test("Agent settings: if the agent list cannot be re-read after a save, the form shows what the save returned", async ({
  page,
}) => {
  const readFault = { refused: false };
  const updates: unknown[] = [];
  await open(page, { readFault, onAgentUpdate: (_id, body) => void updates.push(body) });
  const dialog = await openAgentSettings(page);

  await dialog.getByLabel("Description").fill("Coordinator");
  await dialog.getByLabel("Model", { exact: true }).fill("claude-sonnet-4-6");
  readFault.refused = true;
  await save(dialog).click();

  // Saved is true, and so is the caveat. The values are the stored ones,
  // not the list's old ones.
  await expect(status(dialog)).toHaveText(
    "Saved. Applies from the next run. The agent list could not be refreshed, so other views may show the old values until it is.",
  );
  await expect(dialog.getByLabel("Description")).toHaveValue("Coordinator");
  await expect(dialog.getByLabel("Model", { exact: true })).toHaveValue("claude-sonnet-4-6");
  await expect(save(dialog)).toBeDisabled();
  expect(updates).toEqual([{ description: "Coordinator", model: "claude-sonnet-4-6" }]);

  // A later edit is diffed against the returned record: only it is sent.
  readFault.refused = false;
  await dialog.getByLabel("Description").fill("Plans the work");
  await expect(status(dialog)).toHaveText("1 unsaved change");
  await save(dialog).click();
  await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
  expect(updates[1]).toEqual({ description: "Plans the work" });
});

test("light theme: both dialogs fit the window and mark an unsaved field", async ({ page }) => {
  await open(page, {}, "light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const fits = async (target: Locator) => {
    await expect(target).toBeInViewport({ ratio: 1 });
    expect(
      await target.getByRole("tabpanel").evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(0);
  };
  /** Colour of the unsaved bar on the row holding `control`, as the browser resolved it. */
  const rowMark = (control: Locator) =>
    control.evaluate((el) => {
      const row = el.closest(".sf");
      return row ? getComputedStyle(row).borderLeftColor : "";
    });
  const dialog = await openSettings(page);
  await fits(dialog);
  await shot(page, "settings-desktop-light-api-keys");
  await section(dialog, "Models").click();
  const model = dialog.getByLabel("Model", { exact: true });
  const clean = await rowMark(model);
  await model.fill("z-ai/glm-5.2");
  // The unsaved mark is this theme's amber (--hold), not the dark theme's.
  await expect(model).toHaveAccessibleDescription(/Not saved yet\./);
  const marked = await rowMark(model);
  expect(marked).not.toBe(clean);
  expect(marked).toBe("rgb(138, 86, 0)");
  await fits(dialog);
  await shot(page, "settings-desktop-light-models");
  for (const name of ["Context", "Tools"]) {
    await section(dialog, name).click();
    await fits(dialog);
    await shot(page, `settings-desktop-light-${name.toLowerCase()}`);
  }
  await page.keyboard.press("Escape");
  const agent = await openAgentSettings(page);
  await fits(agent);
  await shot(page, "agent-desktop-light-general");
  await section(agent, "Reasoning").click();
  await fits(agent);
  await shot(page, "agent-desktop-light-reasoning");
});

test.describe("narrow viewport", () => {
  test.use({ viewport: { width: 390, height: 780 } });

  for (const theme of ["dark", "light"] as const) {
    test(`both dialogs fill the screen and keep Save in reach (${theme})`, async ({ page }) => {
      const patches: unknown[] = [];
      await open(page, { onSettingsPatch: (body) => void patches.push(body) }, theme);
      const dialog = await openSettings(page);

      // The list lies across the top here, and says so.
      await expect(dialog.getByRole("tablist")).toHaveAttribute("aria-orientation", "horizontal");
      // Every section is in view in the list: none is scrolled out of sight.
      for (const name of SETTINGS_SECTIONS) {
        await expect(section(dialog, name)).toBeInViewport({ ratio: 1 });
      }
      await expect(save(dialog)).toBeInViewport({ ratio: 1 });
      await shot(page, `settings-narrow-${theme}-api-keys`);

      for (const name of SETTINGS_SECTIONS) {
        await section(dialog, name).click();
        // Nothing may scroll sideways, in the page or in the section.
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        ).toBeLessThanOrEqual(0);
        expect(
          await dialog.getByRole("tabpanel").evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(0);
        if (name !== "API keys") {
          await shot(page, `settings-narrow-${theme}-${name.toLowerCase()}`);
        }
      }

      // A long section scrolls under a footer that stays put.
      await section(dialog, "Reasoning").click();
      await dialog.getByLabel("Cache lifetime").fill("600");
      await expect(save(dialog)).toBeInViewport({ ratio: 1 });
      await save(dialog).click();
      await expect(status(dialog)).toHaveText("Saved. Applies from the next run.");
      expect(patches).toEqual([{ llm: { gemini: { cache_ttl_seconds: 600 } } }]);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      // Settings opened from the drawer, and gives focus back to it.
      const drawer = page.locator("#sidebar");
      await expect(drawer.getByRole("button", { name: "Settings" })).toBeFocused();
      await drawer.getByRole("button", { name: "Close sessions" }).click();

      const agent = await openAgentSettings(page);
      await expect(save(agent)).toBeInViewport({ ratio: 1 });
      await shot(page, `agent-narrow-${theme}-general`);
      await section(agent, "Reasoning").click();
      expect(
        await agent.getByRole("tabpanel").evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(0);
      await shot(page, `agent-narrow-${theme}-reasoning`);
    });
  }
});
