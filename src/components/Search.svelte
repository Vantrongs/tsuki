<script lang="ts">
  import Icon from "./Icon.svelte";

  let { value = $bindable("") }: { value?: string } = $props();
  let input: HTMLInputElement;

  function shortcut(event: KeyboardEvent) {
    if (
      event.target === document.body &&
      (event.key === "/" || event.key === "Enter") &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.shiftKey &&
      !event.defaultPrevented &&
      !event.isComposing
    ) {
      event.preventDefault();
      input.focus();
    }
  }
</script>

<svelte:window onkeydown={shortcut} />

<div
  class="flex items-center gap-3 rounded-2xl border border-neutral-300 bg-white px-4 shadow-sm focus-within:border-rose-500 focus-within:ring-2 focus-within:ring-rose-500/20 dark:border-neutral-700 dark:bg-neutral-900"
>
  <Icon name="search" class="shrink-0 text-neutral-500" />
  <input
    bind:this={input}
    bind:value
    type="text"
    inputmode="search"
    aria-label="Search anime"
    aria-keyshortcuts="/ Enter"
    placeholder="Search by title or ID"
    class="min-w-0 flex-1 py-4 outline-none focus-visible:outline-none"
    onkeydown={(event) => {
      if (event.key === "Escape" && !event.isComposing) input.blur();
    }}
  />
  {#if value}
    <button
      type="button"
      aria-label="Clear search"
      class="rounded-md p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      onclick={() => {
        value = "";
        input.focus();
      }}
    >
      <Icon name="x" size={18} />
    </button>
  {:else}
    <kbd
      class="hidden rounded-md border border-neutral-200 px-2 py-0.5 text-sm text-neutral-500 sm:block dark:border-neutral-700"
      >/</kbd
    >
  {/if}
</div>
