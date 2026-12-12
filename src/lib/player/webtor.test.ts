import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { testWebtorConnection, WebtorClient } from "./webtor";

const config = { baseUrl: " https://webtor.test/// ", apiKey: " key " };
const signal = new AbortController().signal;
const magnet = { kind: "magnet", uri: "magnet:?xt=urn:btih:example" } as const;
const mockFetch = () => spyOn(globalThis, "fetch");
afterEach(() => mock.restore());

test("posts the raw magnet, pages flat files and exports the signed stream with Bearer auth", async () => {
  const request = mockFetch()
    .mockResolvedValueOnce(Response.json({ id: "hash" }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: "a", path: "01.mkv" }], items_count: 2 }))
    .mockResolvedValueOnce(
      Response.json({
        items: [{ id: "b", path: "batch/02.mkv", media_format: "video", size: 125 }],
        items_count: 2,
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        exports: {
          stream: {
            url: "https://cdn.test/play?sig=1",
            html_tag: { tracks: [{ src: "/en.vtt", srclang: "en", label: "English" }] },
          },
        },
      }),
    );
  const client = new WebtorClient(config);
  expect(await client.createResource(magnet, signal)).toEqual({ resourceId: "hash" });
  expect((await client.listResourceFiles("hash", signal))[1]).toEqual({
    id: "b",
    path: "batch/02.mkv",
    name: "02.mkv",
    mediaFormat: "video",
    size: 125,
  });
  expect(await client.exportFileStream("hash", "b", signal)).toEqual({
    url: "https://cdn.test/play?sig=1",
    subtitles: [
      { url: "https://webtor.test/en.vtt", language: "en", label: "English", format: "vtt" },
    ],
  });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "https://webtor.test/api/v1/resource",
    "https://webtor.test/api/v1/resource/hash/list?output=list&limit=100&offset=0",
    "https://webtor.test/api/v1/resource/hash/list?output=list&limit=100&offset=1",
    "https://webtor.test/api/v1/resource/hash/export/b?types=stream",
  ]);
  expect(request.mock.calls[0][1]).toMatchObject({ method: "POST", body: magnet.uri });
  for (const [, init] of request.mock.calls) {
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer key");
    expect(init?.signal).toBe(signal);
  }
});

test("forwards torrent bytes without forwarding Webtor credentials to the torrent host", async () => {
  const request = mockFetch()
    .mockResolvedValueOnce(new Response("torrent bytes"))
    .mockResolvedValueOnce(Response.json({ resourceId: "xyz" }));
  const client = new WebtorClient(config);
  const source = { kind: "torrent", url: "https://other.test/source.torrent" } as const;
  expect(await client.createResource(source, signal)).toEqual({ resourceId: "xyz" });
  expect(request.mock.calls[0][0]).toBe(source.url);
  expect(request.mock.calls[0][1]?.headers).toBeUndefined();
  const uploaded = request.mock.calls[1][1]?.body;
  expect(uploaded).toBeInstanceOf(Blob);
  expect(await (uploaded as Blob).text()).toBe("torrent bytes");
});

test("parses direct and array exports, tolerates absent optional metadata and rejects missing streams", async () => {
  const client = new WebtorClient(config);
  mockFetch()
    .mockResolvedValueOnce(
      Response.json({ url: "/a.m3u8", subtitles: [null, {}, { url: "/b.srt" }] }),
    )
    .mockResolvedValueOnce(
      Response.json({
        exportItems: [
          null,
          { type: "hls" },
          { type: "download", url: "/video.mkv" },
          { type: "hls", url: "/play" },
          { type: "subtitle", url: "/ru.vtt", language: "ru" },
        ],
      }),
    )
    .mockResolvedValueOnce(Response.json({ exportItems: [] }));
  expect(await client.exportFileStream("x", "0", signal)).toEqual({
    url: "https://webtor.test/a.m3u8",
    subtitles: [{ url: "https://webtor.test/b.srt", language: "und", label: "und", format: "srt" }],
  });
  expect(await client.exportFileStream("x", "0", signal)).toEqual({
    url: "https://webtor.test/play",
    subtitles: [{ url: "https://webtor.test/ru.vtt", language: "ru", label: "ru", format: "vtt" }],
  });
  await expect(client.exportFileStream("x", "0", signal)).rejects.toThrow("no playable");
});

test.each(["vtt", "srt", "ass"])("exports an external %s file", async (format) => {
  mockFetch().mockResolvedValueOnce(Response.json({ exports: { download: { url: "/tracks/1" } } }));
  const name = "1.en." + format.toUpperCase();
  const file = { id: "1", path: name, name, size: 5, mediaFormat: "" };
  expect(await new WebtorClient(config).exportSubtitle("r", file, signal)).toEqual({
    url: "https://webtor.test/tracks/1",
    label: file.name,
    language: "en",
    format,
  });
});

test("labels repeated subtitle names with their full directory path", async () => {
  const client = new WebtorClient(config);
  mockFetch()
    .mockResolvedValueOnce(
      Response.json([
        { id: 1, path: "English/Season 1/03.srt" },
        { id: 2, path: "French/Season 1/03.srt" },
        { id: 3, path: "Season 1\\Spanish\\03.srt" },
      ]),
    )
    .mockResolvedValueOnce(Response.json({ url: "/tracks/1" }))
    .mockResolvedValueOnce(Response.json({ url: "/tracks/2" }))
    .mockResolvedValueOnce(Response.json({ url: "/tracks/3" }));
  const files = await client.listResourceFiles("r", signal);
  const tracks = await Promise.all(files.map((file) => client.exportSubtitle("r", file, signal)));
  expect(tracks.map((track) => track.label)).toEqual([
    "English/Season 1 · 03.srt",
    "French/Season 1 · 03.srt",
    "Season 1/Spanish · 03.srt",
  ]);
});

test.each(["localhost", "127.0.0.1"])("allows a keyless local proxy on %s", async (host) => {
  const request = mockFetch().mockResolvedValueOnce(Response.json({}));
  const baseUrl = "http://" + host + ":8080/api/v1/";
  expect(await testWebtorConnection({ baseUrl, apiKey: "" }, signal)).toEqual({ ok: true });
  expect(request.mock.calls[0][0]).toBe(baseUrl + "profile");
  expect(new Headers(request.mock.calls[0][1]?.headers).has("Authorization")).toBe(false);
});

test.each([
  ["", "missing-url"],
  ["invalid", "missing-url"],
  ["https://webtor.test/?", "missing-url"],
  ["https://webtor.test/#", "missing-url"],
  ["http://lan.test", "mixed-content"],
  ["http://localhost.example", "mixed-content"],
  ["ftp://host.test", "mixed-content"],
])("refuses invalid or mixed content URL %s before fetch", async (baseUrl, reason) => {
  const request = mockFetch();
  expect(await testWebtorConnection({ ...config, baseUrl }, signal)).toMatchObject({
    ok: false,
    reason,
  });
  expect(request).not.toHaveBeenCalled();
});

test.each([401, 403, 404])("classifies HTTP %i", async (status) => {
  mockFetch().mockResolvedValueOnce(new Response(null, { status }));
  expect(await testWebtorConnection(config, signal)).toMatchObject({
    ok: false,
    reason: status === 404 ? "http-error" : "auth",
  });
});

test("distinguishes CORS/network errors from a non-API 200 page", async () => {
  mockFetch()
    .mockRejectedValueOnce(new TypeError("fetch failed"))
    .mockResolvedValueOnce(new Response("<html>"));
  expect(await testWebtorConnection(config, signal)).toMatchObject({
    ok: false,
    reason: "cors-or-unreachable",
  });
  expect(await testWebtorConnection(config, signal)).toMatchObject({
    ok: false,
    reason: "http-error",
  });
});

test("propagates cancellation without classifying it as a network error", async () => {
  const controller = new AbortController();
  const request = mockFetch().mockRejectedValueOnce(new TypeError("interrupted"));
  const pending = testWebtorConnection(config, controller.signal);
  controller.abort();
  await expect(pending).rejects.toBe(controller.signal.reason);
  await expect(new WebtorClient(config).createResource(magnet, controller.signal)).rejects.toBe(
    controller.signal.reason,
  );
  expect(request).toHaveBeenCalledTimes(1);
});
