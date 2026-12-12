<script lang="ts">
  import { onMount } from "svelte";
  import { historyStore } from "@/stores/history.svelte";

  onMount(() => historyStore.connect());
</script>

<h1>Home</h1>
