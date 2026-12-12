import { onChange, readSettings, saveSettings } from "@/lib/db";
import type { Settings, ThemePreference } from "@/types/storage";
import { StorageState } from "./storage-state.svelte";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const themeKey = "tsuki:theme";

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  transitions: !matchMedia("(prefers-reduced-motion: reduce)").matches,
  hideEpisodeImages: false,
  confirmDelete: true,
  historyPageSize: 24,
  webtorBaseUrl: "",
  webtorApiKey: "",
  corsProxyUrl: "",
  catalogUrl: "",
};

function initialTheme(): ThemePreference {
  try {
    const theme = localStorage.getItem(themeKey);
    if (theme === "light" || theme === "dark") return theme;
  } catch {
    // The head script also follows the system when storage is blocked.
  }
  return "system";
}

class SettingsStore extends StorageState {
  #committed: Settings = { ...DEFAULT_SETTINGS, theme: initialTheme() };
  #pending = new Map<symbol, Partial<Settings>>();
  #settings = $state.raw<Settings>(this.#committed);
  dark = $state(document.documentElement.classList.contains("dark"));

  get settings(): Readonly<Settings> {
    return this.#settings;
  }

  #apply() {
    const next: Settings = Object.assign({}, this.#committed, ...this.#pending.values());
    const changed = next.theme !== this.#settings.theme;
    this.#settings = next;
    this.dark = next.theme === "system" ? systemDark.matches : next.theme === "dark";
    const root = document.documentElement;
    root.classList.toggle("dark", this.dark);
    root.toggleAttribute("data-transitions-disabled", !next.transitions);
    if (changed) {
      try {
        localStorage.setItem(themeKey, next.theme);
      } catch (error) {
        console.warn("Unable to persist the startup theme", error);
      }
    }
  }

  hydrate() {
    return this.load(readSettings(), (settings) => {
      if (settings) this.#committed = settings;
      this.#apply();
    });
  }

  async update(patch: Partial<Settings>) {
    const token = Symbol();
    this.#pending.set(token, patch);
    this.#apply();
    try {
      await this.mutate(saveSettings(this.#committed, patch), (saved) => {
        this.#committed = saved;
      });
    } finally {
      this.#pending.delete(token);
      this.#apply();
    }
  }

  connect() {
    const refresh = () => this.#apply();
    refresh();
    const unsubscribe = onChange("settings", () => this.hydrate());
    systemDark.addEventListener("change", refresh);
    void this.hydrate();
    return () => {
      unsubscribe();
      systemDark.removeEventListener("change", refresh);
    };
  }
}

export const settingsStore = new SettingsStore();
