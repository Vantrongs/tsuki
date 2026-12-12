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
import type { EpisodeProgress } from "@/types/storage";
import type { EmbedEvent } from "./embed-bridge";
import { isVideoFile, matchingSubtitles, pickBestTorrentFile } from "./filename-match";
import { WebtorClient, type WebtorFileItem } from "./webtor";

type Progress = Pick<EpisodeProgress, "positionSec" | "durationSec" | "completed">;
type Playable = Extract<PlaybackSource, { kind: "hls" | "mp4" | "embed" }>;
interface Torrent {
  client: WebtorClient;
  resourceId: string;
  files: WebtorFileItem[];
}
interface Media {
  source: Playable;
  resumeAt: number;
  signal: AbortSignal;
}

const saveIntervalMs = 10_000;
const completionRatio = 0.9;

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
  #video?: HTMLVideoElement;
  #position: number | null = null;
  #duration: number | null = null;
  #ended = false;
  #saved?: Progress;
  #lastSave = 0;

  constructor(
    readonly anime: AnimeSummary,
    readonly episode: number,
    readonly plugin: InstalledPluginRecord | null,
    readonly onProgress?: (progress: Progress) => void,
    readonly onEpisodeChange?: (episode: number) => void,
  ) {}

  #stopPlayback() {
    this.#id = ++sessionId;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#flush();
    this.hls?.destroy();
    this.hls = null;
    const video = this.#video;
    if (video) {
      video.pause();
      video.removeAttribute("src");
      for (const track of video.querySelectorAll("track")) track.remove();
      video.load();
      this.#video = undefined;
    }
    this.#position = this.#duration = null;
    this.#ended = false;
    this.#saved = undefined;
    this.media = null;
    this.levels = this.audio = this.subtitles = [];
    this.level = this.audioIndex = this.subtitleIndex = -1;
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
    this.#lastSave = performance.now();
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) this.#flush();
      },
      { signal },
    );
    void task(signal).catch((error) => {
      if (this.#id === id) this.#fail(normalizeError(error).message);
    });
  }

  #fail(message: string) {
    this.#stopPlayback();
    this.error = message;
  }

  retry(input: string) {
    if (this.file) this.chooseFile(this.file);
    else if (!this.plugin) this.direct(input);
    else if (this.option) this.select(this.option);
    else this.resolve();
  }

  resolve() {
    const plugin = this.plugin;
    if (!plugin) return;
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
      await this.#open(options[0], signal);
    });
  }

  direct(input: string) {
    this.#start(async (signal) => this.#open(directOption(input), signal));
  }

  select(option: PlaybackOption) {
    this.#start((signal) => this.#open(option, signal));
  }

  chooseFile(file: WebtorFileItem) {
    const torrent = this.#torrent;
    const option = this.option;
    if (!torrent || !option) return;
    if (this.file === file && !this.error) {
      this.pickerOpen = false;
      return;
    }
    this.#start((signal) => {
      this.option = option;
      return this.#openFile(torrent, file, signal);
    });
  }

  async #open(option: PlaybackOption, signal: AbortSignal) {
    this.option = option;
    const { source } = option;
    if (source.kind !== "magnet" && source.kind !== "torrent") {
      return this.#play(source, signal);
    }
    this.loading = "Loading torrent files…";
    const { webtorBaseUrl, webtorApiKey } = settingsStore.settings;
    const client = new WebtorClient({ baseUrl: webtorBaseUrl, apiKey: webtorApiKey });
    const { resourceId } = await client.createResource(source, signal);
    signal.throwIfAborted();
    const files = await client.listResourceFiles(resourceId, signal);
    signal.throwIfAborted();
    const file = pickBestTorrentFile(files, this.episode, source.fileHint);
    await this.#openFile({ client, resourceId, files }, file, signal);
  }

  async #openFile(torrent: Torrent, file: WebtorFileItem | null, signal: AbortSignal) {
    this.#torrent = torrent;
    this.videos = torrent.files.filter((item) => isVideoFile(item.path));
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
    for (const sub of matchingSubtitles(torrent.files, file)) {
      if (!/\.vtt$/i.test(sub.path)) continue;
      try {
        const track = await client.exportSubtitle(resourceId, sub, signal);
        signal.throwIfAborted();
        if (!this.tracks.some((item) => item.url === track.url))
          this.tracks = [...this.tracks, track];
      } catch (error) {
        signal.throwIfAborted();
        this.subtitleError = normalizeError(error).message;
      }
    }
  }

  async #play(source: Playable, signal: AbortSignal) {
    this.loading = "Loading playback position…";
    const saved = await getEpisodeProgress(this.anime.id, this.episode);
    signal.throwIfAborted();
    const resumeAt = saved && !saved.completed && saved.positionSec > 5 ? saved.positionSec : 0;
    this.tracks =
      source.kind === "embed" ? [] : (source.subtitles ?? []).filter((t) => t.format === "vtt");
    this.media = { source, resumeAt, signal };
    this.loading = "";
  }

  #flush() {
    const video = this.#video;
    if (video && video.readyState >= 1 && Number.isFinite(video.currentTime)) {
      this.#position = video.currentTime;
      if (Number.isFinite(video.duration)) this.#duration = video.duration;
    }
    const positionSec = this.#position;
    const durationSec = this.#duration;
    if (positionSec === null || (!positionSec && !this.#saved && !this.#ended)) return;
    const completed =
      this.#ended || (!!durationSec && positionSec / durationSec >= completionRatio);
    const previous = this.#saved;
    if (
      previous &&
      previous.positionSec === positionSec &&
      previous.durationSec === durationSec &&
      previous.completed === completed
    )
      return;
    const progress = { positionSec, durationSec, completed };
    this.#lastSave = performance.now();
    this.#saved = progress;
    void historyStore.recordProgress(this.anime, {
      episode: this.episode,
      pluginId: this.plugin?.id ?? null,
      optionLabel: this.option?.label ?? null,
      ...progress,
    });
    this.onProgress?.(progress);
  }

  #update(position: number, duration: number | undefined, immediate: boolean, ended = false) {
    this.#position = position;
    if (duration !== undefined && Number.isFinite(duration)) this.#duration = duration;
    this.#ended = ended;
    if (immediate || performance.now() - this.#lastSave >= saveIntervalMs) this.#flush();
  }

  embedEvent(event: EmbedEvent, signal: AbortSignal) {
    if (signal.aborted) return;
    switch (event.type) {
      case "time":
        if (event.durationSec !== undefined) this.#duration = event.durationSec;
        if (event.positionSec !== undefined)
          this.#update(event.positionSec, this.#duration ?? undefined, false);
        break;
      case "pause":
        this.#flush();
        break;
      case "ended":
        this.#update(this.#duration ?? this.#position ?? 0, undefined, true, true);
        break;
      case "episode":
        if (event.episode !== this.episode && this.onEpisodeChange) {
          this.dispose();
          this.onEpisodeChange(event.episode);
        }
        break;
      case "error":
        this.#fail(event.message);
    }
  }

  attach(video: HTMLVideoElement, media: Media) {
    const { source, resumeAt, signal } = media;
    if (signal.aborted || source.kind === "embed") return;
    this.#video = video;
    video.addEventListener(
      "loadedmetadata",
      () => {
        if (resumeAt) video.currentTime = resumeAt;
      },
      { signal, once: true },
    );
    const update = (event: Event) => {
      if (video.readyState >= 1 && Number.isFinite(video.currentTime)) {
        const ended = event.type === "ended" || video.ended;
        this.#update(video.currentTime, video.duration, event.type !== "timeupdate", ended);
      }
    };
    for (const name of ["timeupdate", "pause", "ended", "seeked"]) {
      video.addEventListener(name, update, { signal });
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
    if (source.kind === "mp4" || video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = source.url;
    } else {
      void this.#attachHls(video, source.url, signal).catch((error) => {
        if (!signal.aborted) this.#fail(normalizeError(error).message);
      });
    }
  }

  async #attachHls(video: HTMLVideoElement, url: string, signal: AbortSignal) {
    const { default: Hls } = await import("hls.js");
    signal.throwIfAborted();
    if (!Hls.isSupported())
      throw new Error("HLS is unavailable in this browser. Try a direct MP4 release.");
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
