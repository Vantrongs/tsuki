<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { normalizeError } from "@/lib/errors";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import { settingsStore } from "@/stores/settings.svelte";
  import type { InstalledPluginRecord } from "@/types/plugin";
  import PluginSettingsForm from "./PluginSettingsForm.svelte";

  let { plugin }: { plugin: InstalledPluginRecord } = $props();
  const manifest = $derived(plugin.manifest);

  let actionError = $state("");

  async function toggle(input: HTMLInputElement) {
    actionError = "";
    try {
      await pluginsStore.setEnabled(plugin.id, plugin.installedAt, input.checked);
    } catch (error) {
      input.checked = plugin.enabled;
      actionError = "Could not change this extension. " + normalizeError(error).message;
    }
  }

  async function remove() {
    if (
      settingsStore.settings.confirmDelete &&
      !confirm(`Remove ${manifest.name} and its saved settings?`)
    )
      return;
    actionError = "";
    try {
      await pluginsStore.remove(plugin.id, plugin.installedAt);
    } catch (error) {
      actionError = "Could not remove this extension. " + normalizeError(error).message;
    }
  }
</script>

<article
  class="min-w-0 space-y-3 rounded-2xl border border-neutral-200 p-5 wrap-anywhere dark:border-neutral-800"
>
  <div class="flex items-start justify-between gap-3">
    <h3 class="font-semibold">
      {manifest.name} <span class="text-sm font-normal text-neutral-500">v{manifest.version}</span>
    </h3>
    <label class="flex shrink-0 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        class="size-4 accent-rose-600"
        aria-label={`Enable ${manifest.name}`}
        checked={plugin.enabled}
        disabled={pluginsStore.loading}
        onchange={(event) => toggle(event.currentTarget)}
      />
      Enabled
    </label>
  </div>
  {#if actionError}<p role="alert" class="text-sm text-rose-700 dark:text-rose-300">
      {actionError}
    </p>{/if}
  <div class="flex flex-wrap gap-2">
    {#each manifest.capabilities as capability}
      <span class="rounded-md bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-800"
        >{capability}</span
      >
    {/each}
  </div>
  <div class="space-y-1 text-sm text-neutral-600 dark:text-neutral-400">
    <p>Hosts · {manifest.permissions.hosts.join(", ") || "None"}</p>
    {#if manifest.permissions.embedOrigins?.length}
      <p>Embeds · {manifest.permissions.embedOrigins.join(", ")}</p>
    {/if}
    {#if manifest.permissions.needsProxy}<p>Uses your CORS proxy when configured.</p>{/if}
  </div>
  <div
    class="flex items-start justify-between gap-3 border-t border-neutral-200 pt-3 text-sm dark:border-neutral-800"
  >
    {#if manifest.settingsSchema?.length}
      <details class="min-w-0 flex-1">
        <summary class="cursor-pointer py-1 font-medium hover:text-rose-600">Settings</summary>
        <PluginSettingsForm {plugin} />
      </details>
    {/if}
    <button
      class="ml-auto flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950"
      disabled={pluginsStore.loading}
      onclick={remove}
    >
      <Icon name="trash" size={16} /> Remove
    </button>
  </div>
</article>
