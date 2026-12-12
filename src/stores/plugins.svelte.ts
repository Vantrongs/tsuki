import * as db from "@/lib/db";
import type { InstalledPluginRecord } from "@/types/plugin";
import { StorageState } from "./storage-state.svelte";

class PluginsStore extends StorageState {
  plugins = $state.raw<InstalledPluginRecord[]>([]);
  enabledPlugins = $derived(this.plugins.filter((plugin) => plugin.enabled));

  connect() {
    const unsubscribe = db.onChange("plugins", () => this.hydrate());
    void this.hydrate();
    return unsubscribe;
  }

  hydrate() {
    return this.load(db.listPlugins(), (records) => {
      this.plugins = records;
    });
  }

  #write(request: Promise<void>) {
    return this.load(request.then(db.listPlugins), (records) => {
      this.plugins = records;
    });
  }

  installOrUpdate(record: InstalledPluginRecord) {
    return this.#write(db.putPlugin($state.snapshot(record)));
  }

  setEnabled(id: string, enabled: boolean) {
    return this.#write(db.updatePlugin(id, { enabled }));
  }

  updateSettings(id: string, settings: InstalledPluginRecord["settings"]) {
    return this.#write(db.updatePlugin(id, { settings: $state.snapshot(settings) }));
  }

  remove(id: string) {
    return this.#write(db.deletePlugin(id));
  }
}

export const pluginsStore = new PluginsStore();
