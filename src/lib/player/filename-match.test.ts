import { expect, test } from "bun:test";
import {
  extractEpisodeNumberFromFilename,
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
  ["[EMBER] Title S01E11 [1080p] [HEVC].mkv", 11],
  ["[Group] Show - 12v2 (x265 10bit).mp4", 12],
  ["Season 5/E12.webm", 12],
  ["Show.EP12.en.ass", 12],
  ["Series Episode 007 [1920x1080].mkv", 7],
  ["01.MKV", 1],
  ["One Piece - 1100 (1080p).mkv", 1100],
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
