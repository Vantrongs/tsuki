<script lang="ts">
  import { onMount } from "svelte";
  import { pluginsStore } from "@/stores/plugins.svelte";

  onMount(() => pluginsStore.connect());
</script>

<h1>Extensions</h1>
