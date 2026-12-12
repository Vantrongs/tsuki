import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { PluginManifestV1 } from "@/types/plugin";
import { WebtorClient } from "../player/webtor";
import { isHostPermitted, pluginSettings, validatePlaybackOptions } from "./manifest";
import { downloadAndVerifyPlugin, fetchCatalog, fetchManifest } from "./catalog";

const manifest: PluginManifestV1 = {
  schemaVersion: 1,
  id: "provider",
  name: "Provider",
  version: "2.0.0",
  authors: [],
  languages: [],
  entry: "https://plugins.test/bundle.js",
  permissions: { hosts: [] },
  capabilities: ["source:stream"],
  settingsSchema: [
    { type: "boolean", key: "show", label: "Show", default: false },
    { type: "text", key: "lang", label: "Language", default: "en" },
    { type: "secret", key: "key", label: "Key" },
  ],
};
const url = "https://plugins.test/list.json";
const { signal } = new AbortController();
afterEach(() => mock.restore());

test("preserves order and reports invalid and duplicate catalog entries", async () => {
  const second = { ...manifest, id: "other" };
  const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
    Response.json({
      plugins: [null, manifest, { ...manifest, entry: "" }, second, manifest],
    }),
  );
  const result = await fetchCatalog(url, signal);
  expect(fetcher).toHaveBeenCalledWith(
    url,
    expect.objectContaining({ signal, credentials: "omit" }),
  );
  expect(result.manifests).toEqual([manifest, second]);
  expect(result.warnings).toEqual([
    "Entry 1 — Invalid manifest schemaVersion",
    "Entry 3 — Invalid manifest entry URL",
    "Entry 5 — duplicate ID provider",
  ]);
});

test("catalog skips embed providers missing usable origins and keeps a valid entry", async () => {
  const embed: PluginManifestV1 = { ...manifest, capabilities: ["source:embed"] };
  const valid = { ...embed, permissions: { hosts: [], embedOrigins: ["https://embed.test"] } };
  spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json([embed, { ...embed, permissions: { hosts: [], embedOrigins: [] } }, valid]),
  );
  expect(await fetchCatalog(url, signal)).toEqual({
    manifests: [valid],
    warnings: [
      "Entry 1 — Invalid manifest permissions.embedOrigins",
      "Entry 2 — Invalid manifest permissions.embedOrigins",
    ],
  });
});

test("rejects malformed catalog JSON and raw JS imports", async () => {
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ plugins: {} }))
    .mockResolvedValueOnce(new Response("export function resolve() {}"))
    .mockResolvedValueOnce(Response.json({ ...manifest, schemaVersion: 2 }))
    .mockResolvedValueOnce(Response.json(manifest));
  await expect(fetchCatalog(url, signal)).rejects.toThrow("array");
  await expect(fetchManifest(url, signal)).rejects.toThrow();
  await expect(fetchManifest(url, signal)).rejects.toThrow("schemaVersion");
  expect(await fetchManifest(url, signal)).toEqual(manifest);
});

test("verifies the bundle before initializing defaults and timestamps", async () => {
  const code = "export function resolve() { return [] }";
  const integrity = "sha256-" + new Bun.CryptoHasher("sha256").update(code).digest("base64");
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(code))
    .mockResolvedValueOnce(new Response(code + "x"))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const record = await downloadAndVerifyPlugin({ ...manifest, integrity }, signal);
  expect(record.settings).toEqual({ show: false, lang: "en" });
  expect(record.installedAt).toBe(record.updatedAt);
  expect(record.bundleCode).toBe(code);
  expect(record.enabled).toBe(true);
  await expect(downloadAndVerifyPlugin({ ...manifest, integrity }, signal)).rejects.toThrow(
    "integrity",
  );
  await expect(downloadAndVerifyPlugin(manifest, signal)).rejects.toThrow("404");
});

test("checks SRI against the original UTF-8 bytes including a BOM", async () => {
  const code = "\ufeffexport {}";
  const integrity = "sha256-" + new Bun.CryptoHasher("sha256").update(code).digest("base64");
  spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(code))
    .mockResolvedValueOnce(new Response(new Uint8Array([0xff])));
  expect((await downloadAndVerifyPlugin({ ...manifest, integrity }, signal)).bundleCode).toBe(code);
  await expect(downloadAndVerifyPlugin(manifest, signal)).rejects.toThrow();
});

test("aborts or rejects unsafe inputs before download", async () => {
  const fetcher = spyOn(globalThis, "fetch");
  await expect(fetchCatalog(url, AbortSignal.abort())).rejects.toThrow();
  await expect(fetchManifest("javascript:x", signal)).rejects.toThrow();
  await expect(
    downloadAndVerifyPlugin({ ...manifest, entry: "file:///test" }, signal),
  ).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

const examples = new URL("../../../plugins/", import.meta.url);

async function reference(id: string, titles = ["A & B"]) {
  const json = await Bun.file(new URL("catalog.json", examples)).json();
  spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json(json));
  const { manifests, warnings } = await fetchCatalog(url, signal);
  expect(warnings).toEqual([]);
  const entry = manifests.find((entry) => entry.id === id)!;
  const code = await Bun.file(new URL(id + "/index.ts", examples)).text();
  const moduleUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  try {
    const { resolve } = await import(moduleUrl);
    return async (
      settings: Record<string, string>,
      response: Response | Response[],
      episode = 3,
    ) => {
      const catalog = { titles, anilistId: 1, malId: 42 };
      const responses = Array.isArray(response) ? response : [response];
      const urls: URL[] = [];
      const options = await resolve(
        { catalog, episode },
        {
          settings: { ...pluginSettings(entry), ...settings },
          fetch: async (url: string) => {
            expect(isHostPermitted(url, entry.permissions.hosts)).toBe(true);
            const next = responses[urls.length];
            if (!next) throw new Error("Unexpected request to " + url);
            urls.push(new URL(url));
            return next;
          },
        },
      );
      return {
        options: validatePlaybackOptions(
          options,
          entry.permissions.embedOrigins ?? [],
          entry.capabilities,
        ),
        url: urls[0],
        urls,
      };
    };
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

test.each([
  undefined,
  "https://localhost/nyaa?page=rss&c=1_2",
  "https://localhost/nyaa",
  "https://localhost/rss/nyaa",
])(
  "Nyaa requests magnets and sends the hash to Webtor without a torrent download (%p)",
  async (endpoint) => {
    const resolve = await reference("nyaa-torznab");
    const hash = "a".repeat(40);
    const nyaa = await resolve(
      endpoint ? { endpoint, apiKey: "torznab-only" } : {},
      new Response(`<rss><channel><item>
    <title><![CDATA[A & B 03 [1080p]]]></title>
    <link>https://nyaa.si/download/123.torrent</link>
    <nyaa:infoHash>${hash}</nyaa:infoHash><nyaa:seeders>42</nyaa:seeders>
  </item></channel></rss>`),
    );
    expect(nyaa.url.pathname).toBe(endpoint ? new URL(endpoint).pathname : "/nyaa");
    expect(Object.fromEntries(nyaa.url.searchParams)).toEqual({
      page: "rss",
      c: "1_2",
      m: "1",
      q: "A & B 03",
    });
    expect(nyaa.options[0]).toMatchObject({
      quality: "1080p",
      seeders: 42,
      label: "A & B 03 [1080p]",
      source: { kind: "magnet", uri: "magnet:?xt=urn:btih:" + hash },
    });
    const { source } = nyaa.options[0];
    if (source.kind !== "magnet") throw new Error("Expected a magnet");
    const fetcher = spyOn(globalThis, "fetch")
      .mockClear()
      .mockResolvedValue(Response.json({ id: "r" }));
    const client = new WebtorClient({ baseUrl: "https://localhost", apiKey: "" });
    expect(await client.createResource(source, signal)).toEqual({ resourceId: "r" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      "https://localhost/api/v1/resource",
      expect.objectContaining({ method: "POST", body: source.uri }),
    );
  },
);

test("Nyaa normalizes punctuation and tries Romaji after an empty feed", async () => {
  const resolve = await reference("nyaa-torznab", [
    "葬送のフリーレン",
    "Frieren: Beyond Journey’s End",
    "  Frieren / Beyond   Journey's End ",
    "Sousou no Frieren",
    "Frieren",
  ]);
  const { urls, options } = await resolve({}, [
    new Response("<channel></channel>"),
    new Response(`<channel><item><title>Sousou no Frieren 03</title>
      <nyaa:infoHash>${"a".repeat(40)}</nyaa:infoHash></item></channel>`),
  ]);
  expect(urls.map((url) => url.searchParams.get("q"))).toEqual([
    "Frieren Beyond Journey's End 03",
    "Sousou no Frieren 03",
  ]);
  expect(options[0].label).toBe("Sousou no Frieren 03");
});

test.each([
  [
    [" ", ":|", "“Show”\\‘Part’", "別名", "Show"],
    ["\"Show\" 'Part' 12", "Show 12"],
  ],
  [["葬送のフリーレン", " 葬送のフリーレン "], ["葬送のフリーレン 12"]],
])(
  "Nyaa returns no releases after exhausting the distinct titles in %p",
  async (titles, queries) => {
    const resolve = await reference("nyaa-torznab", titles);
    const feeds = queries.map(() => new Response("<channel></channel>"));
    const { urls, options } = await resolve({}, feeds, 12);
    expect(urls.map((url) => url.searchParams.get("q"))).toEqual(queries);
    expect(options).toEqual([]);
  },
);

test("Nyaa propagates feed errors without trying another title", async () => {
  const resolve = await reference("nyaa-torznab", ["Frieren", "Sousou no Frieren"]);
  await expect(resolve({}, new Response(null, { status: 503 }))).rejects.toThrow("HTTP 503");
  await expect(resolve({}, new Response("<error/>"))).rejects.toThrow("Invalid RSS response");
});

test("Nyaa preserves explicit magnets and falls back to HTTPS for missing hashes", async () => {
  const resolve = await reference("nyaa-torznab");
  const magnet = "magnet:?xt=urn:btih:" + "b".repeat(40) + "&dn=Show";
  const download = "https://nyaa.si/download/123.torrent";
  const result = await resolve(
    { endpoint: "https://nyaa.si/?c=1_3" },
    new Response(`<channel>
    <item><title>Show</title><link><![CDATA[${magnet}]]></link><nyaa:infoHash>${"a".repeat(40)}</nyaa:infoHash></item>
    <item><title>Download</title><link>${download}</link></item>
  </channel>`),
  );
  expect(result.url.searchParams.get("c")).toBe("1_3");
  expect(result.options.map((option) => option.source)).toEqual([
    { kind: "magnet", uri: magnet },
    { kind: "torrent", url: download },
  ]);
});

test("mixed feeds prefer downloads on Torznab and explicit magnets on Nyaa", async () => {
  const resolve = await reference("nyaa-torznab");
  const uri = "magnet:?xt=urn:btih:" + "b".repeat(40);
  const url = "https://files.test/private.torrent";
  const xml = `<channel><item><title>Show</title>
    <enclosure url="${url}" />
    <torznab:attr name="magneturl" value="${uri}" />
    <torznab:attr name="infohash" value="${"a".repeat(40)}" /></item></channel>`;
  const torznab = await resolve({ endpoint: "https://localhost/torznab" }, new Response(xml));
  const nyaa = await resolve({}, new Response(xml));
  expect(torznab.options[0].source).toEqual({ kind: "torrent", url });
  expect(nyaa.options[0].source).toEqual({ kind: "magnet", uri });
});

test("private Torznab prefers HTTPS downloads, then explicit magnets, then hashes", async () => {
  const resolve = await reference("nyaa-torznab");
  const hash = "a".repeat(40);
  const result = await resolve(
    { endpoint: "https://localhost/torznab", apiKey: "a&b" },
    new Response(`<rss><channel>
      <item><title>A &amp; B 720p</title><torznab:attr name="seeders" value="0" />
      <torznab:attr name="infohash" value="${"b".repeat(40)}" />
      <torznab:attr value="magnet:?xt=urn:btih:${hash}&amp;dn=Test" name="magneturl" /></item>
      <item><title>Private</title><link>https://files.test/1.torrent</link>
        <enclosure url="https://localhost/5/download?apikey=test&amp;id=4" />
        <torznab:attr name="infohash" value="${hash}" /></item>
      <item><title>Link</title><enclosure url="http://files.test/1.torrent" />
        <link>https://files.test/2.torrent</link><torznab:attr name="infohash" value="${hash}" /></item>
      <item><title>Hash</title><nyaa:infoHash>${hash}</nyaa:infoHash></item>
    </channel></rss>`),
  );
  expect(result.url.searchParams.get("apikey")).toBe("a&b");
  expect(result.options[0]).toMatchObject({
    seeders: 0,
    label: "A & B 720p",
    source: { uri: "magnet:?xt=urn:btih:" + hash + "&dn=Test" },
  });
  expect(result.options.slice(1).map((option) => option.source)).toEqual([
    { kind: "torrent", url: "https://localhost/5/download?apikey=test&id=4" },
    { kind: "torrent", url: "https://files.test/2.torrent" },
    { kind: "magnet", uri: "magnet:?xt=urn:btih:" + hash },
  ]);
});

test("Kodik translation IDs follow the dub when episode results change order", async () => {
  const resolve = await reference("kodik");
  const results = [1, 2].map((id) => ({
    translation: { title: "Dub " + id, id },
    type: "anime-serial",
    link: "https://kodik.info/dub/" + id,
  }));
  const settings = { token: "test" };
  const first = await resolve(settings, Response.json({ results }), 1);
  const next = await resolve(settings, Response.json({ results: results.reverse() }), 2);
  expect(next.options[0]).toMatchObject({
    id: first.options[1].id,
    source: { kind: "embed", url: "https://kodik.info/dub/2?episode=2" },
  });
});

test("reference Kodik resolver requires a token and selects the episode once per dub", async () => {
  const resolve = await reference("kodik");
  await expect(resolve({}, new Response())).rejects.toThrow("token");
  const dub = {
    translation: { title: "Test", id: 8 },
    seasons: { 1: { episodes: { 3: "//kodik.info/episode/3" } } },
  };
  const result = await resolve({ token: "a&b" }, Response.json({ results: [dub, dub] }));
  expect(result.url.searchParams.get("token")).toBe("a&b");
  expect(result.url.searchParams.get("shikimori_id")).toBe("42");
  expect(result.url.searchParams.get("with_episodes")).toBe("true");
  expect(result.options).toHaveLength(1);
  expect(result.options[0].source).toEqual({
    kind: "embed",
    bridge: "kodik",
    url: "https://kodik.info/episode/3",
  });
});
