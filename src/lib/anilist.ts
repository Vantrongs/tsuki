import type { AnimeDetail, AnimeStatus, AnimeSummary } from "@/types/anime";

const SUMMARY_FIELDS = `fragment summaryFields on Media {
  id idMal title { english romaji native } coverImage { large }
  episodes nextAiringEpisode { episode } status averageScore
}`;

const SEARCH_TEXT_QUERY = `query SearchText($search: String!, $perPage: Int!) {
  Page(page: 1, perPage: $perPage) {
    media(type: ANIME, search: $search) { ...summaryFields }
  }
}
${SUMMARY_FIELDS}`;

const SEARCH_NUMERIC_QUERY = `query SearchNumeric($id: Int!, $idMal: Int!, $search: String!, $perPage: Int!) {
  byId: Page(page: 1, perPage: 1) { media(type: ANIME, id: $id) { ...summaryFields } }
  byIdMal: Page(page: 1, perPage: 1) { media(type: ANIME, idMal: $idMal) { ...summaryFields } }
  bySearch: Page(page: 1, perPage: $perPage) { media(type: ANIME, search: $search) { ...summaryFields } }
}
${SUMMARY_FIELDS}`;

const DETAIL_BY_ID_QUERY = `query DetailById($id: Int!) {
  Media(type: ANIME, id: $id) {
    ...summaryFields
    description(asHtml: false) seasonYear format
    streamingEpisodes { title thumbnail url }
  }
}
${SUMMARY_FIELDS}`;

export class AniListError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = "AniListError";
  }
}

function invalid(): never {
  throw new AniListError("AniList returned an invalid response.");
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

function positive(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) invalid();
  return value;
}

function nullableText(value: unknown) {
  if (value === null) return null;
  if (typeof value !== "string") invalid();
  return value.trim() || null;
}

export const statusLabel: Record<AnimeStatus, string> = {
  FINISHED: "Finished",
  RELEASING: "Airing",
  NOT_YET_RELEASED: "Upcoming",
  CANCELLED: "Cancelled",
  HIATUS: "On hiatus",
};

function readStatus(value: unknown): AnimeStatus | null {
  if (value === null) return null;
  if (typeof value !== "string" || !Object.hasOwn(statusLabel, value)) invalid();
  return value as AnimeStatus;
}

export function parseAnimeSummary(value: unknown): AnimeSummary {
  const media = object(value);
  const title = media.title === null ? null : object(media.title);
  const titles = title
    ? [
        ...new Set(
          [title.english, title.romaji, title.native].map(nullableText).filter((t) => t !== null),
        ),
      ]
    : [];
  const score = media.averageScore;
  if (score !== null && (typeof score !== "number" || !Number.isFinite(score))) invalid();
  return {
    id: positive(media.id),
    idMal: media.idMal === null ? null : positive(media.idMal),
    title: titles[0] ?? "Unknown",
    titles,
    coverImage: media.coverImage === null ? null : nullableText(object(media.coverImage).large),
    status: readStatus(media.status),
    averageScore: score,
    episodes: media.episodes === null ? null : positive(media.episodes),
    nextAiringEpisode:
      media.nextAiringEpisode === null ? null : positive(object(media.nextAiringEpisode).episode),
  };
}

export function parseAnimeDetail(value: unknown): AnimeDetail {
  const media = object(value);
  const streams = media.streamingEpisodes;
  if (streams !== null && !Array.isArray(streams)) invalid();
  return {
    ...parseAnimeSummary(media),
    description: nullableText(media.description),
    seasonYear: media.seasonYear === null ? null : positive(media.seasonYear),
    format: nullableText(media.format),
    streamingEpisodes: (streams ?? []).map((value: unknown) => {
      const row = object(value);
      return {
        title: nullableText(row.title) ?? invalid(),
        thumbnail: nullableText(row.thumbnail),
        url: nullableText(row.url),
      };
    }),
  };
}

function retryDelay(header: string | null) {
  if (!header) return;
  if (/^\d+$/.test(header)) return Number(header);
  if (!header.endsWith("GMT")) return;
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

async function request(
  query: string,
  variables: Record<string, string | number>,
  signal: AbortSignal,
) {
  const response = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query, variables }),
    signal,
  });
  if (!response.ok) {
    const retry =
      response.status === 429 ? retryDelay(response.headers.get("Retry-After")) : undefined;
    const hint = retry === undefined ? "" : ` Retry after ${retry} seconds.`;
    throw new AniListError(
      `AniList request failed (HTTP ${response.status}).${hint}`,
      response.status,
      retry,
    );
  }
  const payload = object(
    await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) invalid();
      throw error;
    }),
  );
  if (payload.errors !== undefined) {
    if (!Array.isArray(payload.errors)) invalid();
    if (payload.errors.length) {
      throw new AniListError(
        nullableText(object(payload.errors[0]).message) ?? "AniList query failed.",
      );
    }
  }
  return object(payload.data);
}

class Lru<K, V> {
  private entries = new Map<K, { value: V; expires: number }>();

  constructor(private capacity: number) {}

  get(key: K) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    if (entry.expires <= Date.now()) return;
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: K, value: V, expires: number) {
    this.entries.delete(key);
    this.entries.set(key, { value, expires });
    if (this.entries.size > this.capacity) this.entries.delete(this.entries.keys().next().value!);
  }

  clear() {
    this.entries.clear();
  }
}

interface Flight<T> {
  controller: AbortController;
  callers: Set<{ resolve: (value: T) => void; reject: (error: unknown) => void }>;
}

class Requests<K, V> extends Lru<K, V> {
  private inFlight = new Map<K, Flight<V>>();

  constructor(
    capacity: number,
    private load: (key: K, signal: AbortSignal) => Promise<V>,
    private ttl: (value: V) => number,
    private onLoad?: (value: V, fetchedAt: number, expires: number) => void,
  ) {
    super(capacity);
  }

  private start(key: K) {
    const flight: Flight<V> = { controller: new AbortController(), callers: new Set() };
    this.inFlight.set(key, flight);
    const { signal } = flight.controller;
    const fetchedAt = Date.now();
    this.load(key, signal).then(
      (value) => {
        if (signal.aborted) return;
        this.inFlight.delete(key);
        const expires = Date.now() + this.ttl(value);
        this.set(key, value, expires);
        this.onLoad?.(value, fetchedAt, expires);
        for (const caller of flight.callers) caller.resolve(value);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        this.inFlight.delete(key);
        for (const caller of flight.callers) caller.reject(error);
      },
    );
    return flight;
  }

  async fetch(key: K, signal?: AbortSignal): Promise<V> {
    signal?.throwIfAborted();
    const cached = this.get(key);
    if (cached !== undefined) return cached;
    const flight = this.inFlight.get(key) ?? this.start(key);
    return new Promise<V>((resolve, reject) => {
      const caller = {
        resolve(value: V) {
          signal?.removeEventListener("abort", abort);
          resolve(value);
        },
        reject(error: unknown) {
          signal?.removeEventListener("abort", abort);
          reject(error);
        },
      };
      const abort = () => {
        flight.callers.delete(caller);
        reject(signal?.reason);
        if (flight.callers.size === 0) {
          this.inFlight.delete(key);
          flight.controller.abort();
        }
      };
      flight.callers.add(caller);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  override clear() {
    super.clear();
    for (const { controller, callers } of this.inFlight.values()) {
      controller.abort();
      for (const caller of callers) caller.reject(controller.signal.reason);
    }
    this.inFlight.clear();
  }
}

const minute = 60_000;
const searchTtl = 5 * minute;
const perPage = 24;
const maxGraphQLInt = 2_147_483_647;

async function loadSearch(search: string, signal: AbortSignal) {
  const id = Number(search);
  const numeric = /^[1-9]\d*$/.test(search) && id <= maxGraphQLInt;
  const data = numeric
    ? await request(SEARCH_NUMERIC_QUERY, { id, idMal: id, search, perPage }, signal)
    : await request(SEARCH_TEXT_QUERY, { search, perPage }, signal);
  const results = new Map<number, AnimeSummary>();
  for (const page of numeric ? [data.byId, data.byIdMal, data.bySearch] : [data.Page]) {
    const media = object(page).media;
    if (!Array.isArray(media)) invalid();
    for (const row of media) {
      const anime = parseAnimeSummary(row);
      if (!results.has(anime.id)) results.set(anime.id, anime);
    }
  }
  return [...results.values()];
}

async function loadDetail(id: number, signal: AbortSignal) {
  const data = await request(DETAIL_BY_ID_QUERY, { id }, signal);
  const detail = parseAnimeDetail(data.Media);
  if (detail.id !== id) invalid();
  return detail;
}

const summaryCache = new Lru<number, { anime: AnimeSummary; fetchedAt: number }>(200);
const searchCache = new Requests(
  50,
  loadSearch,
  () => searchTtl,
  (results, fetchedAt, expires) => {
    for (const anime of results) {
      const current = summaryCache.get(anime.id);
      if (!current || current.fetchedAt < fetchedAt)
        summaryCache.set(anime.id, { anime, fetchedAt }, expires);
    }
  },
);
const detailCache = new Requests(100, loadDetail, (anime) =>
  anime.status === "RELEASING" ? 3 * minute : 10 * minute,
);

export async function searchAnime(input: string, signal?: AbortSignal): Promise<AnimeSummary[]> {
  const search = input.trim();
  if (!search) return [];
  signal?.throwIfAborted();
  const cached = searchCache.get(search);
  if (!cached) return searchCache.fetch(search, signal);
  for (const anime of cached) summaryCache.get(anime.id);
  return cached;
}

export function fetchAnimeDetail(id: number, signal?: AbortSignal) {
  return detailCache.fetch(id, signal);
}

export function getCachedSummary(id: number): AnimeSummary | undefined {
  return detailCache.get(id) ?? summaryCache.get(id)?.anime;
}

export function clearAniListCache() {
  searchCache.clear();
  detailCache.clear();
  summaryCache.clear();
}
