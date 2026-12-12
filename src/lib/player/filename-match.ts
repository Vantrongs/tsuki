import type { SubtitleTrack } from "@/types/plugin";
import type { WebtorFileItem } from "./webtor";

export const isVideoFile = (path: string) =>
  /\.(mkv|mp4|m4v|webm|avi|mov|ts|m2ts|vob)$/i.test(path);
export function isPlayableVideo(file: Pick<WebtorFileItem, "path" | "mediaFormat">) {
  return file.mediaFormat.toLowerCase() === "video" || isVideoFile(file.path);
}

export const isSubtitleFile = (path: string) => /\.(vtt|srt|ass)$/i.test(path);

function stem(path: string) {
  return path
    .split(/[\\/]/)
    .at(-1)!
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
}

const seasonRange =
  /(?:^|[^a-z0-9])(?:s\d+\s*[-–—~]\s*s\d+|seasons[ ._-]*\d+\s*[-–—~]\s*\d+|seasons?[ ._-]*\d+(?:\s*[-–—~]\s*seasons?[ ._-]*\d+|[-–—~]\d+))(?=$|[^a-z0-9])/gi;

const extra = /(?:^|[^a-z0-9])(?:nc)?(?:op|ed|pv|ova)\d*(?:v\d+)?(?![a-z0-9])/;
const patterns = [
  /(?:^|[^a-z0-9])s\d+[ ._-]*e(\d{1,4})(?:v\d+)?(?![a-z0-9]|[.,]\d)/,
  /(?:^|[^a-z0-9])(?:episode|ep|e)[ ._-]*(\d{1,4})(?:v\d+)?(?![a-z0-9]|[.,]\d)/,
  /[-–—]\s*(\d{1,4})(?:v\d+)?(?![a-z0-9]|[.,]\d)/,
  /\[(\d{1,4})(?:v\d+)?\](?![a-z0-9]|[.,]\d)/,
];
const bareNumber = /(?:^|[ ._[(])(?<!\d\.)(\d{1,4})(?:v\d+)?(?![a-z0-9]|[.,]\d)(?=$|[ ._\])])/g;

function episodeMatch(path: string) {
  const name = stem(path);
  if (extra.test(name)) return null;
  const clean = name
    .replace(seasonRange, " ")
    .replace(/\[[a-f\d]{8}\]|\b\d{3,4}x\d{3,4}\b|\b(?:19|20)\d{2}\b|\bseason[ ._-]*\d+\b/g, " ")
    .replace(/(?:aac|ddp?|flac|ac3|\b)[257]\.[01](?:ch)?\b/g, " ")
    .replace(/\b(?:x|h\.?)(?:264|265)\b|\b\d+[ -]?bit\b|\b\d{3,4}[pi]\b/g, " ");
  if (
    /(?:^|[^a-z0-9])(?:s\d+[ ._-]*e|episode|ep|e)[ ._-]*\d+[.,]\d|[-–—]\s*\d+[.,]\d/.test(clean) ||
    /\[\d+[.,]\d+(?:v\d+)?\]/.test(clean)
  )
    return null;
  for (const [rank, pattern] of patterns.entries()) {
    const match = clean.match(pattern);
    if (match) return { episode: Number(match[1]), rank };
  }
  if (/(?:^|[ ._[(])\d+[.,]\d+(?:v\d+)?(?=$|[ ._\])])/.test(clean)) return null;
  const last = [...clean.matchAll(bareNumber)].at(-1);
  return last ? { episode: Number(last[1]), rank: patterns.length } : null;
}

export function extractEpisodeNumberFromFilename(path: string): number | null {
  return episodeMatch(path)?.episode ?? null;
}

export function pickBestTorrentFile(
  files: WebtorFileItem[],
  targetEpisode: number,
  fileHint?: string,
): WebtorFileItem | null {
  const videos = files.filter(isPlayableVideo);
  if (fileHint) {
    const hint = fileHint.toLowerCase();
    const exact = videos.find((file) => file.path.toLowerCase() === hint);
    if (exact) return exact;
    const named = videos.filter((file) => file.name.toLowerCase() === hint);
    if (named.length) return named.length === 1 ? named[0] : null;
  }
  if (videos.length === 1) return videos[0];
  let best: WebtorFileItem | null = null;
  let rank = Infinity;
  for (const file of videos) {
    const match = episodeMatch(file.path);
    if (match?.episode !== targetEpisode || match.rank > rank) continue;
    best = match.rank === rank ? null : file;
    rank = match.rank;
  }
  return best;
}

function season(path: string) {
  for (const segment of path.split(/[\\/]/).reverse()) {
    const single = segment.replace(seasonRange, " ");
    const match = /(?:^|[^a-z0-9])s(?:eason)?[ ._-]*(\d+)(?=e\d|[^a-z0-9]|$)/i.exec(single);
    if (match) return Number(match[1]);
  }
  return null;
}

export function matchingSubtitles(
  files: WebtorFileItem[],
  video: WebtorFileItem,
  tracks: Pick<SubtitleTrack, "url">[] = [],
) {
  const subtitles = files.filter(({ path }) => isSubtitleFile(path));
  const attached = new Set<WebtorFileItem>();
  if (tracks.length) {
    const byName = new Map<string, { path: string; file: WebtorFileItem }[]>();
    for (const file of subtitles) {
      const path = file.path.replaceAll("\\", "/").replace(/^\/+/, "").toLowerCase();
      const name = path.split("/").at(-1)!;
      const group = byName.get(name) ?? [];
      group.push({ path, file });
      byName.set(name, group);
    }
    for (const { url } of tracks) {
      const path = decodeURIComponent(new URL(url).pathname.split("/~vtt/")[0]).toLowerCase();
      const group = byName.get(path.split("/").at(-1)!);
      if (!group) continue;
      let best = group.length === 1 ? group[0] : undefined;
      for (const candidate of group) {
        if (
          (!best || candidate.path.length > best.path.length) &&
          (path === candidate.path || path.endsWith("/" + candidate.path))
        )
          best = candidate;
      }
      if (best) attached.add(best.file);
    }
  }
  const base = stem(video.path);
  const episode = extractEpisodeNumberFromFilename(video.path);
  const videoSeason = season(video.path);
  return subtitles.filter((file) => {
    if (attached.has(file)) return false;
    const { path } = file;
    const subSeason = season(path);
    if (videoSeason !== null && subSeason !== null && videoSeason !== subSeason) return false;
    const sub = stem(path);
    if (sub === base) return true;
    if (sub.startsWith(base + ".")) {
      if (extra.test(sub) && !extra.test(base)) return false;
      const subEpisode = extractEpisodeNumberFromFilename(path);
      if (subEpisode !== null && subEpisode !== episode) return false;
      return !/^\d+(?:v\d+)?(?:[._\s-]|$)/i.test(sub.slice(base.length + 1));
    }
    return episode !== null && episode === extractEpisodeNumberFromFilename(path);
  });
}
