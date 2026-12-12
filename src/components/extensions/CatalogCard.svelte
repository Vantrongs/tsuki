<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "@/components/Icon.svelte";
  import { normalizeError } from "@/lib/errors";
  import { downloadAndVerifyPlugin } from "@/lib/plugins/catalog";
  import { diffPermissions } from "@/lib/plugins/manifest";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import type { PluginManifestV1 } from "@/types/plugin";

  let { manifest }: { manifest: PluginManifestV1 } = $props();
  const installed = $derived(pluginsStore.plugins.find((item) => item.id === manifest.id));
  const additions = $derived(installed && diffPermissions(installed.manifest, manifest));
  const access = $derived(additions && [...additions.addedHosts, ...additions.addedEmbedOrigins]);
  const current = $derived(
    !!installed &&
      !access?.length &&
      installed.manifest.version === manifest.version &&
      installed.manifest.entry === manifest.entry &&
      installed.manifest.integrity === manifest.integrity,
  );
  let busy = $state(false);
  let error = $state("");
  const controller = new AbortController();
  onDestroy(() => controller.abort());

  async function install() {
    const previous = installed;
    const source = manifest;
    if (previous && (access?.length || previous.manifest.entry !== source.entry)) {
      const changes = access?.length ? "\nNew permissions\n" + access.join("\n") : "";
      if (
        !confirm(
          `Update ${source.name} from ${source.entry} and share its saved settings?${changes}`,
        )
      )
        return;
    }
    busy = true;
    error = "";
    try {
      const record = await downloadAndVerifyPlugin(source, controller.signal);
      if (installed !== previous || source !== manifest) {
        throw new Error("The extension changed during download. Review it and retry.");
      }
      if (previous) {
        record.installedAt = previous.installedAt;
        record.enabled = previous.enabled;
        for (const field of source.settingsSchema ?? []) {
          const old = previous.manifest.settingsSchema?.find((item) => item.key === field.key);
          const value = previous.settings[field.key];
          if (old?.type !== field.type || value === undefined) continue;
          if (field.type === "select" && !field.options?.some((item) => item.value === value))
            continue;
          record.settings[field.key] = value;
        }
      }
      await pluginsStore.installOrUpdate(record);
    } catch (reason) {
      if (!controller.signal.aborted) error = normalizeError(reason).message;
    } finally {
      busy = false;
    }
  }
</script>

<article
  class="flex min-w-0 flex-col gap-3 rounded-2xl border border-neutral-200 p-5 text-sm wrap-anywhere dark:border-neutral-800"
>
  <h3 class="text-base font-semibold">
    {manifest.name} <span class="text-sm font-normal text-neutral-500">v{manifest.version}</span>
  </h3>
  {#if manifest.description}<p>{manifest.description}</p>{/if}
  <div class="space-y-1 text-neutral-600 dark:text-neutral-400">
    <p>Source · {manifest.entry}</p>
    <p>Hosts · {manifest.permissions.hosts.join(", ") || "None"}</p>
    {#if manifest.permissions.embedOrigins?.length}
      <p>Embeds · {manifest.permissions.embedOrigins.join(", ")}</p>
    {/if}
    {#if manifest.permissions.needsProxy}<p>Uses your CORS proxy when configured.</p>{/if}
  </div>
  {#if !current && access?.length}
    <p class="font-medium text-amber-800 dark:text-amber-300">
      New permissions · {access.join(", ")}
    </p>
  {/if}
  <button
    class="mt-auto flex min-w-28 items-center justify-center gap-2 self-start rounded-lg bg-rose-600 px-4 py-2 font-medium text-white hover:bg-rose-700 disabled:bg-neutral-200 disabled:text-neutral-600 dark:disabled:bg-neutral-800 dark:disabled:text-neutral-300"
    disabled={busy || current || pluginsStore.loading || !!pluginsStore.error}
    onclick={install}
  >
    {#if busy}<Icon name="loader" size={16} class="animate-spin" /> Downloading…
    {:else if current}<Icon name="check" size={16} /> Installed
    {:else if installed}Update
    {:else}Install{/if}
  </button>
  {#if error}<p role="alert" class="text-rose-700 dark:text-rose-300">{error}</p>{/if}
</article>
