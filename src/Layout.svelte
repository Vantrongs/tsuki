<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "@/components/Icon.svelte";
  import { normalizeError, type NormalizedError } from "@/lib/errors";
  import { router } from "@/lib/router.svelte";
  import { settingsStore } from "@/stores/settings.svelte";

  let { children }: { children: Snippet } = $props();
  let toast = $state.raw<NormalizedError | null>(null);
  const links = [
    { kind: "home", href: "#/", label: "Home" },
    { kind: "extensions", href: "#/extensions", label: "Extensions" },
    { kind: "settings", href: "#/settings", label: "Settings" },
  ];

  function report(event: Event) {
    toast = normalizeError(event);
  }
</script>

<svelte:window onerror={report} onunhandledrejection={report} />

<header
  class="sticky top-0 z-10 border-b border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950"
>
  <nav
    aria-label="Main"
    class="mx-auto flex max-w-6xl items-center gap-1 px-2 py-3 text-sm sm:gap-3 sm:px-6"
  >
    <a
      href="#/"
      aria-label="tsuki"
      class="mr-auto flex items-center gap-2 rounded-lg px-1 text-xl font-bold tracking-tight"
    >
      <img src="./mingcute_moon_stars_fill.svg" alt="" width="28" height="28" />
      <span class="hidden sm:inline">tsuki</span>
    </a>
    {#each links as link}
      <a
        href={link.href}
        aria-current={router.route.kind === link.kind ? "page" : undefined}
        class="rounded-lg px-2 py-2 transition-colors hover:bg-neutral-100 aria-[current=page]:bg-rose-50 aria-[current=page]:text-rose-700 sm:px-3 dark:hover:bg-neutral-800 dark:aria-[current=page]:bg-rose-950 dark:aria-[current=page]:text-rose-300"
      >
        {link.label}
      </a>
    {/each}
    <button
      aria-label={settingsStore.dark ? "Switch to light theme" : "Switch to dark theme"}
      class="rounded-full p-2 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      onclick={() => settingsStore.update({ theme: settingsStore.dark ? "light" : "dark" })}
    >
      <Icon name={settingsStore.dark ? "sun" : "moon"} />
    </button>
  </nav>
</header>

<main class="mx-auto max-w-6xl px-4 py-10 sm:px-6">
  <svelte:boundary>
    {@render children()}
    {#snippet failed(error, reset)}
      <section role="alert" class="space-y-4">
        <h1>Unable to display this page</h1>
        <p>{normalizeError(error).message}</p>
        <button class="mr-3 underline" onclick={reset}>Try again</button>
        <button class="underline" onclick={() => location.reload()}>Reload</button>
      </section>
    {/snippet}
  </svelte:boundary>
</main>

{#if toast}
  <aside
    role="alert"
    class="fixed right-4 bottom-4 left-4 z-20 flex items-start gap-3 rounded-xl border border-rose-300 bg-white p-4 shadow-lg sm:left-auto sm:max-w-sm dark:bg-neutral-900"
  >
    <Icon name="circle-alert" class="shrink-0 text-rose-500" />
    <div class="min-w-0 wrap-anywhere">
      <p>{toast.message}</p>
      {#if toast.source}<p class="text-sm opacity-75">{toast.source}</p>{/if}
    </div>
    <button aria-label="Dismiss error" onclick={() => (toast = null)}><Icon name="x" /></button>
  </aside>
{/if}
