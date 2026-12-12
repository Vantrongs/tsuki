<script lang="ts">
  import { onMount } from "svelte";
  import CatalogCard from "@/components/extensions/CatalogCard.svelte";
  import ExtensionCard from "@/components/extensions/ExtensionCard.svelte";
  import PluginImporter from "@/components/extensions/PluginImporter.svelte";
  import Icon from "@/components/Icon.svelte";
  import { normalizeError } from "@/lib/errors";
  import { fetchCatalog } from "@/lib/plugins/catalog";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import { settingsStore } from "@/stores/settings.svelte";

  onMount(() => pluginsStore.connect());

  const catalogUrl = $derived(settingsStore.settings.catalogUrl.trim());
  let loaded = $state.raw<{ url: string; data: Awaited<ReturnType<typeof fetchCatalog>> }>();
  const catalog = $derived(loaded?.url === catalogUrl ? loaded.data : undefined);
  let error = $state("");
  let loading = $state(false);
  let revision = $state(0);

  $effect(() => {
    void revision;
    const url = catalogUrl;
    const controller = new AbortController();
    const { signal } = controller;
    error = "";
    loading = !!url;
    if (url) {
      void fetchCatalog(url, signal)
        .then(
          (result) => {
            if (!signal.aborted) loaded = { url, data: result };
          },
          (reason) => {
            if (!signal.aborted) error = normalizeError(reason).message;
          },
        )
        .finally(() => {
          if (!signal.aborted) loading = false;
        });
    }
    return () => controller.abort();
  });
</script>

<div class="space-y-9">
  <div class="space-y-2">
    <h1>Extensions</h1>
    <p class="text-sm text-neutral-600 dark:text-neutral-400">
      Add playback sources you trust. Each extension receives its own settings and the episode you
      request.
    </p>
  </div>

  <section class="space-y-4" aria-labelledby="installed-title">
    <h2 id="installed-title" class="text-xl font-semibold">Installed</h2>
    {#if pluginsStore.error}
      <p role="alert" class="text-sm text-rose-700 dark:text-rose-300">
        {pluginsStore.error}
        <button class="ml-2 underline" onclick={() => pluginsStore.hydrate()}>Retry</button>
      </p>
    {/if}
    {#if pluginsStore.plugins.length}
      <div class="grid items-start gap-4 md:grid-cols-2">
        {#each pluginsStore.plugins as plugin (plugin.id)}
          <ExtensionCard {plugin} />
        {/each}
      </div>
    {:else if !pluginsStore.error}
      <p
        class="rounded-xl border border-dashed border-neutral-300 p-5 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400"
        role="status"
      >
        {pluginsStore.loading
          ? "Loading extensions…"
          : "No extensions installed. Choose one from a catalog or import a manifest below."}
      </p>
    {/if}
  </section>

  <section class="space-y-4" aria-labelledby="catalog-title">
    <div class="flex items-center justify-between gap-3">
      <h2 id="catalog-title" class="text-xl font-semibold">Remote catalog</h2>
      {#if catalogUrl}
        <button
          class="flex items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
          disabled={loading}
          onclick={() => revision++}
        >
          <Icon name="refresh" size={16} class={loading ? "animate-spin" : ""} /> Refresh
        </button>
      {/if}
    </div>
    {#if !catalogUrl}
      <p class="text-sm text-neutral-600 dark:text-neutral-400">
        Set a catalog URL in <a
          class="font-medium text-rose-700 hover:underline dark:text-rose-300"
          href="#/settings">Settings</a
        > to browse extensions.
      </p>
    {:else}
      {#if error}<p role="alert" class="text-sm text-rose-700 dark:text-rose-300">{error}</p>{/if}
      {#if loading && !catalog}<p role="status" class="text-sm">Loading catalog…</p>{/if}
      {#if catalog}
        {#each catalog.warnings as warning}
          <p class="text-sm text-amber-800 dark:text-amber-300">{warning}</p>
        {/each}
        <div class="grid gap-4 md:grid-cols-2">
          {#each catalog.manifests as manifest (manifest.id)}
            <CatalogCard {manifest} />
          {:else}
            <p class="text-sm">No valid extensions in this catalog.</p>
          {/each}
        </div>
      {/if}
    {/if}
  </section>
  <PluginImporter />
</div>
