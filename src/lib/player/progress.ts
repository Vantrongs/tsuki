import type { PlaybackProgress } from "@/lib/db";
import type { AnimeSummary } from "@/types/anime";
import type { EmbedCommand, EmbedEvent, EmbedSource } from "./embed-bridge";

export type Progress = Pick<PlaybackProgress, "positionSec" | "durationSec" | "completed"> & {
  recordedAt: number;
};

const saveIntervalMs = 10_000;
const completionRatio = 0.9;
const videoTolerance = 1;
const embedTolerance = 2;
const embedSeekTimeoutMs = 3_000;
const embedJitter = 0.5;

function sample(
  positionSec: number,
  durationSec: number | null,
  ended = false,
  recordedAt = Date.now(),
): Progress {
  return {
    recordedAt,
    positionSec,
    durationSec,
    completed: ended || (!!durationSec && positionSec / durationSec >= completionRatio),
  };
}

let pending = Promise.resolve();

export async function awaitPendingProgressWrites(signal?: AbortSignal): Promise<void> {
  if (!signal) return pending;
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export class ProgressWriter {
  #dirty: Progress | null = null;
  #disposed = false;
  #retrying = false;
  #draining = false;
  #flushNow = false;
  #lastSave = performance.now();

  constructor(
    private readonly anime: () => AnimeSummary,
    private readonly source: Readonly<
      Pick<PlaybackProgress, "episode" | "pluginId" | "optionLabel">
    >,
    private readonly save: (
      anime: AnimeSummary,
      progress: PlaybackProgress,
      recordedAt: number,
    ) => Promise<boolean>,
    private readonly onCommit?: (progress: Progress) => void,
    private readonly onError?: (message: string) => void,
  ) {}

  record(progress: Progress, immediate: boolean) {
    if (this.#disposed) return;
    this.#dirty = progress;
    this.#retrying = false;
    if (immediate) this.#flushNow = true;
    this.#maybeDrain();
  }

  flush() {
    if (!this.#dirty) return;
    this.#flushNow = true;
    this.#maybeDrain();
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.flush();
  }

  #takeBatch() {
    if (!this.#dirty || (!this.#flushNow && performance.now() - this.#lastSave < saveIntervalMs)) {
      return null;
    }
    const batch = this.#dirty;
    this.#dirty = null;
    this.#flushNow = false;
    this.#lastSave = performance.now();
    return batch;
  }

  #maybeDrain() {
    if (this.#draining) return;
    const first = this.#takeBatch();
    if (!first) return;
    this.#draining = true;
    // Keep the entire drain (including disposal retries) inside one slot in the queue.
    pending = pending.then(async () => {
      for (let batch: Progress | null = first; batch; batch = this.#takeBatch()) {
        try {
          const { recordedAt, ...progress } = batch;
          if (!(await this.save(this.anime(), { ...this.source, ...progress }, recordedAt)))
            continue;
        } catch (error) {
          const message = "Could not save playback progress";
          console.error(message, error);
          if (this.#dirty) continue;
          if (this.#disposed && this.#retrying) {
            this.onError?.(message + ".");
            break;
          }
          this.#retrying = true;
          this.#dirty = batch;
          if (!this.#disposed) break;
          this.#flushNow = true;
          continue;
        }
        try {
          this.onCommit?.(batch);
        } catch (error) {
          console.error("Could not display saved playback progress", error);
        }
      }
      this.#draining = false;
    });
  }
}

export const videoProgressEvents = [
  "loadedmetadata",
  "timeupdate",
  "pause",
  "ended",
  "seeking",
  "seeked",
] as const;

type Video = Pick<
  HTMLVideoElement,
  "currentTime" | "duration" | "paused" | "seeking" | "readyState"
>;
type VideoState =
  | { phase: "pending"; target: number }
  | { phase: "seeking"; target: number }
  | { phase: "ready"; lastTime: number };

export class VideoProgressGate {
  #state: VideoState;
  #seekStartedAt: number | null = null;
  #hasCommittedOrMoved = false;

  constructor(
    private readonly writer: ProgressWriter,
    resumeAt: number,
  ) {
    this.#state =
      resumeAt > 0 ? { phase: "pending", target: resumeAt } : { phase: "ready", lastTime: 0 };
  }

  expectStartupSeek(target: number) {
    if (this.#state.phase !== "ready" || this.#hasCommittedOrMoved || this.#seekStartedAt !== null)
      return;
    this.#state = { phase: "seeking", target };
  }

  handle(event: (typeof videoProgressEvents)[number], video: Video) {
    const state = this.#state;
    const time = video.currentTime;
    if (event === "seeking") {
      if (state.phase === "seeking" && Math.abs(time - state.target) > videoTolerance)
        this.#state = { phase: "ready", lastTime: time };
      if (this.#state.phase === "ready") this.#seekStartedAt = Date.now();
      return;
    }
    if (video.readyState < 1 || !Number.isFinite(time)) return;
    if (event === "loadedmetadata") {
      if (state.phase !== "pending") return;
      const target =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(state.target, video.duration)
          : state.target;
      video.currentTime = target;
      const actual = video.currentTime;
      this.#state =
        actual === time && !video.seeking
          ? { phase: "ready", lastTime: actual }
          : { phase: "seeking", target };
      return;
    }
    if (
      event === "seeked" &&
      state.phase === "seeking" &&
      Math.abs(time - state.target) <= videoTolerance
    ) {
      this.#state = { phase: "ready", lastTime: time };
      return;
    }
    if (event === "timeupdate") {
      if (
        video.paused ||
        video.seeking ||
        this.#seekStartedAt !== null ||
        state.phase === "pending"
      )
        return;
      if (
        state.phase === "seeking"
          ? Math.abs(time - state.target) <= videoTolerance
          : time === state.lastTime
      )
        return;
    }
    if (event === "pause") {
      if (state.phase !== "ready") return;
      if (time === state.lastTime || this.#seekStartedAt !== null) return this.writer.flush();
    }
    const recordedAt = this.#seekStartedAt ?? Date.now();
    this.#seekStartedAt = null;
    this.#hasCommittedOrMoved = true;
    this.#state = { phase: "ready", lastTime: time };
    this.writer.record(
      sample(
        time,
        Number.isFinite(video.duration) ? video.duration : null,
        event === "ended",
        recordedAt,
      ),
      event !== "timeupdate",
    );
  }

  sampleBeforeStop(video: Video) {
    if (this.#state.phase !== "ready") return;
    if (video.seeking || this.#seekStartedAt !== null) this.handle("seeked", video);
    else if (video.currentTime !== this.#state.lastTime) this.handle("pause", video);
  }
}

type EmbedState =
  | { phase: "awaiting-ready"; target: number }
  | { phase: "awaiting-seek"; target: number; startedAt: number }
  | { phase: "at-restored"; baseline: number; restoreTarget?: number }
  | {
      phase: "tracking";
      lastPosition: number;
      lastDuration: number | null;
      recordedAt: number;
      ended: boolean;
      flushed: boolean;
    };

export class EmbedProgressGate {
  #state: EmbedState;
  #durationSec: number | null = null;

  constructor(
    private readonly writer: ProgressWriter,
    resumeAt: number,
    private readonly bridge: EmbedSource["bridge"],
  ) {
    this.#state =
      resumeAt > 0
        ? { phase: "awaiting-ready", target: resumeAt }
        : { phase: "at-restored", baseline: 0 };
  }

  #track(lastPosition: number, ended: boolean) {
    const progress = sample(lastPosition, this.#durationSec, ended);
    this.#state = {
      phase: "tracking",
      lastPosition,
      lastDuration: this.#durationSec,
      recordedAt: progress.recordedAt,
      ended,
      flushed: ended,
    };
    this.writer.record(progress, ended);
  }

  handle(event: EmbedEvent, send: (command: EmbedCommand) => void) {
    const state = this.#state;
    if (event.type === "time" && event.durationSec !== undefined) {
      this.#durationSec = event.durationSec;
      if (state.phase === "awaiting-seek" && event.durationSec > 0) {
        state.target = Math.min(state.target, event.durationSec);
      }
      if (
        state.phase === "tracking" &&
        (event.positionSec === undefined || event.positionSec === state.lastPosition) &&
        event.durationSec !== state.lastDuration
      ) {
        state.lastDuration = event.durationSec;
        this.writer.record(
          sample(state.lastPosition, state.lastDuration, state.ended, state.recordedAt),
          state.ended || state.flushed,
        );
      }
    }
    if (event.type === "pause") {
      if (state.phase === "tracking") state.flushed = true;
      return this.writer.flush();
    }
    if (event.type === "ended") {
      const last =
        state.phase === "tracking"
          ? state.lastPosition
          : state.phase === "at-restored"
            ? state.baseline
            : 0;
      this.#track(this.#durationSec ?? last, true);
      return;
    }
    if (state.phase === "awaiting-ready") {
      const ready =
        this.bridge === "kodik"
          ? event.type === "play" || (event.type === "time" && event.positionSec !== undefined)
          : event.type === "ready";
      if (ready) {
        const target =
          this.#durationSec && this.#durationSec > 0
            ? Math.min(state.target, this.#durationSec)
            : state.target;
        this.#state = {
          phase: "awaiting-seek",
          target,
          startedAt: performance.now(),
        };
        send({ method: "seek", seconds: target });
      }
      return;
    }
    if (event.type !== "time" || event.positionSec === undefined) return;
    const position = event.positionSec;
    if (state.phase === "awaiting-seek") {
      if (Math.abs(position - state.target) <= embedTolerance) {
        this.#state = { phase: "at-restored", baseline: position };
      } else if (performance.now() - state.startedAt >= embedSeekTimeoutMs) {
        this.#state = {
          phase: "at-restored",
          baseline: position,
          restoreTarget: state.target,
        };
      }
      return;
    }
    if (state.phase === "at-restored") {
      if (
        state.restoreTarget !== undefined &&
        Math.abs(position - state.restoreTarget) <= embedTolerance
      ) {
        state.baseline = position;
        state.restoreTarget = undefined;
        return;
      }
      if (Math.abs(position - state.baseline) <= embedJitter) return;
    } else if (position === state.lastPosition) return;
    this.#track(position, false);
  }
}
