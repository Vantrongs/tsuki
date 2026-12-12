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

test.each(["\n \n \n", "\n\n \n", "\n\t\n \n\t\n"])(
  "SRT treats repeated blank lines as one separator (%p)",
  (separator) => {
    const cues = ["1\n00:00:00,000 --> 00:00:01,000\nA", "2\n00:00:01,000 --> 00:00:02,000\nB"];
    expect(srtToVtt(cues.join(separator))).toBe(srtToVtt(cues.join("\n\n")));
  },
);

test("SRT keeps simple formatting and escapes literal WebVTT markup", () => {
  const text = "<b>2 < 3</b> and <i>5 > 4</i> & <hero> <u>&lt;</u>";
  expect(srtToVtt("00:00:00,000 --> 00:00:01,000\n" + text)).toEndWith(
    "\n<b>2 &lt; 3</b> and <i>5 &gt; 4</i> &amp; &lt;hero&gt; <u>&amp;lt;</u>\n",
  );
});

test.each([
  ["", "A B\nC"],
  ["WrapStyle: 2", "A\nB\nC"],
])("ASS soft and hard breaks respect script wrapping (%s)", (style, expected) => {
  const input =
    "[Script Info]\n" +
    style +
    "\n[Events]\n" +
    "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,A\\nB\\NC";
  expect(assToVtt(input)).toEndWith("\n" + expected + "\n");
});

test("ASS inline wrap overrides apply only to subsequent text in this dialogue", () => {
  const input = "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,A\\nB{\\q2}\\nC{\\q0}\\nD\\NE";
  expect(assToVtt(input)).toEndWith("\nA B\nC D\nE\n");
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

test("ASS drawing mode persists across override blocks but ends at the next dialogue", () => {
  expect(
    assToVtt(String.raw`Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,Before{\p1}m 0 0{\bord2}l 100 0 100 100{\p0}After
Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\an7\p1}m 0 0 l 100 0
Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\pos(0,0)\pbo-5}Hello\h& <world>{literal`),
  ).toBe(
    "WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nBeforeAfter\n\n00:00:02.000 --> 00:00:03.000\nHello\u00a0&amp; &lt;world&gt;{literal\n",
  );
});

test("ASS ignores nested drawing tags and only a top-level p tag ends a drawing", () => {
  const vtt = assToVtt(
    String.raw`Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,{\t(\clip(0,0,10,10)\p1)}A{\p2}m 0 0{\r\pos(1,2)\pbo-5\t(\p0)}l 1 1{\p-1}B{\p1}m 0 0{\p}C{\p1\p0}D`,
  );
  expect(vtt).toEndWith("\nABCD\n");
});

test("ASS uses the Events format, ignores embedded data and skips nonpositive durations", () => {
  const vtt = assToVtt(`[Fonts]
Dialogue: ignore
[Events]
Format: Marked, End, Style, Start, Text
Comment: ignore
Dialogue: Marked=0,0:00:02.00,Default,0:00:02.00,template
Dialogue: Marked=0,0:00:02.00,Default,0:00:03.00,reversed
Dialogue: Marked=0,0:00:02.00,Default,0:00:01.50,Hello, world
[Graphics]
Dialogue: ignore
[Aegisub Extradata]
Dialogue: ignore`);
  expect(vtt).toBe("WEBVTT\n\n00:00:01.500 --> 00:00:02.000\nHello, world\n");
});

test("malformed ASS event formats and timestamps fail visibly", () => {
  expect(() => assToVtt("[Events]\nFormat: Style, Start, Text")).toThrow("format");
  expect(() => assToVtt("Dialogue: 0,0:60:00.00,1:02:03.45,Default,,0,0,0,,Hello")).toThrow(
    "timestamp",
  );
});
