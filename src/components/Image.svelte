<script lang="ts">
  import Icon from "./Icon.svelte";

  let {
    src,
    alt,
    class: className = "",
  }: {
    src: string | null;
    alt: string;
    class?: string;
  } = $props();

  let source = $derived(src);
</script>

{#if source}
  {#key source}
    <img
      src={source}
      {alt}
      class={className}
      loading="lazy"
      decoding="async"
      onerror={(event) => {
        if (event.currentTarget.getAttribute("src") === src) source = null;
      }}
    />
  {/key}
{:else}
  <span
    role="img"
    aria-label={alt || undefined}
    aria-hidden={!alt}
    class={`grid place-items-center bg-linear-to-br from-rose-100 to-neutral-200 text-rose-400 dark:from-rose-950 dark:to-neutral-800 ${className}`}
  >
    <Icon name="moon" size={30} />
  </span>
{/if}
