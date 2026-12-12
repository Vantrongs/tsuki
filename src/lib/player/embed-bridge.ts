import type { PlaybackSource } from "@/types/plugin";

export type EmbedSource = Extract<PlaybackSource, { kind: "embed" }>;
export type EmbedEvent =
  | { type: "time"; positionSec?: number; durationSec?: number }
  | { type: "pause" | "play" | "ended" | "ready" }
  | { type: "episode"; episode: number }
  | { type: "error"; message: string };

export type EmbedCommand =
  | { method: "change_episode"; episode: number; season?: number }
  | { method: "seek"; seconds: number }
  | { method: "play" | "pause" };

function seconds(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function kodik(key: unknown, value: unknown): EmbedEvent | null {
  switch (key) {
    case "kodik_player_time_update": {
      const positionSec = seconds(value);
      return positionSec === undefined ? null : { type: "time", positionSec };
    }
    case "kodik_player_duration_update": {
      const durationSec = seconds(value);
      return durationSec === undefined ? null : { type: "time", durationSec };
    }
    case "kodik_player_current_episode": {
      const number = object(value) ? value.episode : value;
      const episode = typeof number === "string" && /^\d+$/.test(number) ? Number(number) : number;
      return typeof episode === "number" && Number.isSafeInteger(episode) && episode > 0
        ? { type: "episode", episode }
        : null;
    }
    case "kodik_player_play":
      return { type: "play" };
    case "kodik_player_pause":
      return { type: "pause" };
    case "kodik_player_video_ended":
      return { type: "ended" };
    default:
      return null;
  }
}

export function parseEmbedMessage(
  event: Pick<MessageEvent<unknown>, "source" | "origin" | "data">,
  iframe: Pick<HTMLIFrameElement, "contentWindow">,
  expectedOrigin: string,
  bridge: EmbedSource["bridge"],
): EmbedEvent | null {
  if (
    !iframe.contentWindow ||
    event.source !== iframe.contentWindow ||
    event.origin !== expectedOrigin ||
    expectedOrigin === "null"
  )
    return null;
  let data = event.data;
  if (bridge === "kodik" && typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!object(data)) return null;
  if (bridge === "kodik") return kodik(data.key, data.value);
  if (bridge !== "tsuki-v1") return null;
  switch (data.type) {
    case "tsuki:embed:ready":
      return { type: "ready" };
    case "tsuki:embed:pause":
      return { type: "pause" };
    case "tsuki:embed:ended":
      return { type: "ended" };
    case "tsuki:embed:error":
      return {
        type: "error",
        message:
          typeof data.message === "string" && data.message.trim()
            ? data.message
            : "Embed playback failed.",
      };
    case "tsuki:embed:time": {
      const positionSec = seconds(data.positionSec ?? data.currentTime);
      const durationSec = seconds(data.durationSec ?? data.duration);
      if (positionSec === undefined) return null;
      return { type: "time", positionSec, durationSec };
    }
    default:
      return null;
  }
}

export function sendCommand(
  iframe: Pick<HTMLIFrameElement, "contentWindow">,
  origin: string,
  cmd: EmbedCommand,
  bridge: EmbedSource["bridge"] = "kodik",
) {
  if (!/^https?:\/\//.test(origin) || URL.parse(origin)?.origin !== origin) {
    throw new TypeError("An exact HTTP(S) embed origin is required.");
  }
  if (bridge === "kodik") {
    iframe.contentWindow?.postMessage({ key: "kodik_player_api", value: cmd }, origin);
  } else if (bridge === "tsuki-v1") {
    const { method, ...params } = cmd;
    iframe.contentWindow?.postMessage({ type: "tsuki:embed:" + method, ...params }, origin);
  }
}
