<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import EpisodeSelector from "@/components/EpisodeSelector.svelte";
  import Icon from "@/components/Icon.svelte";
  import Image from "@/components/Image.svelte";
  import Player from "@/components/player/Player.svelte";
  import { fetchAnimeDetail, getCachedSummary, statusLabel } from "@/lib/anilist";
  import { listAnimeProgress, onChange, type PlaybackProgress } from "@/lib/db";
  import { buildEpisodes } from "@/lib/episodes";
  import { normalizeError } from "@/lib/errors";
  import { awaitPendingProgressWrites } from "@/lib/player/progress";
  import { router } from "@/lib/router.svelte";
  import { historyStore } from "@/stores/history.svelte";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import { settingsStore } from "@/stores/settings.svelte";
  import type { AnimeDetail } from "@/types/anime";

  let { id, episode }: { id: number; episode: number } = $props();

  const selectedEpisode = $derived(episode);
  const summary = $derived(getCachedSummary(id));
  let detail = $state.raw<AnimeDetail | null>(null);
  const anime = $derived(detail ?? summary);
  const episodes = $derived(anime ? buildEpisodes(anime) : []);
  const watchedEpisodes = new SvelteSet<number>();
  let failure = $state<string | null>(null);
  let attempt = $state(0);

  let progressFailure = $state("");

  let progressRevision = 0;
  let refreshing = 0;
  let disposed = false;

  async function refresh() {
    const revision = ++progressRevision;
    refreshing++;
    try {
      await awaitPendingProgressWrites();
      if (revision !== progressRevision) return;
      const entries = await listAnimeProgress(id);
      if (revision !== progressRevision) return;
      progressFailure = "";
      watchedEpisodes.clear();
      for (const entry of entries) {
        if (entry.completed || entry.positionSec > 0) watchedEpisodes.add(entry.episode);
      }
    } catch (error) {
      if (revision === progressRevision) progressFailure = normalizeError(error).message;
    } finally {
      refreshing--;
    }
  }

  onMount(() => {
    const disconnect = pluginsStore.connect();
    const unsubscribe = onChange("history", refresh);
    void refresh();
    return () => {
      disposed = true;
      progressRevision++;
      unsubscribe();
      disconnect();
    };
  });

  $effect(() => {
    void attempt;
    const controller = new AbortController();
    const { signal } = controller;
    failure = null;
    void fetchAnimeDetail(id, signal).then(
      (value) => {
        if (!signal.aborted) detail = value;
      },
      (error: unknown) => {
        if (signal.aborted) return;
        failure = normalizeError(error).message;
      },
    );
    return () => controller.abort();
  });

  function handleSelectEpisode(number: number) {
    router.replaceEpisode(id, number);
  }

  const handleProgress = $derived.by(() => {
    // The outgoing player may flush after the route has moved to another episode.
    const current = selectedEpisode;
    return (progress: Pick<PlaybackProgress, "completed" | "positionSec">) => {
      if (disposed) return;
      progressRevision++;
      if (progress.completed || progress.positionSec > 0) watchedEpisodes.add(current);
      else watchedEpisodes.delete(current);
      if (refreshing) void refresh();
    };
  });
</script>

<a
  href="#/"
  class="mb-6 inline-flex items-center gap-2 rounded-md text-sm text-neutral-600 hover:text-rose-700 dark:text-neutral-300 dark:hover:text-rose-300"
>
  <Icon name="arrow-left" size={17} /> Back to Home
</a>

{#if failure}
  <div class="mb-6 space-y-2" role="alert">
    <p>{failure}</p>
    <button class="font-medium text-rose-700 underline dark:text-rose-300" onclick={() => attempt++}
      >Retry</button
    >
  </div>
{/if}

{#if anime}
  <header class="mb-7 flex items-start gap-4 sm:gap-6">
    <Image
      src={anime.coverImage}
      alt=""
      class="aspect-2/3 w-20 shrink-0 rounded-lg object-cover sm:w-24"
    />
    <div class="min-w-0 flex-1 wrap-anywhere">
      <h1 class="text-2xl sm:text-3xl">{anime.title}</h1>
      <ul
        class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-neutral-600 dark:text-neutral-400"
      >
        {#if anime.averageScore !== null}
          <li class="font-medium text-neutral-900 dark:text-neutral-100">
            {anime.averageScore}% score
          </li>
        {/if}
        {#if anime.status}<li>{statusLabel[anime.status]}</li>{/if}
        {#if anime.episodes}<li>
            {anime.episodes}
            {anime.episodes === 1 ? "episode" : "episodes"}
          </li>{/if}
        {#if detail?.seasonYear}<li>{detail.seasonYear}</li>{/if}
        {#if detail?.format}<li>{detail.format.replaceAll("_", " ")}</li>{/if}
      </ul>
      {#if detail?.description}
        <details class="mt-3 text-sm">
          <summary class="w-fit cursor-pointer font-medium text-rose-700 dark:text-rose-300"
            >Description</summary
          >
          <p
            class="mt-2 max-w-prose leading-relaxed whitespace-pre-line text-neutral-700 dark:text-neutral-300"
          >
            {detail.description.replace(/<br\s*\/?>/gi, "\n")}
          </p>
        </details>
      {/if}
    </div>
  </header>

  <Player
    {anime}
    episode={selectedEpisode}
    onEpisodeChange={handleSelectEpisode}
    onProgress={handleProgress}
  />

  {#if historyStore.saveError}<p role="alert">{historyStore.saveError}</p>{/if}
  {#if progressFailure}<p role="alert">{progressFailure}</p>{/if}
  <EpisodeSelector
    {episodes}
    {selectedEpisode}
    coverImage={anime.coverImage}
    hideImages={settingsStore.settings.hideEpisodeImages}
    {watchedEpisodes}
    onSelect={handleSelectEpisode}
    onToggleHideImages={() =>
      settingsStore.update({ hideEpisodeImages: !settingsStore.settings.hideEpisodeImages })}
  />
{:else if !failure}
  <p role="status" class="flex items-center gap-2">
    <Icon name="loader" class="animate-spin" /> Loading anime…
  </p>
{/if}
