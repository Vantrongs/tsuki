<script lang="ts">
  import { onDestroy } from "svelte";
  import { normalizeError } from "@/lib/errors";
  import { fetchManifest } from "@/lib/plugins/catalog";
  import type { PluginManifestV1 } from "@/types/plugin";
  import CatalogCard from "./CatalogCard.svelte";

  let url = $state("");
  let manifest = $state.raw<PluginManifestV1>();
  let error = $state("");
  let loading = $state(false);
  let request: AbortController | undefined;

  function reset() {
    request?.abort();
    loading = false;
    manifest = undefined;
    error = "";
  }
  onDestroy(() => request?.abort());

  async function review(event: SubmitEvent) {
    event.preventDefault();
    reset();
    request = new AbortController();
    const { signal } = request;
    loading = true;
    try {
      const result = await fetchManifest(url.trim(), signal);
      if (!signal.aborted) manifest = result;
    } catch (reason) {
      if (!signal.aborted) error = normalizeError(reason).message;
    } finally {
      if (!signal.aborted) loading = false;
    }
  }
</script>

<section class="space-y-3" aria-labelledby="import-title">
  <h2 id="import-title" class="text-xl font-semibold">Import from URL</h2>
  <form class="flex flex-col gap-3 text-sm sm:flex-row sm:items-end" onsubmit={review}>
    <label class="min-w-0 flex-1 space-y-2">
      <span class="block text-neutral-600 dark:text-neutral-400">Manifest JSON URL</span>
      <input
        class="w-full rounded-lg border border-neutral-300 px-3 py-2.5 dark:border-neutral-700"
        type="url"
        required
        placeholder="https://example.org/manifest.json"
        bind:value={url}
        oninput={reset}
      />
    </label>
    <button
      disabled={loading || !url.trim()}
      class="min-w-40 rounded-lg border border-neutral-300 px-4 py-2.5 font-medium hover:bg-neutral-100 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
    >
      {loading ? "Loading…" : "Review manifest"}
    </button>
  </form>
  {#if error}<p role="alert" class="text-sm text-rose-700 dark:text-rose-300">{error}</p>{/if}
  {#if manifest}<CatalogCard {manifest} />{/if}
</section>
