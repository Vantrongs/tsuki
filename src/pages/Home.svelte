<script lang="ts">
  import { onMount } from "svelte";
  import Card from "@/components/Card.svelte";
  import Icon from "@/components/Icon.svelte";
  import Pagination from "@/components/Pagination.svelte";
  import Search from "@/components/Search.svelte";
  import { searchAnime } from "@/lib/anilist";
  import { normalizeError } from "@/lib/errors";
  import { historyStore } from "@/stores/history.svelte";
  import { settingsStore } from "@/stores/settings.svelte";
  import type { AnimeSummary } from "@/types/anime";

  const grid = "mt-5 grid grid-cols-2 gap-x-4 gap-y-7 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6";
  const pageSize = $derived(settingsStore.settings.historyPageSize);
  const totalPages = $derived(Math.max(1, Math.ceil(historyStore.totalCount / pageSize)));
  let requestedPage = $state(1);
  let query = $state("");
  let attempt = $state(0);
  let results = $state.raw<AnimeSummary[] | null>(null);
  let failure = $state<string | null>(null);

  onMount(() => historyStore.connect());

  $effect(() => {
    if (requestedPage > totalPages) requestedPage = totalPages;
  });

  $effect(() => {
    void historyStore.loadPage(requestedPage, pageSize);
  });

  $effect(() => {
    const search = query.trim();
    void attempt;
    failure = null;
    results = null;
    if (!search) return;
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(async () => {
      try {
        const response = await searchAnime(search, signal);
        if (!signal.aborted) results = response;
      } catch (error) {
        if (signal.aborted) return;
        failure = normalizeError(error).message;
      }
    }, 280);
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  });
</script>

<h1 class="sr-only">Home</h1>
<Search bind:value={query} />

<section class="mt-10">
  {#if !query.trim()}
    <h2 class="text-xl font-semibold tracking-tight">Continue Watching</h2>
    {#if historyStore.saveError}<p role="alert">{historyStore.saveError}</p>{/if}
    {#if historyStore.error}
      <div role="alert" class="mt-4">
        <p>{historyStore.error}</p>
        <button class="underline" onclick={() => historyStore.loadPage(requestedPage, pageSize)}
          >Retry loading history</button
        >
      </div>
    {/if}
    {#if historyStore.entries.length}
      <div class={grid} aria-busy={historyStore.loading}>
        {#each historyStore.entries as anime (anime.animeId)}
          <Card {anime} onDelete={(id) => historyStore.remove(id)} />
        {/each}
      </div>
      <Pagination
        page={historyStore.page}
        {totalPages}
        onPageChange={(next) => (requestedPage = next)}
      />
    {:else if historyStore.loading}
      <p class="mt-4 text-sm text-neutral-500" role="status">Loading history…</p>
    {:else if !historyStore.error}
      <p class="mt-3 text-neutral-600 dark:text-neutral-400">
        Search for an anime to start watching. Your progress will appear here.
      </p>
    {/if}
  {:else if failure}
    <div role="alert" class="space-y-3">
      <p>{failure}</p>
      <button
        type="button"
        class="flex items-center gap-2 rounded-lg bg-rose-700 px-4 py-2 text-sm text-white hover:bg-rose-800"
        onclick={() => attempt++}
      >
        <Icon name="refresh" size={16} /> Retry
      </button>
    </div>
  {:else if results === null}
    <p role="status" class="flex items-center gap-2 text-neutral-600 dark:text-neutral-400">
      <Icon name="loader" class="animate-spin" /> Searching AniList…
    </p>
  {:else if !results.length}
    <p role="status">No anime found</p>
  {:else}
    <h2 class="text-xl font-semibold tracking-tight">Search results</h2>
    <div class={grid}>
      {#each results as anime (anime.id)}
        <Card {anime} />
      {/each}
    </div>
  {/if}
</section>
