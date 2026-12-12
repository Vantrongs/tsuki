import { expect, mock, test } from "bun:test";
import { parseEmbedMessage, sendCommand } from "./embed-bridge";

const origin = "https://player.test";
const postMessage = mock();
const source = { postMessage } as unknown as Window;
const iframe = { contentWindow: source };

function kodik(key: string, value?: unknown) {
  return parseEmbedMessage(
    { origin, source, data: { key: "kodik_player_" + key, value } },
    iframe,
    origin,
    "kodik",
  );
}

test("requires both the exact frame window and the exact origin", () => {
  const data = { key: "kodik_player_play" };
  for (const event of [
    { origin: origin + ".other", source, data },
    { origin, source: {} as Window, data },
    { origin, source: null, data },
  ]) {
    expect(parseEmbedMessage(event, iframe, origin, "kodik")).toBeNull();
  }
  expect(
    parseEmbedMessage({ origin, source: null, data }, { contentWindow: null }, origin, "kodik"),
  ).toBeNull();
  expect(parseEmbedMessage({ origin, source, data }, iframe, origin, "none")).toBeNull();
});

test("normalizes Kodik events, including independent duration and nested episode updates", () => {
  expect(kodik("time_update", 0)).toEqual({ type: "time", positionSec: 0 });
  expect(kodik("duration_update", 182.3)).toEqual({ type: "time", durationSec: 182.3 });
  expect(kodik("play")).toEqual({ type: "play" });
  expect(kodik("pause")).toEqual({ type: "pause" });
  expect(kodik("video_ended")).toEqual({ type: "ended" });
  expect(kodik("current_episode", { season: 2, episode: "12" })).toEqual({
    type: "episode",
    episode: 12,
  });
  expect(kodik("current_episode", 1)).toEqual({ type: "episode", episode: 1 });
  expect(
    parseEmbedMessage(
      { origin, source, data: '{"key":"kodik_player_play"}' },
      iframe,
      origin,
      "kodik",
    ),
  ).toEqual({ type: "play" });
});

test("ignores malformed payloads and invalid times", () => {
  for (const value of [-1, Infinity, NaN, "1", null, {}]) {
    expect(kodik("time_update", value)).toBeNull();
    expect(kodik("duration_update", value)).toBeNull();
  }
  for (const data of ["not JSON", undefined, null, [], { key: "unknown" }]) {
    expect(parseEmbedMessage({ origin, source, data }, iframe, origin, "kodik")).toBeNull();
  }
  expect(kodik("current_episode", 0)).toBeNull();
  expect(kodik("current_episode", 1.5)).toBeNull();
});

test("normalizes structured tsuki-v1 messages only in that protocol", () => {
  const parse = (data: unknown) =>
    parseEmbedMessage({ origin, source, data }, iframe, origin, "tsuki-v1");
  expect(parse({ type: "tsuki:embed:ready" })).toEqual({ type: "ready" });
  expect(parse({ type: "tsuki:embed:time", positionSec: 1, durationSec: 3 })).toEqual({
    type: "time",
    positionSec: 1,
    durationSec: 3,
  });
  expect(parse({ type: "tsuki:embed:pause" })).toEqual({ type: "pause" });
  for (const message of [undefined, "", "  \t"]) {
    expect(parse({ type: "tsuki:embed:error", message })).toEqual({
      type: "error",
      message: "Embed playback failed.",
    });
  }
  expect(parse({ type: "tsuki:embed:ended" })).toEqual({ type: "ended" });
  expect(parse({ type: "tsuki:embed:error", message: "offline" })).toEqual({
    type: "error",
    message: "offline",
  });
  expect(parse({ type: "tsuki:embed:time", positionSec: -2 })).toBeNull();
  expect(parse({ key: "kodik_player_play" })).toBeNull();
});

test("serializes commands for the selected protocol and rejects wildcard targets", () => {
  for (const cmd of [
    { method: "play" },
    { method: "pause" },
    { method: "seek", seconds: 8 },
    { method: "change_episode", episode: 3 },
  ] as const) {
    sendCommand(iframe, origin, cmd);
    expect(postMessage).toHaveBeenLastCalledWith({ key: "kodik_player_api", value: cmd }, origin);
  }
  sendCommand(iframe, origin, { method: "seek", seconds: 78 }, "tsuki-v1");
  expect(postMessage).toHaveBeenLastCalledWith({ type: "tsuki:embed:seek", seconds: 78 }, origin);
  expect(() => sendCommand(iframe, "*", { method: "play" })).toThrow();
});
