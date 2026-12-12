import type Hls from "hls.js";
import { getEpisodeProgress } from "@/lib/db";
import { normalizeError } from "@/lib/errors";
import { resolveFromPlugin } from "@/lib/plugins/runtime";
import { historyStore } from "@/stores/history.svelte";
import { settingsStore } from "@/stores/settings.svelte";
import type { AnimeSummary } from "@/types/anime";
import type {
  InstalledPluginRecord,
  PlaybackOption,
  PlaybackSource,
  SubtitleTrack,
} from "@/types/plugin";
import {
  ProgressWriter,
  VideoProgressGate,
  videoProgressEvents,
  EmbedProgressGate,
  awaitPendingProgressWrites,
  type Progress,
} from "./progress";
import type { EmbedCommand, EmbedEvent } from "./embed-bridge";
import { isPlayableVideo, matchingSubtitles, pickBestTorrentFile } from "./filename-match";
import { toVttTrackUrl } from "./subtitles";
import { WebtorClient, type WebtorConfig, type WebtorFileItem } from "./webtor";

type Playable = Extract<PlaybackSource, { kind: "hls" | "mp4" | "embed" }>;
interface Torrent extends WebtorConfig {
  client: WebtorClient;
  resourceId: string;
  files: WebtorFileItem[];
}
interface Media {
  source: Playable;
  signal: AbortSignal;
}

function directOption(input: string): PlaybackOption {
  const url = URL.parse(input.trim());
  if (url?.protocol === "magnet:" && url.searchParams.get("xt")) {
    return { id: "magnet", label: "Direct magnet", source: { kind: "magnet", uri: url.href } };
  }
  if (url && ["https:", "http:"].includes(url.protocol) && /\.(m3u8|mp4)$/i.test(url.pathname)) {
    const kind = /\.m3u8$/i.test(url.pathname) ? "hls" : "mp4";
    return { id: kind, label: "Direct " + kind.toUpperCase(), source: { kind, url: url.href } };
  }
  throw new Error("Paste a magnet link or a full .m3u8 or .mp4 URL.");
}

let sessionId = 0;

export class PlayerSession {
  options = $state.raw<PlaybackOption[]>([]);
  option = $state.raw<PlaybackOption | null>(null);
  videos = $state.raw<WebtorFileItem[]>([]);
  file = $state.raw<WebtorFileItem | null>(null);
  pickerOpen = $state(false);
  media = $state.raw<Media | null>(null);
  loading = $state("");
  error = $state("");
  subtitleError = $state("");
  tracks = $state.raw<SubtitleTrack[]>([]);
  hls = $state.raw<Hls | null>(null);
  levels = $state.raw<string[]>([]);
  audio = $state.raw<string[]>([]);
  subtitles = $state.raw<string[]>([]);
  level = $state(-1);
  audioIndex = $state(-1);
  subtitleIndex = $state(-1);

  #id = 0;
  #controller?: AbortController;
  #torrent?: Torrent;
  #fileHint?: string;
  #video?: HTMLVideoElement;
  #trackUrls = new Map<string, string>();
  #writer?: ProgressWriter;
  #videoGate?: VideoProgressGate;
  #embedGate?: EmbedProgressGate;

  constructor(
    public anime: AnimeSummary,
    readonly episode: number,
    readonly plugin: InstalledPluginRecord | null,
    readonly onProgress?: (progress: Progress) => void,
    readonly onEpisodeChange?: (episode: number) => void,
  ) {}

  #stopPlayback() {
    this.#controller?.abort();
    this.#controller = undefined;
    const video = this.#video;
    if (video) this.#videoGate?.sampleBeforeStop(video);
    this.#writer?.dispose();
    this.#writer = this.#videoGate = this.#embedGate = undefined;
    this.#id = ++sessionId;
    this.hls?.destroy();
    this.hls = null;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      for (const track of video.querySelectorAll("track")) track.remove();
      video.load();
      this.#video = undefined;
    }
    this.media = null;
    this.levels = this.audio = this.subtitles = [];
    this.level = this.audioIndex = this.subtitleIndex = -1;
    for (const [source, url] of this.#trackUrls) {
      if (source !== url) URL.revokeObjectURL(url);
    }
    this.#trackUrls.clear();
    this.tracks = [];
    this.error = this.subtitleError = this.loading = "";
  }

  dispose() {
    this.#stopPlayback();
    this.#torrent = undefined;
    this.file = null;
    this.option = null;
    this.videos = [];
    this.pickerOpen = false;
  }

  #start(task: (signal: AbortSignal) => Promise<void>) {
    this.dispose();
    const id = this.#id;
    this.#controller = new AbortController();
    const { signal } = this.#controller;
    void task(signal).catch((error) => {
      if (this.#id === id) this.#fail(normalizeError(error).message);
    });
  }

  #fail(message: string) {
    this.#stopPlayback();
    this.error = message.trim() || "Playback failed.";
  }

  retry(input: string, preferredEmbedId: string | null) {
    const option = this.option;
    if (this.file) this.chooseFile(this.file);
    else if (option && (this.plugin || this.#torrent || this.#fileHint))
      this.#start((signal) => this.#open(option, signal, this.#fileHint));
    else if (!this.plugin) this.direct(input);
    else this.resolve(preferredEmbedId);
  }

  resolve(preferredEmbedId: string | null) {
    const plugin = this.plugin;
    if (!plugin) return;
    this.#fileHint = undefined;
    this.options = [];
    this.#start(async (signal) => {
      this.loading = "Finding releases…";
      const { id, idMal, titles } = this.anime;
      const options = await resolveFromPlugin(
        plugin,
        {
          catalog: { anilistId: id, malId: idMal, titles: [...titles] },
          episode: this.episode,
        },
        signal,
      );
      signal.throwIfAborted();
      if (!options.length)
        throw new Error("No releases found for this episode. Try another source.");
      this.options = options;
      const preferred =
        preferredEmbedId &&
        options.find((option) => option.id === preferredEmbedId && option.source.kind === "embed");
      await this.#open(preferred || options[0], signal);
    });
  }

  direct(input: string) {
    this.#fileHint = undefined;
    this.#start(async (signal) => this.#open(directOption(input), signal));
  }

  select(option: PlaybackOption) {
    this.#fileHint = undefined;
    this.#start((signal) => this.#open(option, signal));
  }

  chooseFile(file: WebtorFileItem) {
    const torrent = this.#torrent;
    const option = this.option;
    if (!torrent || !option) return;
    this.#fileHint = file.path;
    const { webtorBaseUrl, webtorApiKey } = settingsStore.settings;
    if (webtorBaseUrl !== torrent.baseUrl || webtorApiKey !== torrent.apiKey) {
      this.#start((signal) => this.#open(option, signal, this.#fileHint));
      return;
    }
    if (this.file === file && !this.error) {
      this.pickerOpen = false;
      return;
    }
    this.#start((signal) => {
      this.option = option;
      return this.#openFile(torrent, file, signal);
    });
  }

  async #open(option: PlaybackOption, signal: AbortSignal, fileHint?: string) {
    this.option = option;
    const { source } = option;
    if (source.kind !== "magnet" && source.kind !== "torrent") {
      return this.#play(source, signal);
    }
    this.loading = "Loading torrent files…";
    const { webtorBaseUrl, webtorApiKey } = settingsStore.settings;
    const config = { baseUrl: webtorBaseUrl, apiKey: webtorApiKey };
    const client = new WebtorClient(config);
    const { resourceId } = await client.createResource(source, signal);
    signal.throwIfAborted();
    const files = await client.listResourceFiles(resourceId, signal);
    signal.throwIfAborted();
    const file = pickBestTorrentFile(files, this.episode, fileHint ?? source.fileHint);
    await this.#openFile({ ...config, client, resourceId, files }, file, signal);
  }

  async #openFile(torrent: Torrent, file: WebtorFileItem | null, signal: AbortSignal) {
    this.#torrent = torrent;
    this.videos = torrent.files.filter(isPlayableVideo);
    if (!this.videos.length) throw new Error("No video files in this torrent.");
    if (!file) {
      this.loading = "";
      this.pickerOpen = true;
      return;
    }
    this.file = file;
    this.loading = "Preparing stream…";
    const { client, resourceId } = torrent;
    const stream = await client.exportFileStream(resourceId, file.id, signal);
    signal.throwIfAborted();
    await this.#play({ kind: "hls", ...stream }, signal);
    signal.throwIfAborted();
    for (const sub of matchingSubtitles(torrent.files, file, stream.subtitles)) {
      await this.#addTrack(sub.name, client.exportSubtitle(resourceId, sub, signal), signal);
    }
  }

  async #addTrack(
    label: string,
    input: SubtitleTrack | Promise<SubtitleTrack>,
    signal: AbortSignal,
  ) {
    try {
      const track = await input;
      signal.throwIfAborted();
      if (this.#trackUrls.has(track.url)) return;
      const url = await toVttTrackUrl(track, signal);
      if (signal.aborted && url !== track.url) URL.revokeObjectURL(url);
      signal.throwIfAborted();
      this.#trackUrls.set(track.url, url);
      this.tracks = [...this.tracks, { ...track, format: "vtt", url }];
    } catch (error) {
      signal.throwIfAborted();
      this.subtitleError =
        "Could not load subtitles for " + label + ". " + normalizeError(error).message;
    }
  }

  async #play(source: Playable, signal: AbortSignal) {
    this.loading = "Loading playback position…";
    await awaitPendingProgressWrites(signal);
    signal.throwIfAborted();
    const saved = await getEpisodeProgress(this.anime.id, this.episode);
    signal.throwIfAborted();
    const resumeAt = saved && !saved.completed && saved.positionSec > 5 ? saved.positionSec : 0;
    const writer = new ProgressWriter(
      () => this.anime,
      {
        episode: this.episode,
        pluginId: this.plugin?.id ?? null,
        optionLabel: this.option?.label ?? null,
      },
      (anime, progress, recordedAt) => historyStore.recordProgress(anime, progress, recordedAt),
      this.onProgress,
      (message) => {
        historyStore.saveError = message;
      },
    );
    this.#writer = writer;
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) writer.flush();
      },
      { signal },
    );
    if (source.kind === "embed")
      this.#embedGate = new EmbedProgressGate(writer, resumeAt, source.bridge);
    else this.#videoGate = new VideoProgressGate(writer, resumeAt);
    this.media = { source, signal };
    this.loading = "";
    if (source.kind === "embed") return;
    for (const track of source.subtitles ?? []) {
      await this.#addTrack(track.label, track, signal);
    }
  }

  embedEvent(event: EmbedEvent, send: (command: EmbedCommand) => void, signal: AbortSignal) {
    if (signal.aborted) return;
    switch (event.type) {
      case "episode":
        if (event.episode !== this.episode && this.onEpisodeChange) {
          this.dispose();
          this.onEpisodeChange(event.episode);
        }
        break;
      case "error":
        this.#fail(event.message);
        break;
      default:
        this.#embedGate?.handle(event, send);
    }
  }

  attach(video: HTMLVideoElement, media: Media) {
    const { signal, source } = media;
    const gate = this.#videoGate;
    if (signal.aborted || source.kind === "embed" || !gate) return;
    this.#video = video;
    for (const name of videoProgressEvents) {
      video.addEventListener(name, () => gate.handle(name, video), { signal });
    }
    video.addEventListener(
      "error",
      () => {
        this.#fail(
          "Video failed to load. Check the URL, codec and CORS permissions or try another release.",
        );
      },
      { signal },
    );
    if (source.kind === "mp4") {
      video.src = source.url;
    } else {
      void this.#attachHls(video, source.url, signal, gate).catch((error) => {
        if (!signal.aborted) this.#fail(normalizeError(error).message);
      });
    }
  }

  async #attachHls(
    video: HTMLVideoElement,
    url: string,
    signal: AbortSignal,
    gate: VideoProgressGate,
  ) {
    const { default: Hls } = await import("hls.js");
    signal.throwIfAborted();
    if (!Hls.isSupported()) {
      if (!video.canPlayType("application/vnd.apple.mpegurl"))
        throw new Error("HLS is unavailable in this browser. Try a direct MP4 release.");
      video.src = url;
      return;
    }
    const hls = new Hls();
    this.hls = hls;
    const refresh = () => {
      if (signal.aborted) return;
      this.levels = hls.levels.map(
        (level) =>
          (level.height ? level.height + "p · " : "") + Math.round(level.bitrate / 1000) + " kbps",
      );
      this.audio = hls.audioTracks.map((track) => track.name || track.lang || "Audio");
      this.subtitles = hls.subtitleTracks.map((track) => track.name || track.lang || "Subtitles");
      this.level = hls.manualLevel;
      this.audioIndex = hls.audioTrack;
      this.subtitleIndex = hls.subtitleTrack;
    };
    const events = Hls.Events;
    const onStartup = () => {
      if (signal.aborted || !hls.hasEnoughToStart) return;
      hls.off(events.FRAG_BUFFERED, onStartup);
      // hls.js sets currentTime synchronously before the browser dispatches seeking.
      if (video.paused && video.seeking) gate.expectStartupSeek(video.currentTime);
    };
    hls.on(events.FRAG_BUFFERED, onStartup);
    hls.on(events.MANIFEST_PARSED, refresh);
    hls.on(events.LEVELS_UPDATED, refresh);
    hls.on(events.LEVEL_SWITCHED, refresh);
    hls.on(events.AUDIO_TRACKS_UPDATED, refresh);
    hls.on(events.AUDIO_TRACK_SWITCHED, refresh);
    hls.on(events.SUBTITLE_TRACKS_UPDATED, refresh);
    hls.on(events.SUBTITLE_TRACK_SWITCH, refresh);
    hls.on(events.ERROR, (_, data) => {
      if (data.fatal && !signal.aborted) {
        this.#fail(
          "HLS playback failed (" +
            data.details +
            "). Check CORS on the playlist and segments or retry.",
        );
      }
    });
    hls.attachMedia(video);
    hls.loadSource(url);
  }
}
