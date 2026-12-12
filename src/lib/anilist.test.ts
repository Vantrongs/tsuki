import { afterEach, expect, mock, setSystemTime, spyOn, test } from "bun:test";
import {
  AniListError,
  clearAniListCache,
  fetchAnimeDetail,
  getCachedSummary,
  parseAnimeSummary,
  searchAnime,
} from "./anilist";

function media(id: number) {
  return {
    id,
    idMal: null,
    title: { english: " Eighty Six ", romaji: "Eighty Six", native: "エイティシックス" },
    coverImage: { large: "https://example.org/poster.jpg" },
    status: "RELEASING",
    averageScore: 84,
    episodes: 24,
    nextAiringEpisode: { episode: 5 },
  };
}

function detail(id: number, status = "RELEASING") {
  return {
    ...media(id),
    status,
    description: "Synopsis",
    seasonYear: 2021,
    format: "TV",
    streamingEpisodes: [{ title: "Episode 1", thumbnail: null, url: null }],
  };
}

function page(...ids: number[]) {
  return Response.json({ data: { Page: { media: ids.map(media) } } });
}

afterEach(() => {
  clearAniListCache();
  mock.restore();
  setSystemTime();
});

test("86 uses one numeric query, retains exact hits first and deduplicates by AniList ID", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json({
      data: {
        byId: { media: [media(86)] },
        byIdMal: { media: [{ ...media(123), idMal: 86 }] },
        bySearch: { media: [media(42), media(86), media(123)] },
      },
    }),
  );
  const results = await searchAnime(" 86 ");
  expect(request).toHaveBeenCalledTimes(1);
  const { query, variables } = JSON.parse(String(request.mock.calls[0][1]?.body));
  expect(variables).toMatchObject({ id: 86, idMal: 86, search: "86" });
  for (const alias of ["byId", "byIdMal", "bySearch"]) expect(query).toContain(alias + ":");
  expect(query).not.toContain("streamingEpisodes");
  expect(results.map((anime) => anime.id)).toEqual([86, 123, 42]);
  expect(getCachedSummary(86)).toMatchObject({
    idMal: null,
    title: "Eighty Six",
    titles: ["Eighty Six", "エイティシックス"],
    episodes: 24,
    nextAiringEpisode: 5,
  });
  expect(results[1].idMal).toBe(86);
});

test.each(["0", "086", "-1", "2147483648", "a title"])("text search for %s", async (input) => {
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(page(1));
  await searchAnime(input);
  const { query, variables } = JSON.parse(String(request.mock.calls[0][1]?.body));
  expect(variables.search).toBe(input);
  expect(variables.id).toBeUndefined();
  expect(query).not.toContain("byId");
  expect(query).not.toContain("streamingEpisodes");
});

test("title fallback, nullable totals and strict field validation", () => {
  const row = { ...media(7), title: { english: " ", romaji: "R", native: null }, episodes: null };
  expect(parseAnimeSummary(row)).toMatchObject({
    title: "R",
    episodes: null,
    nextAiringEpisode: 5,
  });
  expect(parseAnimeSummary({ ...row, title: null }).title).toBe("Unknown");
  for (const bad of [
    { id: 0 },
    { id: 1.5 },
    { idMal: "1" },
    { status: "ACTIVE" },
    { averageScore: NaN },
  ]) {
    expect(() => parseAnimeSummary({ ...row, ...bad })).toThrow(AniListError);
  }
});

test("rate limits include Retry-After and do not poison a retry", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "37" } }))
    .mockResolvedValueOnce(page(2));
  await expect(searchAnime("show")).rejects.toMatchObject({
    name: "AniListError",
    status: 429,
    retryAfterSec: 37,
  });
  expect(await searchAnime("show")).toHaveLength(1);
  await searchAnime("show");
  expect(request).toHaveBeenCalledTimes(2);
});

test("partial GraphQL errors and malformed data never seed caches", async () => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({ errors: [{ message: "Failed" }], data: { Media: detail(1) } }),
    )
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(2) } }))
    .mockResolvedValueOnce(
      Response.json({ data: { Media: { ...detail(1), streamingEpisodes: [42] } } }),
    )
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(1) } }));
  await expect(fetchAnimeDetail(1)).rejects.toThrow("Failed");
  await expect(fetchAnimeDetail(1)).rejects.toThrow(AniListError);
  await expect(fetchAnimeDetail(1)).rejects.toThrow(AniListError);
  expect(getCachedSummary(1)).toBeUndefined();
  const result = await fetchAnimeDetail(1);
  expect(result.streamingEpisodes).toEqual(detail(1).streamingEpisodes);
  expect(result.episodes).toBe(24);
  expect(result.nextAiringEpisode).toBe(5);
});

test("one caller can cancel independently of another caller", async () => {
  const request = spyOn(globalThis, "fetch").mockResolvedValueOnce(page(1));
  const first = new AbortController();
  const a = searchAnime("show", first.signal);
  const b = searchAnime("show");
  first.abort();
  await expect(a).rejects.toMatchObject({ name: "AbortError" });
  expect(await b).toHaveLength(1);
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(false);
  expect(request).toHaveBeenCalledTimes(1);
});

test("last cancellation aborts the fetch and an immediate retry gets a new result", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(page(1))
    .mockResolvedValueOnce(page(2));
  const first = new AbortController();
  const second = new AbortController();
  const a = searchAnime("show", first.signal);
  const b = searchAnime("show", second.signal);
  const both = Promise.allSettled([a, b]);
  first.abort();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(false);
  second.abort();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const retry = searchAnime("show");
  expect(await both).toMatchObject([
    { status: "rejected", reason: { name: "AbortError" } },
    { status: "rejected", reason: { name: "AbortError" } },
  ]);
  expect((await retry)[0].id).toBe(2);
  expect(getCachedSummary(1)).toBeUndefined();
  await expect(searchAnime("show", first.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(request).toHaveBeenCalledTimes(2);
});

test("search and summary caches promote hits and evict least recently used entries", async () => {
  const request = spyOn(globalThis, "fetch");
  for (let i = 0; i < 50; i++) {
    const n = i * 4 + 1;
    request.mockResolvedValueOnce(page(n, n + 1, n + 2, n + 3));
    await searchAnime("show" + i);
  }
  await searchAnime("show0");
  getCachedSummary(5);
  request.mockResolvedValueOnce(page(201));
  await searchAnime("new");
  expect(getCachedSummary(5)?.id).toBe(5);
  expect(getCachedSummary(6)).toBeUndefined();
  await searchAnime("show0");
  request.mockResolvedValueOnce(page(5));
  await searchAnime("show1");
  expect(request).toHaveBeenCalledTimes(52);
});

test("details are evicted beyond 100 entries", async () => {
  const request = spyOn(globalThis, "fetch");
  for (let id = 1; id <= 101; id++) {
    request.mockResolvedValueOnce(Response.json({ data: { Media: detail(id) } }));
    await fetchAnimeDetail(id);
  }
  expect(getCachedSummary(1)).toBeUndefined();
  expect(getCachedSummary(2)?.id).toBe(2);
});

test("search, airing and finished details expire independently", async () => {
  const start = Date.UTC(2026, 0, 1);
  setSystemTime(start);
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(page(3))
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(1) } }))
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(2, "FINISHED") } }));
  await searchAnime("show");
  await fetchAnimeDetail(1);
  await fetchAnimeDetail(2);
  setSystemTime(start + 3 * 60_000);
  expect(getCachedSummary(1)).toBeUndefined();
  expect(getCachedSummary(2)?.id).toBe(2);
  await searchAnime("show");
  expect(request).toHaveBeenCalledTimes(3);
  setSystemTime(start + 5 * 60_000);
  request.mockResolvedValueOnce(page(4));
  expect((await searchAnime("show"))[0].id).toBe(4);
  setSystemTime(start + 10 * 60_000);
  expect(getCachedSummary(2)).toBeUndefined();
});

test("HTTP-date rate limits give a relative retry hint", async () => {
  const now = Date.UTC(2026, 0, 1);
  setSystemTime(now);
  spyOn(globalThis, "fetch").mockResolvedValueOnce(
    new Response(null, {
      status: 429,
      headers: { "Retry-After": new Date(now + 12_000).toUTCString() },
    }),
  );
  await expect(searchAnime("show")).rejects.toMatchObject({
    status: 429,
    retryAfterSec: 12,
    message: expect.stringContaining("Retry after 12 seconds"),
  });
});

test("invalid JSON or a malformed row rejects the entire search without caching", async () => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response("<html>"))
    .mockResolvedValueOnce(Response.json({ data: { Page: { media: [media(1), null] } } }))
    .mockResolvedValueOnce(page(2));
  await expect(searchAnime("show")).rejects.toThrow(AniListError);
  await expect(searchAnime("show")).rejects.toThrow(AniListError);
  expect(getCachedSummary(1)).toBeUndefined();
  expect((await searchAnime("show"))[0].id).toBe(2);
});

test("clear aborts pending shared details and a late response cannot replace the retry", async () => {
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(1) } }))
    .mockResolvedValueOnce(Response.json({ data: { Media: detail(1, "FINISHED") } }));
  const pending = Promise.allSettled([fetchAnimeDetail(1), fetchAnimeDetail(1)]);
  clearAniListCache();
  expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  const retry = fetchAnimeDetail(1);
  for (const result of await pending) {
    expect(result).toMatchObject({ status: "rejected", reason: { name: "AbortError" } });
  }
  expect((await retry).status).toBe("FINISHED");
  expect(getCachedSummary(1)?.status).toBe("FINISHED");
  expect(request).toHaveBeenCalledTimes(2);
});

test("cached searches neither overwrite newer summaries nor renew the original TTL", async () => {
  const start = Date.UTC(2026, 0, 1);
  setSystemTime(start);
  const request = spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(page(1, 2))
    .mockResolvedValueOnce(
      Response.json({ data: { Page: { media: [{ ...media(1), episodes: 30 }] } } }),
    );
  await searchAnime("old");
  setSystemTime(start + 60_000);
  await searchAnime("new");
  setSystemTime(start + 4 * 60_000);
  expect((await searchAnime("old"))[0].episodes).toBe(24);
  expect(getCachedSummary(1)?.episodes).toBe(30);
  setSystemTime(start + 5 * 60_000);
  expect(getCachedSummary(2)).toBeUndefined();
  expect(getCachedSummary(1)?.episodes).toBe(30);
  setSystemTime(start + 6 * 60_000);
  expect(getCachedSummary(1)).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
});

test("an older search arriving late cannot replace a fresher summary", async () => {
  const start = Date.UTC(2026, 0, 1);
  setSystemTime(start);
  const first = Promise.withResolvers<Response>();
  spyOn(globalThis, "fetch").mockReturnValueOnce(first.promise).mockResolvedValueOnce(page(1));
  const pending = searchAnime("slow");
  setSystemTime(start + 100);
  await searchAnime("fast");
  first.resolve(Response.json({ data: { Page: { media: [{ ...media(1), episodes: 12 }] } } }));
  expect((await pending)[0].episodes).toBe(12);
  expect(getCachedSummary(1)?.episodes).toBe(24);
});
