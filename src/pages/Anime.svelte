<script lang="ts">
  import { onMount } from "svelte";
  import { pluginsStore } from "@/stores/plugins.svelte";

  let { id, episode }: { id: number; episode: number } = $props();
  onMount(() => pluginsStore.connect());
</script>

<h1>Anime {id}</h1>
<p class="mt-3">Episode {episode}</p>
