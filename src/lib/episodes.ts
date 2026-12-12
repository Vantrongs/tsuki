import type { AnimeDetail, AnimeSummary, EpisodeItem } from "@/types/anime";

export function buildEpisodes(anime: AnimeDetail | AnimeSummary): EpisodeItem[] {
  const streams = new Map<number, Pick<EpisodeItem, "description" | "thumbnail" | "url">>();
  let highest: number | undefined;
  if ("streamingEpisodes" in anime) {
    for (const { title, thumbnail, url } of anime.streamingEpisodes) {
      const match = /^Episode\s+(\d+)\s*(?:[-:–—]\s*(.*))?$/i.exec(title);
      if (!match) continue;
      const number = Number(match[1]);
      if (!Number.isSafeInteger(number) || number < 1) continue;
      highest = Math.max(highest ?? 0, number);
      streams.set(number, { description: match[2]?.trim() || null, thumbnail, url });
    }
  }

  const next = anime.nextAiringEpisode;
  const count = anime.episodes ?? (next && next > 1 ? next - 1 : null) ?? highest ?? 1;
  return Array.from({ length: count }, (_, index) => {
    const number = index + 1;
    const stream = streams.get(number);
    return {
      number,
      title: "Episode " + number,
      description: stream?.description ?? null,
      thumbnail: stream?.thumbnail ?? null,
      url: stream?.url ?? null,
    };
  });
}

export function filterEpisodes(episodes: EpisodeItem[], query: string): EpisodeItem[] {
  const text = query.trim().toLowerCase();
  if (!text) return episodes;
  return episodes.filter(
    (item) =>
      String(item.number).includes(text) ||
      item.title.toLowerCase().includes(text) ||
      item.description?.toLowerCase().includes(text),
  );
}

export function getEpisodeRanges(total: number, rangeSize = 100) {
  if (!Number.isSafeInteger(rangeSize) || rangeSize < 1) throw new RangeError("Invalid range size");
  const ranges = [];
  for (let start = 1; start <= total; start += rangeSize) {
    const end = Math.min(start + rangeSize - 1, total);
    ranges.push({ start, end, label: `${start}–${end}` });
  }
  return ranges;
}
