/* Settings tabs live in the `tab` search param; each tab renders only its section. */
export const SETTINGS_TABS = [
  { id: "profile", label: "Profile" },
  { id: "tags", label: "Tags and categories" },
  { id: "connections", label: "Connections" },
  { id: "data", label: "Data" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

export function parseSettingsTab(value: string | string[] | undefined | null): SettingsTab {
  const tab = Array.isArray(value) ? value[0] : value;
  return SETTINGS_TABS.some(t => t.id === tab) ? tab as SettingsTab : "profile";
}

/** Old one-page anchors (#connections, #transaction-api, …) and the tab that now holds each. */
const hashTabs: Record<string, SettingsTab> = {
  preferences: "profile", profile: "profile", appearance: "profile",
  organization: "tags", tags: "tags", categories: "tags",
  connections: "connections", "transaction-api": "connections", "assistant-quick-log": "connections", "api-keys": "connections", sms: "connections",
  data: "data", export: "data",
};
export function settingsTabForHash(hash: string): SettingsTab | null {
  return hashTabs[hash.replace(/^#/, "")] ?? null;
}
