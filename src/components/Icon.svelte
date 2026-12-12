<script module lang="ts">
  const paths = {
    "arrow-left": "M20 12H4m7-7-7 7 7 7",
    blocks: "M3 3h7v7H3zM3 14h7v7H3zM14 14h7v7h-7zM17.5 2l4.5 4.5-4.5 4.5L13 6.5z",
    "chevron-left": "m15 5-7 7 7 7",
    "chevron-right": "m9 5 7 7-7 7",
    "circle-alert": "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 7v6m0 4h.01",
    eye: "M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
    "eye-off": "M3 3l18 18M6 7q-2 2-4 5 6 10 15 6M10 5q7-2 12 7l-3 4M9 10a3 3 0 0 0 5 4",
    "external-link": "M14 3h7v7m0-7L10 14M9 5H4v15h15v-5",
    info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6m0-10h.01",
    play: "M6 3l14 9-14 9Z",
    pause: "M6 4h4v16H6zM14 4h4v16h-4z",
    plus: "M4 12h16M12 4v16",
    refresh: "M21 4v6h-6m6 0a9 9 0 1 0-1 7",
    search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6",
    settings:
      "M3 6h9m4 0h5M3 12h3m4 0h11M3 18h11m4 0h3M16 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M10 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
    trash: "M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7",
    x: "M6 6l12 12M6 18 18 6",
    check: "m4 12 5 5L20 6",
    loader: "M21 12a9 9 0 1 1-9-9",
    subtitles: "M2 4h20v16H2zM6 12h2m4 0h6M6 16h6m4 0h2",
    volume: "M3 9h4l5-5v16l-5-5H3zM16 9q3 3 0 6m3-9q6 6 0 12",
    maximize: "M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6",
    moon: "M21 13A9 9 0 1 1 11 3a8 8 0 0 0 10 10Z",
    sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  };
  export type IconName = keyof typeof paths;
</script>

<script lang="ts">
  let {
    name,
    size = 20,
    class: className,
  }: { name: IconName; size?: number; class?: string } = $props();
</script>

<svg
  aria-hidden="true"
  class={className}
  width={size}
  height={size}
  viewBox="0 0 24 24"
  stroke="currentColor"
  fill="none"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
>
  <path d={paths[name]} />
</svg>
