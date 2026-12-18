export interface AgentForm {
  description: string;
  model: string;
  provider: string;
  posture: string;
  thinkingMode: "inherit" | "disable" | "custom";
  thinkingDraft: string;
  effort: string;
  geminiMode: "inherit" | "disable" | "custom";
  geminiDraft: string;
  summaryProvider: string;
  summaryModel: string;
  debugMode: boolean;
  telegramAction: "keep" | "set" | "remove";
  telegramToken: string;
}

export interface AgentPatch {
  body: Record<string, unknown>;
  changed: string[];
  sections: string[];
}

export function modeFromBudget(value: number | null | undefined): "inherit" | "disable" | "custom";
export function agentFormFrom(agent: Record<string, unknown>): AgentForm;
export function buildAgentPatch(form: AgentForm, agent: Record<string, unknown>): AgentPatch;
export function agentFormWarnings(form: AgentForm): Record<string, string>;
