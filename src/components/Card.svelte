<script lang="ts">
  import { statusLabel } from "@/lib/anilist";
  import { getHueFromScore } from "@/lib/colors/get-hue-from-score";
  import { formatHashRoute } from "@/lib/router.svelte";
  import { settingsStore } from "@/stores/settings.svelte";
  import type { AnimeSummary } from "@/types/anime";
  import type { ContinueWatchingEntry } from "@/types/storage";
  import Icon from "./Icon.svelte";
  import Image from "./Image.svelte";

  let {
    anime,
    onDelete,
  }: {
    anime: AnimeSummary | ContinueWatchingEntry;
    onDelete?: (id: number) => void;
  } = $props();

  const resume = $derived("currentEpisode" in anime ? anime : null);
  const id = $derived("animeId" in anime ? anime.animeId : anime.id);
  const episode = $derived(resume?.currentEpisode ?? 1);
  const score = $derived(anime.averageScore);
  const progress = $derived(
    resume?.durationSec ? Math.min(100, (100 * resume.positionSec) / resume.durationSec) : null,
  );

  function remove() {
    if (
      settingsStore.settings.confirmDelete &&
      !confirm(`Remove “${anime.title}” from Continue Watching?`)
    )
      return;
    onDelete?.(id);
  }
</script>

<article class="relative min-w-0">
  <a
    href={formatHashRoute({ kind: "anime", id, episode })}
    class="group block rounded-xl"
    title={anime.title}
  >
    <div class="relative aspect-2/3 overflow-hidden rounded-xl bg-neutral-100 dark:bg-neutral-900">
      <Image src={anime.coverImage} alt="" class="h-full w-full object-cover" />
      {#if score !== null}
        <span
          class="absolute top-2 left-2 rounded-md bg-neutral-950/90 px-2 py-1 text-xs font-semibold tabular-nums"
          style:color={`hsl(${getHueFromScore(score)} 90% 76%)`}>{score}%</span
        >
      {/if}
      {#if resume}
        <span
          class="absolute bottom-3 left-2 flex items-center gap-1 rounded-md bg-neutral-950/90 px-2 py-1 text-xs font-medium text-white"
        >
          <Icon name="play" size={14} /> Episode {episode}
        </span>
        {#if progress !== null}
          <span class="absolute inset-x-0 bottom-0 h-1 bg-black/60">
            <span class="block h-full bg-rose-500" style:width={`${progress}%`}></span>
          </span>
          <span class="sr-only">{Math.round(progress)}% watched</span>
        {/if}
      {/if}
    </div>
    <h3
      class="mt-2 line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere transition-colors group-hover:text-rose-600 dark:group-hover:text-rose-300"
    >
      {anime.title}
    </h3>
    <p class="mt-1 text-xs text-neutral-600 dark:text-neutral-400">
      {anime.status ? statusLabel[anime.status] : "Unknown status"}
      {#if anime.episodes}
        · {anime.episodes} {anime.episodes === 1 ? "episode" : "episodes"}{/if}
    </p>
  </a>
  {#if resume && onDelete}
    <button
      type="button"
      aria-label={`Remove ${anime.title} from Continue Watching`}
      class="absolute top-2 right-2 rounded-lg bg-neutral-950/85 p-2 text-white transition-colors hover:bg-rose-700"
      onclick={remove}
    >
      <Icon name="trash" size={16} />
    </button>
  {/if}
</article>
