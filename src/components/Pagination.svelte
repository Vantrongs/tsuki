<script lang="ts">
  import { MediaQuery } from "svelte/reactivity";
  import { getPaginationEntries } from "@/lib/pagination";
  import Icon from "./Icon.svelte";

  let {
    page,
    totalPages,
    onPageChange,
  }: {
    page: number;
    totalPages: number;
    onPageChange: (page: number) => void;
  } = $props();

  const wide = new MediaQuery("(min-width: 640px)");
  const entries = $derived(getPaginationEntries(page, totalPages, wide.current ? 2 : 0));
  const button =
    "grid min-h-9 min-w-8 place-items-center rounded-lg px-1 hover:bg-neutral-100 disabled:opacity-40 sm:min-w-10 dark:hover:bg-neutral-800";

  function navigate(event: KeyboardEvent) {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest("input, textarea, select")))
    )
      return;
    const target =
      event.key === "ArrowLeft" ? page - 1 : event.key === "ArrowRight" ? page + 1 : null;
    if (target !== null && target >= 1 && target <= totalPages) {
      event.preventDefault();
      onPageChange(target);
    }
  }
</script>

<svelte:window onkeydown={navigate} />

{#if totalPages > 1}
  <nav
    aria-label="History pages"
    class="mt-8 flex flex-wrap items-center justify-center gap-1 text-sm tabular-nums"
  >
    <button
      type="button"
      class={button}
      aria-label="Previous page"
      disabled={page <= 1}
      onclick={() => onPageChange(page - 1)}
    >
      <Icon name="chevron-left" />
    </button>
    {#each entries as entry, index (entry === "dots" ? "gap" + index : entry)}
      {#if entry === "dots"}
        <span aria-hidden="true" class="px-1 text-neutral-500">…</span>
      {:else}
        <button
          type="button"
          class={`${button} aria-[current=page]:bg-rose-700 aria-[current=page]:text-white`}
          aria-label={`Page ${entry}`}
          aria-current={page === entry ? "page" : undefined}
          onclick={() => onPageChange(entry)}>{entry}</button
        >
      {/if}
    {/each}
    <button
      type="button"
      class={button}
      aria-label="Next page"
      disabled={page >= totalPages}
      onclick={() => onPageChange(page + 1)}
    >
      <Icon name="chevron-right" />
    </button>
  </nav>
{/if}
