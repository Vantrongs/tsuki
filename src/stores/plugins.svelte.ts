import * as db from "@/lib/db";
import type { InstalledPluginRecord, PluginManifestV1 } from "@/types/plugin";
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
    return this.mutate(request, () => this.hydrate());
  }

  install(record: InstalledPluginRecord) {
    return this.#write(db.installPlugin($state.snapshot(record)));
  }

  updateInstalledPlugin(
    expected: InstalledPluginRecord,
    manifest: PluginManifestV1,
    bundleCode: string,
  ) {
    return this.#write(db.updateInstalledPlugin(expected, $state.snapshot(manifest), bundleCode));
  }

  #cardAction(request: Promise<void>) {
    return this.#write(
      request.catch(async (error) => {
        // The card can outlive its installation without BroadcastChannel.
        await this.hydrate();
        throw error;
      }),
    );
  }

  setEnabled(id: string, expectedInstalledAt: number, enabled: boolean) {
    return this.#cardAction(db.setPluginEnabled(id, expectedInstalledAt, enabled));
  }

  async updateSettings(
    id: string,
    expectedUpdatedAt: number,
    settings: InstalledPluginRecord["settings"],
  ) {
    try {
      await db.updatePluginSettings(id, expectedUpdatedAt, $state.snapshot(settings));
    } finally {
      // A stale form must also see the current schema when BroadcastChannel is unavailable.
      await this.hydrate();
    }
  }

  remove(id: string, expectedInstalledAt: number) {
    return this.#cardAction(db.deletePlugin(id, expectedInstalledAt));
  }
}

export const pluginsStore = new PluginsStore();
