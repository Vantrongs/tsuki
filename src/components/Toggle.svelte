<script lang="ts">
  let {
    label,
    checked,
    onChange,
  }: {
    label: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
  } = $props();
</script>

<button
  type="button"
  role="switch"
  aria-checked={checked}
  class="group flex w-full items-center justify-between gap-4 py-4 text-left hover:text-rose-700 dark:hover:text-rose-300"
  onclick={() => onChange(!checked)}
>
  {label}
  <span
    class="flex h-6 w-11 shrink-0 items-center rounded-full bg-neutral-300 px-1 transition-colors group-aria-checked:bg-rose-600 dark:bg-neutral-700 dark:group-aria-checked:bg-rose-600"
  >
    <span
      class="size-4 rounded-full bg-white shadow-sm transition-transform group-aria-checked:translate-x-5"
    ></span>
  </span>
</button>
