import { describe, expect, it } from "vitest";

import {
  agentFormFrom,
  agentFormWarnings,
  buildAgentPatch,
} from "../crates/alms-gateway/static/ui/utils/agent-patch.js";
import {
  SETTINGS_FIELDS,
  buildSettingsPatch,
  saveProblem,
  settingsFormFrom,
  settingsFormWarnings,
} from "../crates/alms-gateway/static/ui/utils/settings-patch.js";
import { settingsFixture } from "./e2e/fixtures";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const defaults = () => settingsFixture(AGENT_ID);

/**
 * The Settings dialog marks a field as unsaved, counts it in the footer and
 * sends it in `PATCH /settings` from one diff. These cases pin that diff
 * field by field: the payload is the contract with the gateway, and the
 * redesign must not have changed a byte of it.
 */
describe("buildSettingsPatch", () => {
  it("sends nothing for a form nobody touched", () => {
    const stored = defaults();
    expect(buildSettingsPatch(settingsFormFrom(stored), stored)).toEqual({
      body: {},
      changed: [],
      sections: [],
    });
  });

  it("covers every field the old one-page dialog sent", () => {
    // One entry per key of the PATCH surface. A field dropped from the table
    // would silently stop being editable.
    expect(SETTINGS_FIELDS.map((f) => f.path.join(".")).sort()).toEqual(
      [
        "model",
        "provider",
        "context.strategy",
        "context.max_input_tokens",
        "context.compact_trigger_pct",
        "context.compact_retain_pct",
        "context.summary_model",
        "context.summary_provider",
        "session.max_messages",
        "session.max_context_tokens",
        "session.idle_timeout_secs",
        "session.auto_archive",
        "session.archive_ttl_secs",
        "tools.shell_policy",
        "tools.sandbox_root",
        "tools.timeout_secs",
        "tools.max_output_bytes",
        "llm.anthropic.thinking_budget_tokens",
        "llm.anthropic.prompt_cache_enabled",
        "llm.openai.reasoning_effort",
        "llm.gemini.thinking_budget",
        "llm.gemini.cache_enabled",
        "llm.gemini.cache_ttl_seconds",
      ].sort(),
    );
  });

  it("nests each changed field where the gateway reads it, and names its section", () => {
    const stored = defaults();
    const form = {
      ...settingsFormFrom(stored),
      model: " claude-sonnet-4-6 ",
      strategy: "compact",
      compactTrigger: "0.85",
      maxMessages: "500",
      autoArchive: true,
      shellPolicy: "unrestricted",
      geminiCacheTtl: "600",
    };
    expect(buildSettingsPatch(form, stored)).toEqual({
      body: {
        // Trimmed, as the server trims it.
        model: "claude-sonnet-4-6",
        context: { strategy: "compact", compact_trigger_pct: 0.85 },
        session: { max_messages: 500, auto_archive: true },
        tools: { shell_policy: "unrestricted" },
        llm: { gemini: { cache_ttl_seconds: 600 } },
      },
      changed: [
        "model",
        "geminiCacheTtl",
        "strategy",
        "compactTrigger",
        "shellPolicy",
        "maxMessages",
        "autoArchive",
      ],
      sections: ["models", "reasoning", "context", "tools", "sessions"],
    });
  });

  it("never sends an empty default model or provider", () => {
    // "No server default" is not a runnable state and the gateway answers 422.
    const stored = defaults();
    const form = { ...settingsFormFrom(stored), model: "   ", provider: "" };
    expect(buildSettingsPatch(form, stored).body).toEqual({});
  });

  it("treats a cleared number as 'leave it', and 0 as a value", () => {
    const stored = defaults();
    stored.llm.anthropic.thinking_budget_tokens = 4096;
    const cleared = { ...settingsFormFrom(stored), anthropicThinking: "", maxInputTokens: "" };
    expect(buildSettingsPatch(cleared, stored).body).toEqual({});

    const zero = { ...settingsFormFrom(stored), anthropicThinking: "0", geminiCacheTtl: "0" };
    expect(buildSettingsPatch(zero, stored).body).toEqual({
      // 0 turns thinking off; a 0 lifetime is passed on for the gateway to refuse.
      llm: { anthropic: { thinking_budget_tokens: 0 }, gemini: { cache_ttl_seconds: 0 } },
    });
  });

  it("clears a stored reasoning effort and a stored summary pair with empty strings", () => {
    const stored = defaults();
    Object.assign(stored.llm.openai, { reasoning_effort: "high" });
    Object.assign(stored.context, { summary_model: "gpt-5-mini", summary_provider: "openai" });
    const form = {
      ...settingsFormFrom(stored),
      openaiEffort: "",
      summaryModel: "",
      summaryProvider: "",
    };
    expect(buildSettingsPatch(form, stored).body).toEqual({
      context: { summary_model: "", summary_provider: "" },
      llm: { openai: { reasoning_effort: "" } },
    });
  });

  it("does not write a switch the operator put back where it was", () => {
    const stored = defaults();
    const form = settingsFormFrom(stored);
    expect(form.anthropicCache).toBe(true);
    const off = { ...form, anthropicCache: false };
    expect(buildSettingsPatch(off, stored).body).toEqual({
      llm: { anthropic: { prompt_cache_enabled: false } },
    });
    expect(buildSettingsPatch({ ...off, anthropicCache: true }, stored).body).toEqual({});
  });

  it("sends nothing for a form opened on values the gateway stores as empty", () => {
    // An unset sandbox root and an unset summary pair come back as "" and
    // null. Opening the dialog on them and saving must not write anything.
    const stored = defaults();
    stored.tools.sandbox_root = "";
    const form = settingsFormFrom(stored);
    expect(form.sandboxRoot).toBe("");
    expect(buildSettingsPatch(form, stored).changed).toEqual([]);
  });

  it("shows a stored value it has no option for as itself, and does not send it", () => {
    // The fixture's strategy and shell policy are not ones the dialog offers.
    const stored = defaults();
    const form = settingsFormFrom(stored);
    expect(form.strategy).toBe("sliding_summary");
    expect(form.shellPolicy).toBe("guarded");
    expect(buildSettingsPatch(form, stored).changed).toEqual([]);
  });
});

describe("settingsFormWarnings", () => {
  it("is silent for the stored values", () => {
    expect(settingsFormWarnings(settingsFormFrom(defaults()))).toEqual({});
  });

  it("repeats the gateway's limits beside the field", () => {
    const form = {
      ...settingsFormFrom(defaults()),
      strategy: "compact",
      compactTrigger: "0.99",
      compactRetain: "0.1",
      maxContextTokens: "1000",
      geminiCacheTtl: "0",
      summaryProvider: "openai",
    };
    expect(Object.keys(settingsFormWarnings(form)).sort()).toEqual([
      "compactRetain",
      "compactTrigger",
      "geminiCacheTtl",
      "maxContextTokens",
      "summaryModel",
    ]);
  });

  it("holds the retain share at least 0.10 below the trigger", () => {
    const base = { ...settingsFormFrom(defaults()), strategy: "compact", compactTrigger: "0.6" };
    expect(settingsFormWarnings({ ...base, compactRetain: "0.55" }).compactRetain).toMatch(
      /0\.10 below the trigger/,
    );
    expect(settingsFormWarnings({ ...base, compactRetain: "0.5" })).toEqual({});
  });

  it("does not judge the compaction shares while the strategy ignores them", () => {
    const form = { ...settingsFormFrom(defaults()), strategy: "truncate", compactTrigger: "0.99" };
    expect(settingsFormWarnings(form)).toEqual({});
  });
});

/**
 * Server settings and Debug mode are stored by two requests. The heading of
 * the footer's message has to be true for each half.
 */
describe("saveProblem", () => {
  const ok = { ok: true, reasons: [] };
  const refused = (reason: string) => ({ ok: false, reasons: [reason] });

  it("is silent when everything sent was stored and read back", () => {
    expect(saveProblem(ok, null, true)).toBeNull();
    expect(saveProblem(null, ok, true)).toBeNull();
    expect(saveProblem(ok, ok, true)).toBeNull();
  });

  it("says Not saved only when nothing was", () => {
    expect(saveProblem(refused("a"), null, true)).toEqual({ title: "Not saved.", items: ["a"] });
    expect(saveProblem(refused("a"), refused("b"), true)).toEqual({
      title: "Not saved.",
      items: ["a", "b"],
    });
  });

  it("names the half that failed when the other was stored", () => {
    expect(saveProblem(ok, refused("b"), true)?.title).toBe(
      "Server settings saved. Debug mode not saved.",
    );
    expect(saveProblem(refused("a"), ok, true)?.title).toBe(
      "Debug mode saved. Server settings not saved.",
    );
    expect(saveProblem(null, refused("b"), true)?.title).toBe("Debug mode not saved.");
  });

  it("does not call a stored save a failure because the read-back failed", () => {
    const problem = saveProblem(ok, null, false);
    expect(problem?.title).toBe("Saved, but not read back.");
    // A refused half outranks the read-back note.
    expect(saveProblem(ok, refused("b"), false)?.title).toBe(
      "Server settings saved. Debug mode not saved.",
    );
    // With no PATCH sent there was nothing to read back.
    expect(saveProblem(null, ok, false)).toBeNull();
  });
});

const agent = (extra: Record<string, unknown> = {}) => ({
  id: AGENT_ID,
  name: "atlas",
  description: "",
  has_telegram: false,
  debug_mode: false,
  is_default: true,
  ...extra,
});

/**
 * The same for Agent settings and `PUT /agents/{id}`. The rule that matters
 * most here: going back to the server default is a `clear_*` flag, never an
 * empty value, and never both for one knob (a 400 on the gateway).
 */
describe("buildAgentPatch", () => {
  it("sends nothing for a form nobody touched, whatever the record holds", () => {
    for (const record of [
      agent(),
      agent({
        model: "claude-sonnet-4-6",
        provider: "anthropic",
        posture: "full_control",
        thinking_budget_tokens: 0,
        reasoning_effort: "low",
        gemini_thinking_budget: 2048,
        summary_provider: "openai",
        summary_model: "gpt-5-mini",
        debug_mode: true,
        has_telegram: true,
      }),
      // A record from before debug_mode existed reads as "off".
      agent({ debug_mode: undefined }),
    ]) {
      expect(buildAgentPatch(agentFormFrom(record), record).body).toEqual({});
    }
  });

  it("sets overrides as values", () => {
    const record = agent();
    const form = {
      ...agentFormFrom(record),
      description: "Coordinator",
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      posture: "autonomous",
      thinkingMode: "custom" as const,
      thinkingDraft: "8192",
      effort: "high",
      geminiMode: "disable" as const,
      summaryProvider: "openai",
      summaryModel: " gpt-5-mini ",
      debugMode: true,
      telegramAction: "set" as const,
      telegramToken: " 123:abc ",
    };
    const patch = buildAgentPatch(form, record);
    expect(patch.body).toEqual({
      description: "Coordinator",
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      posture: "autonomous",
      thinking_budget_tokens: 8192,
      reasoning_effort: "high",
      gemini_thinking_budget: 0,
      summary_provider: "openai",
      summary_model: "gpt-5-mini",
      debug_mode: true,
      telegram_token: "123:abc",
    });
    expect(patch.changed).toHaveLength(11);
    expect(patch.sections.sort()).toEqual([
      "debug",
      "general",
      "reasoning",
      "summaries",
      "telegram",
    ]);
  });

  it("goes back to the server default with clear flags, and empty strings for the four that take them", () => {
    const record = agent({
      model: "claude-sonnet-4-6",
      provider: "anthropic",
      posture: "full_control",
      thinking_budget_tokens: 8192,
      reasoning_effort: "low",
      gemini_thinking_budget: 0,
      summary_provider: "openai",
      summary_model: "gpt-5-mini",
      has_telegram: true,
    });
    const form = {
      ...agentFormFrom(record),
      model: "",
      provider: "",
      posture: "",
      thinkingMode: "inherit" as const,
      thinkingDraft: "",
      effort: "",
      geminiMode: "inherit" as const,
      summaryProvider: "",
      summaryModel: "",
      telegramAction: "remove" as const,
    };
    const { body } = buildAgentPatch(form, record);
    expect(body).toEqual({
      model: "",
      provider: "",
      posture: "",
      telegram_token: "",
      clear_thinking_budget_tokens: true,
      clear_reasoning_effort: true,
      clear_gemini_thinking_budget: true,
      clear_summary_provider: true,
      clear_summary_model: true,
    });
    // Never a value and its clear flag together.
    for (const key of Object.keys(body)) {
      if (key.startsWith("clear_")) expect(body).not.toHaveProperty(key.slice("clear_".length));
    }
  });

  it("sends nothing for Custom with no number, or Set with no token, and says why", () => {
    const record = agent();
    const form = {
      ...agentFormFrom(record),
      thinkingMode: "custom" as const,
      geminiMode: "custom" as const,
      telegramAction: "set" as const,
    };
    expect(buildAgentPatch(form, record).body).toEqual({});
    expect(Object.keys(agentFormWarnings(form)).sort()).toEqual(["gemini", "telegram", "thinking"]);
  });

  it("warns about half a summary pair", () => {
    const form = { ...agentFormFrom(agent()), summaryModel: "gpt-5-mini" };
    expect(agentFormWarnings(form)).toEqual({
      summaryProvider: "Choose a provider for the summary model.",
    });
  });
});
