<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "@/components/Icon.svelte";
  import { PlayerSession } from "@/lib/player/session.svelte";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import type { AnimeDetail, AnimeSummary } from "@/types/anime";
  import type { InstalledPluginRecord, PlaybackOption } from "@/types/plugin";
  import EmbedHost from "./EmbedHost.svelte";
  import FilePicker from "./FilePicker.svelte";

  let {
    anime,
    episode,
    onEpisodeChange,
    onProgress,
  }: {
    anime: AnimeDetail | AnimeSummary;
    episode: number;
    onEpisodeChange?: (episode: number) => void;
    onProgress?: (progress: {
      positionSec: number;
      durationSec: number | null;
      completed: boolean;
    }) => void;
  } = $props();

  let pluginId = $state<string | null>(null);
  let input = $state("");
  let session = $state.raw<PlayerSession>();
  const animeId = $derived(anime.id);
  const plugins = $derived(pluginsStore.enabledPlugins);
  const selected = $derived(
    plugins.find((plugin) => plugin.id === pluginId && !missingMal(plugin)) ?? null,
  );
  const sourceId = $derived(selected?.id);
  const version = $derived(selected?.manifest.version);
  const entry = $derived(selected?.manifest.entry);
  const bundle = $derived(selected?.bundleCode);
  const settings = $derived(JSON.stringify(selected?.settings ?? null));
  const title = $derived(anime.title + " · Episode " + episode);
  const tab =
    "rounded-lg px-3 py-2 font-medium hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-60 aria-pressed:bg-rose-100 aria-pressed:text-rose-800 dark:hover:bg-neutral-800 dark:aria-pressed:bg-rose-950 dark:aria-pressed:text-rose-200";
  const field =
    "min-w-0 max-w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900";
  const action =
    "inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-rose-700 px-4 py-2 font-semibold text-white hover:bg-rose-800";

  function missingMal({ id, manifest }: InstalledPluginRecord) {
    return (
      anime.idMal === null &&
      (id === "kodik" || ("requiresMal" in manifest && manifest.requiresMal === true))
    );
  }

  function optionLabel(option: PlaybackOption) {
    return [
      option.label,
      option.quality,
      option.language,
      option.seeders === undefined ? null : option.seeders + " seeders",
    ]
      .filter(Boolean)
      .join(" · ");
  }

  $effect.pre(() => {
    // Cross-tab hydration replaces records even when the active source is unchanged.
    void animeId;
    void episode;
    void sourceId;
    void version;
    void entry;
    void bundle;
    void settings;
    const current = untrack(
      () => new PlayerSession(anime, episode, selected, onProgress, onEpisodeChange),
    );
    session = current;
    untrack(() => current.resolve());
    return () => current.dispose();
  });

  $effect.pre(() => {
    if (session) session.anime = anime;
  });
</script>

<section aria-label="Episode player" class="min-w-0 space-y-3 text-sm">
  <div role="group" aria-label="Playback source" class="flex flex-wrap gap-1">
    {#each plugins as plugin (plugin.id)}
      {@const unavailable = missingMal(plugin)}
      <button
        type="button"
        class={tab}
        aria-pressed={selected === plugin}
        disabled={unavailable}
        onclick={() => (pluginId = plugin.id)}
      >
        {plugin.manifest.name}
        {#if unavailable}
          <span class="ml-1 rounded bg-neutral-200 px-1.5 py-0.5 text-xs dark:bg-neutral-700"
            >Needs MAL ID</span
          >
        {/if}
      </button>
    {/each}
    <button type="button" class={tab} aria-pressed={!selected} onclick={() => (pluginId = null)}>
      Direct Magnet / Stream
    </button>
  </div>

  {#if session}
    {@const player = session}
    {#if !selected}
      <form
        class="flex flex-wrap gap-2"
        onsubmit={(event) => {
          event.preventDefault();
          player.direct(input);
        }}
      >
        <input
          class={field + " flex-1 basis-52 text-base"}
          aria-label="Magnet or stream URL"
          placeholder="magnet:?xt=… or https://…/video.m3u8 or .mp4"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          required
          bind:value={input}
        />
        <button class={action} type="submit"><Icon name="play" size={16} /> Load stream</button>
      </form>
    {:else if player.options.length}
      <label class="flex items-center gap-3">
        Release
        <select
          class={field + " flex-1"}
          value={player.option?.id ?? ""}
          onchange={(event) => {
            const option = player.options.find((item) => item.id === event.currentTarget.value);
            if (option) player.select(option);
          }}
        >
          {#if !player.option}<option value="" disabled>Choose a release</option>{/if}
          {#each player.options as option (option.id)}
            <option value={option.id}>{optionLabel(option)}</option>
          {/each}
        </select>
      </label>
    {/if}

    {#if player.videos.length > 1}
      <div class="flex items-center gap-3">
        <button
          type="button"
          class={field + " shrink-0"}
          onclick={() => (player.pickerOpen = true)}
        >
          Choose file ({player.videos.length})
        </button>
        <span class="truncate" title={player.file?.path}
          >{player.file?.name ?? "Select the episode to play"}</span
        >
      </div>
      {#if player.pickerOpen}
        <FilePicker
          files={player.videos}
          selected={player.file}
          onSelect={(file) => player.chooseFile(file)}
          onClose={() => (player.pickerOpen = false)}
        />
      {/if}
    {/if}

    {#if player.error}
      <div
        role="alert"
        class="space-y-3 rounded-xl bg-rose-50 p-4 text-rose-900 dark:bg-rose-950 dark:text-rose-100"
      >
        <p class="wrap-anywhere">{player.error}</p>
        <div class="flex flex-wrap items-center gap-4">
          <button type="button" class={action} onclick={() => player.retry(input)}>
            <Icon name="refresh" size={16} /> Retry
          </button>
          <a class="underline" href="#/settings">Webtor settings</a>
        </div>
      </div>
    {:else if player.loading}
      <p role="status" class="flex items-center gap-2 py-4">
        <Icon name="loader" class="animate-spin" />
        {player.loading}
      </p>
    {:else if player.media}
      {@const media = player.media}
      {#key media}
        {#if media.source.kind === "embed"}
          <EmbedHost
            {title}
            url={media.source.url}
            bridge={media.source.bridge}
            resumeAt={media.resumeAt}
            signal={media.signal}
            onEvent={(event) => player.embedEvent(event, media.signal)}
          />
        {:else}
          <!-- svelte-ignore a11y_media_has_caption (Tracks come from the selected release and HLS manifest.) -->
          <video
            {@attach (video) => player.attach(video, media)}
            class="aspect-video w-full rounded-xl bg-black"
            controls
            playsinline
            preload="metadata"
            aria-label={title}
            crossorigin={player.file ||
            media.source.subtitles?.some((track) => track.format === "vtt")
              ? "anonymous"
              : undefined}
          >
            {#each player.tracks as track}
              <track
                kind="subtitles"
                src={track.url}
                srclang={track.language}
                label={track.label}
                onerror={() => {
                  if (!media.signal.aborted)
                    player.subtitleError =
                      "Could not load subtitles for " +
                      track.label +
                      ". Check CORS and WebVTT format.";
                }}
              />
            {/each}
          </video>
          {#if player.subtitleError}<p role="alert">{player.subtitleError}</p>{/if}
          {#if player.hls}
            {@const hls = player.hls}
            <div class="flex flex-wrap gap-3">
              {#if player.levels.length > 1}
                <label class="flex min-w-0 items-center gap-2"
                  >Quality
                  <select
                    class={field}
                    value={player.level}
                    onchange={(event) => (hls.currentLevel = Number(event.currentTarget.value))}
                  >
                    <option value={-1}>Auto</option>
                    {#each player.levels as label, i}<option value={i}>{label}</option>{/each}
                  </select>
                </label>
              {/if}
              {#if player.audio.length}
                <label class="flex min-w-0 items-center gap-2"
                  >Audio
                  <select
                    class={field}
                    value={player.audioIndex}
                    onchange={(event) => (hls.audioTrack = Number(event.currentTarget.value))}
                  >
                    {#each player.audio as label, i}<option value={i}>{label}</option>{/each}
                  </select>
                </label>
              {/if}
              {#if player.subtitles.length}
                <label class="flex min-w-0 items-center gap-2"
                  >Subtitles
                  <select
                    class={field}
                    value={player.subtitleIndex}
                    onchange={(event) => (hls.subtitleTrack = Number(event.currentTarget.value))}
                  >
                    <option value={-1}>Off</option>
                    {#each player.subtitles as label, i}<option value={i}>{label}</option>{/each}
                  </select>
                </label>
              {/if}
            </div>
          {/if}
        {/if}
      {/key}
    {/if}
  {/if}
</section>
