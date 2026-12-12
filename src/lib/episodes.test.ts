import { expect, test } from "bun:test";
import type { AnimeDetail } from "@/types/anime";
import { buildEpisodes, filterEpisodes, getEpisodeRanges } from "./episodes";

const show: AnimeDetail = {
  id: 21,
  idMal: null,
  title: "Show",
  titles: ["Show"],
  coverImage: null,
  averageScore: null,
  status: "RELEASING",
  description: null,
  seasonYear: null,
  format: "TV",
  episodes: 1200,
  nextAiringEpisode: null,
  streamingEpisodes: [
    { title: "Episode 112 - Return", thumbnail: "112.jpg", url: "/112" },
    { title: "Special 7", thumbnail: null, url: null },
    { title: "episode 12: Departure", thumbnail: "12.jpg", url: "/12" },
  ],
};

test("reversed sparse streams attach to their actual episodes", () => {
  const episodes = buildEpisodes(show);
  expect(episodes).toHaveLength(1200);
  expect(episodes[0].thumbnail).toBeNull();
  expect(episodes[1199].number).toBe(1200);
  expect(filterEpisodes(episodes, "12")[0]).toEqual({
    number: 12,
    title: "Episode 12",
    description: "Departure",
    thumbnail: "12.jpg",
    url: "/12",
  });
  expect(filterEpisodes(episodes, "112")[0]).toMatchObject({
    number: 112,
    description: "Return",
    url: "/112",
  });
  expect(filterEpisodes(episodes, "rEtUrN")).toEqual([episodes[111]]);
  expect(filterEpisodes(episodes, " EPISODE 1200 ")).toEqual([episodes[1199]]);
});

test("total takes precedence over airing schedule, then highest stream, then one", () => {
  expect(buildEpisodes({ ...show, episodes: 24, nextAiringEpisode: 5 })).toHaveLength(24);
  expect(buildEpisodes({ ...show, episodes: null, nextAiringEpisode: 1120 })).toHaveLength(1119);
  expect(buildEpisodes({ ...show, episodes: null, nextAiringEpisode: 1 })).toHaveLength(112);
  expect(buildEpisodes({ ...show, episodes: null, streamingEpisodes: [] })).toHaveLength(1);
});

test("ranges cover every episode exactly once including the last partial group", () => {
  expect(getEpisodeRanges(0)).toEqual([]);
  expect(getEpisodeRanges(1200)).toHaveLength(12);
  expect(getEpisodeRanges(101)).toEqual([
    { start: 1, end: 100, label: "1–100" },
    { start: 101, end: 101, label: "101–101" },
  ]);
  expect(getEpisodeRanges(4, 2)[1]).toEqual({ start: 3, end: 4, label: "3–4" });
  expect(() => getEpisodeRanges(4, 0)).toThrow(RangeError);
});

test("only whole episode labels can supply stream metadata", () => {
  const full = { title: "Episode 12 — Departure", url: "/12", thumbnail: null };
  const special = { ...full, title: "Episode 12.5 - Special", url: "/special" };
  const extra = { ...full, title: "Episode 12a", url: "/extra" };
  for (const streamingEpisodes of [
    [special, full],
    [full, special],
    [full, extra],
  ]) {
    expect(buildEpisodes({ ...show, streamingEpisodes })[11]).toMatchObject({
      description: "Departure",
      url: "/12",
    });
  }
});
