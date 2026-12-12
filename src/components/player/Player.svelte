<script lang="ts">
  import type { AnimeDetail, AnimeSummary } from "@/types/anime";

  let {
    anime,
    episode,
  }: {
    anime: AnimeDetail | AnimeSummary;
    episode: number;
    onEpisodeChange?: (episode: number) => void;
    onProgress?: (progress: {
      positionSec: number;
      durationSec: number | null;
      completed: boolean;
    }) => void;
  } = $props();
</script>

<p>{anime.title} · Episode {episode}</p>
