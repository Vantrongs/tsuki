<script lang="ts">
  import { onMount } from "svelte";
  import Layout from "./Layout.svelte";
  import { router } from "@/lib/router.svelte";
  import { settingsStore } from "@/stores/settings.svelte";
  import Home from "@/pages/Home.svelte";
  import Anime from "@/pages/Anime.svelte";
  import Extensions from "@/pages/Extensions.svelte";
  import Settings from "@/pages/Settings.svelte";
  import NotFound from "@/pages/NotFound.svelte";

  const route = $derived(router.route);
  onMount(() => settingsStore.connect());
</script>

<svelte:head>
  <title>tsuki · {route.kind === "not-found" ? "not found" : route.kind}</title>
</svelte:head>

<Layout>
  {#if route.kind === "home"}
    <Home />
  {:else if route.kind === "anime"}
    {#key route.id}
      <Anime id={route.id} episode={route.episode} />
    {/key}
  {:else if route.kind === "extensions"}
    <Extensions />
  {:else if route.kind === "settings"}
    <Settings />
  {:else}
    <NotFound path={route.path} />
  {/if}
</Layout>
