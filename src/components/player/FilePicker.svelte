<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import { extractEpisodeNumberFromFilename } from "@/lib/player/filename-match";
  import type { WebtorFileItem } from "@/lib/player/webtor";

  let {
    files,
    selected,
    onSelect,
    onClose,
  }: {
    files: WebtorFileItem[];
    selected: WebtorFileItem | null;
    onSelect: (file: WebtorFileItem) => void;
    onClose: () => void;
  } = $props();

  let dialog = $state<HTMLDialogElement>();
  $effect(() => {
    const node = dialog;
    node?.showModal();
    return () => node?.close();
  });

  function fileSize(bytes: number) {
    if (!bytes) return "Size unknown";
    const units = ["B", "KiB", "MiB", "GiB", "TiB"];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
      bytes /= 1024;
      unit++;
    }
    return bytes.toFixed(unit > 0 ? 1 : 0) + " " + units[unit];
  }
</script>

<dialog
  bind:this={dialog}
  aria-label="Torrent files"
  onclose={onClose}
  class="m-auto max-h-[80dvh] w-[min(94vw,42rem)] rounded-2xl bg-white text-neutral-900 shadow-xl backdrop:bg-black/60 dark:bg-neutral-900 dark:text-neutral-100"
>
  <div class="sticky top-0 flex items-center justify-between bg-inherit px-5 py-4">
    <h2 class="text-lg font-semibold">Choose a video file</h2>
    <button class="rounded p-2" aria-label="Close file picker" onclick={() => dialog?.close()}>
      <Icon name="x" />
    </button>
  </div>
  <div class="space-y-1 px-3 pb-3">
    {#each files as file (file.id)}
      {@const episode = extractEpisodeNumberFromFilename(file.path)}
      <button
        aria-pressed={file.id === selected?.id}
        class="flex w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-neutral-100 aria-pressed:bg-rose-50 dark:hover:bg-neutral-800 dark:aria-pressed:bg-rose-950"
        onclick={() => onSelect(file)}
      >
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium wrap-anywhere">{file.path}</span>
          <span class="mt-1 flex items-center gap-2 text-xs">
            {#if episode !== null}
              <span class="rounded bg-neutral-200 px-2 py-0.5 dark:bg-neutral-700"
                >Ep. {episode}</span
              >
            {/if}
            <span class="opacity-70">{fileSize(file.size)}</span>
          </span>
        </span>
        {#if file.id === selected?.id}<Icon name="check" class="shrink-0 text-rose-500" />{/if}
      </button>
    {/each}
  </div>
</dialog>
