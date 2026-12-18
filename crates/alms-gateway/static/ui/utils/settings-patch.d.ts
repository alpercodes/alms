export type SettingsForm = Record<string, string | boolean>;

export interface SettingsField {
  key: string;
  section: string;
  path: string[];
}

export interface FormPatch {
  body: Record<string, unknown>;
  changed: string[];
  sections: string[];
}

export const SETTINGS_FIELDS: SettingsField[];
export function settingsFormFrom(defaults: unknown): SettingsForm;
export function buildSettingsPatch(form: SettingsForm, defaults: unknown): FormPatch;
export function settingsFormWarnings(form: SettingsForm): Record<string, string>;
