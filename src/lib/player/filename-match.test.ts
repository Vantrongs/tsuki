import { expect, test } from "bun:test";
import {
  extractEpisodeNumberFromFilename,
  isPlayableVideo,
  isSubtitleFile,
  isVideoFile,
  matchingSubtitles,
  pickBestTorrentFile,
} from "./filename-match";
import type { WebtorFileItem } from "./webtor";

function file(path: string): WebtorFileItem {
  return { id: path, path, name: path.split("/").at(-1)!, size: 100, mediaFormat: "" };
}

test.each([
  ["[SubsPlease] Frieren - 12 (1080p).mkv", 12],
  ["[Erai-raws] 86 - 09v2 [720p][A1B2C3D4].mkv", 9],
  ["[Group] Mob Psycho 100 [01].mkv", 1],
  ["[Group] 86 [01].mkv", 1],
  ["Show 2 [01v2].mkv", 1],
  ["Mob Psycho 100 01.mkv", 1],
  ["[EMBER] Title S01E11 [1080p] [HEVC].mkv", 11],
  ["2.5 Dimensional Seduction S01E01 [1080p].mkv", 1],
  ["Show S01E01 [H.264][AAC 1.0].mkv", 1],
  ["2.5 Dimensional Seduction Episode 02.mkv", 2],
  ["2.5 Dimensional Seduction - 03.mkv", 3],
  ["2.5 Dimensional Seduction [04].mkv", 4],
  ["[Group] Show - 12v2 (x265 10bit).mp4", 12],
  ["Season 5/E12.webm", 12],
  ["Show.EP12.en.ass", 12],
  ["Series Episode 007 [1920x1080].mkv", 7],
  ["01.MKV", 1],
  ["One Piece - 1100 (1080p).mkv", 1100],
  ["Show 2 12 [AAC 5.1] [7.1] [2.0].mkv", 12],
] as const)("reads %s", (path, episode) => {
  expect(extractEpisodeNumberFromFilename(path)).toBe(episode);
});

test.each([
  "S02/Title S02 (1080p) [720p] [A1B2C3D4].mkv",
  "Title [x264 x265 H.265 10bit] [12345678].mkv",
  "Title (2023) [1920x1080].mkv",
  "Title [H.264 AAC 2.0] [FLAC 5.1ch].mkv",
  ...["OP", "ED", "NCOP", "NCED", "PV", "OVA"].map((extra) => "Series " + extra + " - 01.mkv"),
])("ignores %s", (name) => {
  expect(extractEpisodeNumberFromFilename(name)).toBeNull();
});

test("chooses explicit markers over bare numbers and respects an exact file hint", () => {
  const files = [
    "NCOP - 01.mkv",
    "NCED - 01.mp4",
    "01.mkv",
    "batch/S01E01.mkv",
    "02.mkv",
    "01.ass",
  ].map(file);
  expect(pickBestTorrentFile(files, 1)).toBe(files[3]);
  expect(pickBestTorrentFile(files, 2, "batch/S01E01.mkv")).toBe(files[3]);
  expect(pickBestTorrentFile(files, 1, "02.MKV")).toBe(files[4]);
  expect(pickBestTorrentFile(files, 2, "01.ass")).toBe(files[4]);
  expect(pickBestTorrentFile(files, 3)).toBeNull();
  expect(pickBestTorrentFile([file("movie.mkv"), file("movie.vtt")], 1)?.name).toBe("movie.mkv");
  expect(pickBestTorrentFile([file("cover.png")], 1)).toBeNull();
});

test("pairs external subtitle formats without crossing episodes or seasons", () => {
  const video = file("Show S01E12.MKV");
  const subs = ["Show S01E12.en.VTT", "subs/E12.srt", "subs/Show - 12.ass"].map(file);
  const others = ["S02E12.vtt", "E11.ass", "E12.mp4", "12.txt", "NCOP - 12.srt"].map(file);
  expect(isVideoFile(video.path)).toBe(true);
  expect(isVideoFile("video.mkv.txt")).toBe(false);
  expect(subs.every(({ path }) => isSubtitleFile(path))).toBe(true);
  expect(matchingSubtitles([...subs, ...others], video)).toEqual(subs);
  expect(matchingSubtitles([file("Film.en.vtt"), file("Other.srt")], file("Film.mp4"))).toEqual([
    file("Film.en.vtt"),
  ]);
});

test("checks season directories before matching identical stems or episode numbers", () => {
  const matches = ["Season 01/01.en.vtt", "S01/E01.ass", "subs/01.srt"].map(file);
  const others = ["Season 2/01.en.vtt", "S02/01.ass", "Season 2/E01.srt"].map(file);
  expect(matchingSubtitles([...matches, ...others], file("Season 1/01.mkv"))).toEqual(matches);
});

test.each([
  "Show 2 12.5.mkv",
  "Show 2 12,5v2.mkv",
  "Show 2 - 12.5.mkv",
  "[Group] Mob Psycho 100 [12.5].mkv",
  "Show S01E12 [12.5].mkv",
  "Show 2 - 12.5.en.ass",
  "Show 2 S01E12.5.mkv",
  "Show 2 ep 12.5.mkv",
  "Show 2 Episode 12,5.mkv",
  "Episode 12.5.mkv",
  "Show - 12.5.mkv",
  "S01E12.5.mkv",
  "12.5.mkv",
  "Show S01E12.5.en.ass",
  "E12,5.ass",
  "12,5.mkv",
])("ignores fractional episode %s", (path) => {
  expect(extractEpisodeNumberFromFilename(path)).toBeNull();
});

test("a shared stem cannot attach episode subtitles to an unnumbered video", () => {
  const subs = ["Show.en.srt", "Show.1080p.en.srt", "Show.10bit.en.srt"].map(file);
  const others = ["Show.E02.en.srt", "Show.S01E01.en.ass", "Show.S01E01.NCOP.en.ass"].map(file);
  expect(matchingSubtitles([...subs, ...others], file("Show.mkv"))).toEqual(subs);
});

test("extra sidecars only match the extra itself", () => {
  const subs = ["Show.S01E01.NCOP.ass", "Show.S01E01.NCOP.en.ass"].map(file);
  expect(matchingSubtitles(subs, file("Show.S01E01.mkv"))).toEqual([]);
  expect(matchingSubtitles(subs, file("Show.S01E01.NCOP.mkv"))).toEqual(subs);
});

test("sidecar quality suffixes are distinct from fractional episodes", () => {
  const subs = ["1080p.en", "720p.en", "10bit.en"].map((suffix) =>
    file("Show.S01E01." + suffix + ".srt"),
  );
  const others = ["5", "5.en", "5-en"].map((suffix) => file("Show.S01E01." + suffix + ".srt"));
  expect(matchingSubtitles([...subs, ...others], file("Show.S01E01.mkv"))).toEqual(subs);
});

test("fractional sidecars never match by stem or episode", () => {
  const others = [
    "Show S01E12.5.en.ass",
    "Show S01E12.5v2.en.ass",
    "Episode 12.5.srt",
    "12.5.vtt",
    "12,5.srt",
  ].map(file);
  expect(matchingSubtitles(others, file("Show S01E12.mkv"))).toEqual([]);
  expect(matchingSubtitles(others, file("12.mkv"))).toEqual([]);
});

test.each(["Show S01-S02", "Show Season 1-2", "Show Seasons 1-2", "Show S02"])(
  "nearest season wins within %s",
  (root) => {
    const match = file(root + "/Season 1/01.en.ass");
    const other = file(root + "/Season 2/01.en.ass");
    const override = file(root + "/Season 2/Show S01E01.srt");
    expect(matchingSubtitles([match, other, override], file(root + "/Season 1/01.mkv"))).toEqual([
      match,
      override,
    ]);
  },
);

test("a season range alone does not impose its first season on subtitles", () => {
  const track = file("Show S01-S02/01.en.ass");
  expect(matchingSubtitles([track], file("Season 2/01.mkv"))).toEqual([track]);
});

test("Webtor video metadata supplements the supported extensions", () => {
  const video = { ...file("01.unknown"), mediaFormat: "Video" };
  expect(isPlayableVideo(video)).toBe(true);
  expect(isVideoFile("movie.VOB")).toBe(true);
  const unsupported = ["wmv", "mpg", "mpeg", "ogm", "flv"].map((ext) => file("S01E01." + ext));
  expect(unsupported.some(isPlayableVideo)).toBe(false);
  expect(pickBestTorrentFile([...unsupported, video, file("02.vob")], 1)).toBe(video);
});

test("Webtor attached tracks match encoded, case-insensitive sidecar names before export", () => {
  const files = ["Show 01.en.srt", "subs/Show 01.ru.ass", "Show 01.es.vtt"].map(file);
  expect(
    matchingSubtitles(files, file("Show 01.mkv"), [
      { url: "https://webtor.test/SHOW%2001.EN.srt/~vtt/converted.vtt?key=example" },
      { url: "https://webtor.test/Show%2001.ru.ass?download=true" },
    ]),
  ).toEqual([files[2]]);
});

test.each([
  "S01-S02",
  "S1-S3",
  "Season 1-2",
  "Seasons 1-2",
  "Seasons 1 - 2",
  "Season 1 - Season 2",
])("ignores the range %s when selecting an episode and pairing subtitles", (range) => {
  const video = file("Show " + range + " - 07.mkv");
  const track = file("S02/07.srt");
  expect(extractEpisodeNumberFromFilename(video.path)).toBe(7);
  expect(matchingSubtitles([track], video)).toEqual([track]);
});

test.each(["S02", "Season 2"])("keeps the season in %s - 03", (season) => {
  const video = file("Show " + season + " - 03.mkv");
  const wrong = file("Show S01 - 03.en.srt");
  const right = file("Show S02 - 03.fr.srt");
  expect(extractEpisodeNumberFromFilename(video.path)).toBe(3);
  expect(extractEpisodeNumberFromFilename(wrong.path)).toBe(3);
  expect(matchingSubtitles([wrong, right], video)).toEqual([right]);
});

test("ties open the picker unless the hint or a higher-ranked match resolves them", () => {
  const videos = ["Season 1/03.mkv", "Season 2/03.mkv", "Season 2/04.mkv"].map(file);
  expect(pickBestTorrentFile(videos, 3)).toBeNull();
  expect(pickBestTorrentFile(videos, 4, "03.mkv")).toBeNull();
  expect(pickBestTorrentFile(videos, 3, "Season 2/03.mkv")).toBe(videos[1]);
  expect(pickBestTorrentFile(videos, 3, "04.mkv")).toBe(videos[2]);
  const exact = file("Show S02E03.mkv");
  expect(pickBestTorrentFile([...videos, exact], 3)).toBe(exact);
  expect(pickBestTorrentFile([exact, ...videos], 3)).toBe(exact);
});

test("attached tracks suppress only the longest matching path", () => {
  const subs = ["03.srt", "English/03.srt"].map(file);
  const tracks = [{ url: "https://webtor.test/English/03.srt/~vtt/03.vtt" }];
  expect(matchingSubtitles(subs, file("03.mkv"), tracks)).toEqual([subs[0]]);
});

test("attached tracks suppress only the matching language path for a repeated basename", () => {
  const subs = ["English/03.srt", "French/03.srt"].map(file);
  const video = file("03.mkv");
  for (const prefix of ["English", "stream/%45NGLISH"]) {
    expect(
      matchingSubtitles(subs, video, [
        { url: "https://webtor.test/" + prefix + "/03.srt/~vtt/03.vtt" },
      ]),
    ).toEqual([subs[1]]);
  }
  expect(matchingSubtitles(subs, video, [{ url: "https://webtor.test/03.srt" }])).toEqual(subs);
});
