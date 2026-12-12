import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { assToVtt, srtToVtt, toVttTrackUrl } from "./subtitles";

afterEach(() => mock.restore());

test("SRT keeps multiline text, punctuation and cue boundaries", () => {
  const text =
    "\ufeff1\r\n00:01:02,003 --> 00:01:04,560\r\nA, B\r\nC\r\n\r\n2\r\n00:02:00,000 --> 00:03:00,000\r\nD";
  expect(srtToVtt(text)).toBe(
    "WEBVTT\n\n00:01:02.003 --> 00:01:04.560\nA, B\nC\n\n00:02:00.000 --> 00:03:00.000\nD\n",
  );
});

test("ASS removes overrides, keeps dialogue commas and converts centiseconds and line breaks", () => {
  expect(
    assToVtt(String.raw`[Events]
Comment: hidden
Dialogue: 0,0:00:01.20,1:02:03.45,Default,,0,0,0,,{\i1}Hello, world\NA < B{\i0}`),
  ).toBe("WEBVTT\n\n00:00:01.200 --> 01:02:03.450\nHello, world\nA &lt; B\n");
});

test("invalid subtitle files surface conversion errors", () => {
  expect(() => srtToVtt("error page")).toThrow("SRT");
  expect(() => srtToVtt("00:60:00,000 --> 00:61:00,000\nHello")).toThrow("timestamp");
  expect(() => assToVtt("[Events]")).toThrow("No subtitle cues");
  expect(() => assToVtt("Dialogue: broken")).toThrow("dialogue");
});

test("passes through VTT and rejects failed or aborted conversions", async () => {
  const track = {
    format: "srt",
    label: "English",
    language: "en",
    url: "https://subs.test/1",
  } as const;
  const { signal } = new AbortController();
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(null, { status: 404 }),
  );
  expect(await toVttTrackUrl({ ...track, format: "vtt" }, signal)).toBe(track.url);
  await expect(toVttTrackUrl(track, AbortSignal.abort())).rejects.toThrow();
  await expect(toVttTrackUrl(track, signal)).rejects.toThrow("HTTP 404");
  expect(request).toHaveBeenCalledTimes(1);
});

test("ASS blank lines and SRT arrows remain inside one WebVTT cue", () => {
  expect(
    assToVtt(String.raw`Dialogue: 0,0:00:01.20,1:02:03.45,Default,,0,0,0,,One\N\N  \N \NTwo`),
  ).toBe("WEBVTT\n\n00:00:01.200 --> 01:02:03.450\nOne\nTwo\n");
  expect(srtToVtt("00:00:01,000 --> 00:00:02,000\nA --> B --> C")).toBe(
    "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA --&gt; B --&gt; C\n",
  );
});
