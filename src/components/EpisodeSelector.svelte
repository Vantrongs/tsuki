<script lang="ts">
  import { filterEpisodes, getEpisodeRanges } from "@/lib/episodes";
  import type { EpisodeItem } from "@/types/anime";
  import Icon from "./Icon.svelte";
  import Image from "./Image.svelte";

  let {
    episodes,
    selectedEpisode,
    coverImage,
    hideImages,
    watchedEpisodes,
    onSelect,
    onToggleHideImages,
  }: {
    episodes: EpisodeItem[];
    selectedEpisode: number;
    coverImage: string | null;
    hideImages: boolean;
    watchedEpisodes?: ReadonlySet<number>;
    onSelect: (episode: number) => void;
    onToggleHideImages: () => void;
  } = $props();

  const rangeSize = 100;
  let query = $state("");
  let jump = $state<number | undefined>();
  const matches = $derived(filterEpisodes(episodes, query));
  const ranges = $derived(getEpisodeRanges(matches.length, rangeSize));
  const lastRange = $derived(Math.max(0, ranges.length - 1));
  let chosenRange = $derived(query.trim() ? 0 : Math.floor((selectedEpisode - 1) / rangeSize));
  const rangeIndex = $derived(Math.min(lastRange, chosenRange));
  const visible = $derived(matches.slice(rangeIndex * rangeSize, (rangeIndex + 1) * rangeSize));

  function go(event: SubmitEvent) {
    event.preventDefault();
    if (jump === undefined) return;
    query = "";
    chosenRange = Math.floor((jump - 1) / rangeSize);
    onSelect(jump);
    jump = undefined;
  }
</script>

<section class="mt-8" aria-labelledby="episodes-heading">
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 id="episodes-heading" class="text-xl font-semibold">Episodes</h2>
    <button
      type="button"
      class="flex items-center gap-2 rounded-lg px-2 py-2 text-sm text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
      onclick={onToggleHideImages}
    >
      <Icon name={hideImages ? "eye" : "eye-off"} size={17} />
      {hideImages ? "Show thumbnails" : "Hide thumbnails"}
    </button>
  </div>
  <div class="mt-3 flex flex-wrap gap-3">
    <label
      class="flex min-w-0 flex-[1_1_15rem] items-center gap-2 rounded-xl border border-neutral-300 px-3 focus-within:border-rose-500 dark:border-neutral-700"
    >
      <Icon name="search" size={18} class="shrink-0 text-neutral-500" />
      <input
        type="search"
        bind:value={query}
        aria-label="Search episodes"
        placeholder="Search episodes"
        class="min-w-0 flex-1 py-2.5 focus-visible:outline-none"
      />
    </label>
    <form class="flex gap-2" onsubmit={go}>
      <input
        aria-label="Jump to episode"
        type="number"
        min="1"
        max={episodes.length}
        step="1"
        required
        bind:value={jump}
        placeholder="Episode #"
        class="w-32 rounded-xl border border-neutral-300 px-3 py-2 dark:border-neutral-700"
      />
      <button
        type="submit"
        class="rounded-xl bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-rose-700 dark:bg-neutral-200 dark:text-neutral-950 dark:hover:bg-rose-200"
        >Jump</button
      >
    </form>
  </div>

  {#if ranges.length > 1}
    <div
      role="group"
      aria-label={query.trim() ? "Match ranges" : "Episode ranges"}
      class="mt-4 flex flex-wrap gap-1"
    >
      {#each ranges as range, index (range.start)}
        <button
          type="button"
          class="rounded-lg px-3 py-2 text-sm tabular-nums hover:bg-neutral-100 aria-pressed:bg-rose-700 aria-pressed:text-white dark:hover:bg-neutral-800"
          aria-pressed={index === rangeIndex}
          onclick={() => (chosenRange = index)}
          >{query.trim() ? "Matches " : ""}{range.label}</button
        >
      {/each}
    </div>
  {/if}

  <ul class="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
    {#each visible as episode (episode.number)}
      <li class="min-w-0">
        <button
          type="button"
          aria-current={episode.number === selectedEpisode ? "true" : undefined}
          class="flex h-full w-full items-center gap-3 rounded-xl border border-neutral-200 p-3 text-left text-sm transition-colors hover:border-rose-400 aria-current:border-rose-500 aria-current:bg-rose-50 dark:border-neutral-800 dark:hover:border-rose-400 dark:aria-current:border-rose-500 dark:aria-current:bg-rose-950/60"
          onclick={() => onSelect(episode.number)}
        >
          {#if !hideImages}
            <Image
              src={episode.thumbnail ?? coverImage}
              alt={`Episode ${episode.number} thumbnail`}
              class="aspect-video w-24 shrink-0 rounded-lg object-cover"
            />
          {/if}
          <span class="min-w-0 flex-1 wrap-anywhere">
            <span class="font-medium tabular-nums">{episode.title}</span>
            {#if episode.description}
              <span class="mt-0.5 block text-xs text-neutral-600 dark:text-neutral-300"
                >{episode.description}</span
              >
            {/if}
          </span>
          {#if episode.number === selectedEpisode}
            <Icon name="play" size={17} class="shrink-0 text-rose-600 dark:text-rose-300" />
          {/if}
          {#if watchedEpisodes?.has(episode.number)}
            <span class="sr-only">Playback recorded</span>
            <Icon name="check" size={17} class="shrink-0 text-emerald-700 dark:text-emerald-400" />
          {/if}
        </button>
      </li>
    {:else}
      <li class="py-5 text-neutral-500" role="status">No matching episodes</li>
    {/each}
  </ul>
</section>
