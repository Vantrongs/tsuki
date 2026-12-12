import * as db from "@/lib/db";
import type { InstalledPluginRecord, PluginManifestV1 } from "@/types/plugin";
import { StorageState } from "./storage-state.svelte";

class PluginsStore extends StorageState {
  plugins = $state.raw<InstalledPluginRecord[]>([]);
  enabledPlugins = $derived(this.plugins.filter((plugin) => plugin.enabled));
  ready = $state(false);
  #connections = 0;
  #unsubscribe?: () => void;

  connect() {
    if (this.#connections++ === 0) {
      this.ready = false;
      this.#unsubscribe = db.onChange("plugins", () => this.hydrate());
      void this.hydrate();
    }
    return () => {
      if (--this.#connections === 0) {
        this.#unsubscribe?.();
        this.#unsubscribe = undefined;
        this.ready = false;
      }
    };
  }

  hydrate() {
    return this.#read().catch((error) => {
      if (this.error) this.ready = false;
      console.error("Could not load extensions", error);
    });
  }

  #read() {
    return this.load(db.listPlugins(), (records) => {
      this.plugins = records;
      this.ready = this.#connections > 0;
    });
  }

  #write(request: Promise<void>) {
    return this.mutate(request, () => this.#read());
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
        await this.#read();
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
      await this.#read();
    }
  }

  remove(id: string, expectedInstalledAt: number) {
    return this.#cardAction(db.deletePlugin(id, expectedInstalledAt));
  }
}

export const pluginsStore = new PluginsStore();
