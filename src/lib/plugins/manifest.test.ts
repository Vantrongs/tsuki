import { expect, test } from "bun:test";
import type { PlaybackOption, PluginManifestV1 } from "@/types/plugin";
import {
  diffPermissions,
  manifestContractKey,
  pluginSettings,
  isHostPermitted,
  validateManifestV1,
  validatePlaybackOptions,
  verifySubresourceIntegrity,
} from "./manifest";

const manifest: PluginManifestV1 = {
  schemaVersion: 1,
  id: "my.plugin-1",
  name: "Test",
  version: "1.2.3-beta.1+build.2",
  authors: ["Tester"],
  languages: ["en"],
  capabilities: ["source:stream"],
  entry: "https://plugins.test/plugin.js",
  permissions: { hosts: ["https://api.test", "https://*.cdn.test:443"] },
};

test("accepts v1 with local development URLs, wildcards, settings and SRI", () => {
  const local: PluginManifestV1 = {
    ...manifest,
    entry: "http://127.0.0.1:8080/a.js",
    integrity: "sha256-YWJj",
    permissions: { hosts: ["http://localhost:3000", ...manifest.permissions.hosts] },
    settingsSchema: [
      { type: "boolean", label: "Use", key: "use", default: false },
      { type: "select", label: "Dub", key: "lang", options: [{ label: "English", value: "en" }] },
    ],
  };
  expect(validateManifestV1(local)).toEqual({ ok: true, manifest: local });
});

test("embed capability requires at least one permitted origin", () => {
  const embed = { ...manifest, capabilities: ["source:stream", "source:embed"] };
  for (const permissions of [manifest.permissions, { hosts: [], embedOrigins: [] }]) {
    expect(validateManifestV1({ ...embed, permissions })).toEqual({
      ok: false,
      error: "Invalid manifest permissions.embedOrigins",
    });
  }
  const permissions = { hosts: [], embedOrigins: ["https://embed.test"] };
  expect(validateManifestV1({ ...embed, permissions }).ok).toBe(true);
});

test("rejects malformed or partial manifests", () => {
  for (const invalid of [null, [], 1, "source", {}, { schemaVersion: 1 }]) {
    expect(validateManifestV1(invalid).ok).toBe(false);
  }
  for (const [field, values] of Object.entries({
    id: ["", "A", "_bad", "a".repeat(65), "ok/test"],
    schemaVersion: [2, "1"],
    requiresMal: ["true"],
    name: [" ", null],
    version: ["v1", "1.0", "01.0.0", "1.2.3-01", "1.2.3-rc..1", "1.0.0+"],
    entry: ["", "http://example.org", "data:,code", "javascript:void(0)", "//test", "https:/test"],
    authors: [undefined, ""],
    languages: [[false]],
    capabilities: [[], "source:torrent", ["source:stream", "anything"]],
    integrity: ["sha1-a", "sha256-", "sha384-b_"],
    permissions: [
      null,
      {},
      { hosts: [false] },
      { hosts: ["https://api.test/path"] },
      { hosts: ["https://*"] },
      { hosts: ["https://a.*.test"] },
      { hosts: ["https://a.test?"] },
      { hosts: [], embedOrigins: ["http://elsewhere.test"] },
      { hosts: [], needsProxy: 1 },
    ],
  })) {
    for (const value of values) {
      expect(validateManifestV1({ ...manifest, [field]: value }).ok).toBe(false);
    }
  }
});

test("validates field keys, type-specific defaults and select options", () => {
  const field = { type: "text", label: "Token", key: "token" };
  for (const settingsSchema of [
    {},
    [null],
    [field, field],
    [{ ...field, key: "__proto__" }],
    [{ ...field, type: "raw" }],
    [{ ...field, default: true }],
    [{ ...field, type: "boolean", default: "yes" }],
    [{ ...field, type: "url", default: "javascript:alert(1)" }],
    [{ ...field, type: "select", options: [] }],
    [{ ...field, type: "select", default: "b", options: [{ label: "A", value: "a" }] }],
  ]) {
    expect(validateManifestV1({ ...manifest, settingsSchema }).ok).toBe(false);
  }
});

test("origin matching respects scheme, port and DNS label boundaries", () => {
  const hosts = [...manifest.permissions.hosts, "http://localhost:4000"];
  for (const url of ["https://API.test:443/a", "https://a.b.cdn.test/", "http://localhost:4000"]) {
    expect(isHostPermitted(url, hosts)).toBe(true);
  }
  for (const url of [
    "https://api.test@evil.com",
    "https://evil.com@api.test",
    "https://@api.test",
    "https://api.test.evil.com",
    "https://api.test:80",
    "https://cdn.test",
    "https://badcdn.test",
    "https://one.cdn.test:8443",
    "http://a.cdn.test",
    "http://localhost:4000.evil.net",
    "https://api.test\\@evil.com",
    "https://%61pi.test",
    "https://api.test\n",
    "file:///etc",
    "data:,x",
    "blob:https://api.test/x",
    "//api.test",
  ]) {
    expect(isHostPermitted(url, hosts)).toBe(false);
  }
  expect(isHostPermitted("http://127.1", ["http://127.0.0.1"])).toBe(false);
});

test("SRI compares exact UTF-8 bytes for all three algorithms", async () => {
  const code = "export const title = '月';";
  for (const algorithm of ["sha256", "sha384", "sha512"] as const) {
    const hash = new Bun.CryptoHasher(algorithm);
    const integrity = algorithm + "-" + hash.update(code).digest("base64");
    expect(await verifySubresourceIntegrity(code, integrity)).toBe(true);
    expect(await verifySubresourceIntegrity(code + " ", integrity)).toBe(false);
  }
  expect(await verifySubresourceIntegrity(code, "md5-deadbeef")).toBe(false);
});

test("reports newly requested host and embed permissions once", () => {
  expect(
    diffPermissions(manifest, {
      ...manifest,
      permissions: {
        hosts: ["https://api.test", "https://more.test", "https://more.test"],
        embedOrigins: ["https://embed.test"],
      },
    }),
  ).toEqual({ addedHosts: ["https://more.test"], addedEmbedOrigins: ["https://embed.test"] });
});

const embed = "https://embed.test";
const uri = "magnet:?xt=urn:btih:" + "a".repeat(40);
const item: PlaybackOption = { id: "1", label: "Episode", source: { kind: "magnet", uri } };

const allCapabilities: PluginManifestV1["capabilities"] = [
  "source:torrent",
  "source:embed",
  "source:stream",
];

test("accepts each structured playback source only with its declared capability", () => {
  const options: PlaybackOption[] = [
    item,
    { ...item, id: "2", source: { kind: "torrent", url: "https://files.test/a.torrent" } },
    { ...item, id: "3", source: { kind: "embed", url: embed + "/1", bridge: "kodik" } },
    { ...item, id: "4", source: { kind: "mp4", url: "https://cdn.test/video" } },
    {
      ...item,
      id: "5",
      source: {
        kind: "hls",
        url: "https://cdn.test/playlist",
        subtitles: [
          { language: "en", label: "English", format: "vtt", url: "https://cdn.test/subs" },
        ],
      },
    },
  ];
  expect(validatePlaybackOptions(options, [embed], allCapabilities)).toEqual(options);
  for (const [capability, allowed] of [
    ["source:torrent", options.slice(0, 2)],
    ["source:embed", options.slice(2, 3)],
    ["source:stream", options.slice(3)],
  ] as const) {
    expect(validatePlaybackOptions(allowed, [embed], [capability])).toEqual(allowed);
    for (const option of options) {
      if (allowed.includes(option)) continue;
      expect(() => validatePlaybackOptions([option], [embed], [capability])).toThrow();
      expect(() => validatePlaybackOptions([...allowed, option], [embed], [capability])).toThrow();
    }
  }
});

test("fails the entire result for malformed metadata, URLs or subtitle tracks", () => {
  for (const raw of [
    null,
    {},
    [item, item],
    [item, null],
    [{ ...item, id: "" }],
    [{ ...item, seeders: -1 }],
    [{ ...item, label: {} }],
  ]) {
    expect(() => validatePlaybackOptions(raw, [embed], allCapabilities)).toThrow();
  }
  for (const source of [
    { kind: "embed", url: embed + ".evil.com" },
    { kind: "embed", url: embed, bridge: "custom" },
    { kind: "magnet", uri: "magnet:?xt=urn:btih:bad" },
    { kind: "magnet", uri: "javascript:x" },
    { kind: "hls", url: "http://a.test" },
    { kind: "mp4", url: "data:,x" },
    { kind: "torrent", url: "file:///a" },
    { kind: "unknown", url: embed },
    { kind: "hls", url: embed, subtitles: Array.from({ length: 2 }) },
    { kind: "hls", url: embed, subtitles: [{ url: "javascript:x" }] },
  ]) {
    expect(() =>
      validatePlaybackOptions([{ ...item, source }], [embed], allCapabilities),
    ).toThrow();
  }
});

test("updates keep compatible edits and default new or incompatible fields", () => {
  const language = { type: "select", key: "language", label: "Language" } as const;
  const enabled = { type: "boolean", key: "enabled", label: "Enabled", default: true } as const;
  expect(
    pluginSettings(
      {
        ...manifest,
        settingsSchema: [
          enabled,
          { ...language, options: [{ label: "English", value: "en" }], default: "en" },
          { type: "text", key: "changed", label: "Changed", default: "new" },
          { type: "text", key: "added", label: "Added", default: "new" },
        ],
      },
      {
        id: manifest.id,
        enabled: false,
        installedAt: 1,
        updatedAt: 1,
        bundleCode: null,
        manifest: {
          ...manifest,
          settingsSchema: [
            enabled,
            { ...language, options: [{ label: "French", value: "fr" }] },
            { type: "secret", key: "changed", label: "Changed" },
            { type: "text", key: "removed", label: "Removed" },
          ],
        },
        settings: { enabled: false, language: "fr", changed: "old", removed: "old" },
      },
    ),
  ).toEqual({ enabled: false, language: "en", changed: "new", added: "new" });
});

test("contract keys canonicalize unordered permissions and object keys while preserving option order", () => {
  const options = [
    { label: "A", value: "a" },
    { label: "B", value: "b" },
  ];
  const field = { type: "select", key: "language", label: "Language", options } as const;
  const original: PluginManifestV1 = {
    ...manifest,
    capabilities: ["source:embed", "source:stream"],
    settingsSchema: [field],
  };
  const key = manifestContractKey(original);
  expect(
    manifestContractKey({
      ...original,
      name: "Renamed",
      permissions: { hosts: [...manifest.permissions.hosts].reverse(), embedOrigins: [] },
      capabilities: ["source:stream", "source:embed"],
      settingsSchema: [
        {
          key: field.key,
          type: field.type,
          label: field.label,
          options: options.map(({ label, value }) => ({ value, label })),
        },
      ],
    }),
  ).toBe(key);
  const changes: Partial<PluginManifestV1>[] = [
    { version: "2.0.0" },
    { entry: "https://plugins.test/b.js" },
    { integrity: "sha256-YWJj" },
    { capabilities: ["source:stream"] },
    { requiresMal: true },
    { permissions: { hosts: [manifest.permissions.hosts[0]] } },
    { permissions: { ...manifest.permissions, needsProxy: true } },
    { permissions: { ...manifest.permissions, embedOrigins: ["https://embed.test"] } },
    { settingsSchema: [] },
    { settingsSchema: [{ ...field, options: [...options].reverse() }] },
    { settingsSchema: [{ ...field, default: "b" }] },
  ];
  for (const change of changes)
    expect(manifestContractKey({ ...original, ...change })).not.toBe(key);
});

test("select settings initialize to the first option and replace obsolete values", () => {
  const next: PluginManifestV1 = {
    ...manifest,
    settingsSchema: [
      {
        type: "select",
        key: "lang",
        label: "Language",
        options: [
          { label: "English", value: "en" },
          { label: "French", value: "fr" },
        ],
      },
    ],
  };
  const previous = {
    id: manifest.id,
    enabled: true,
    installedAt: 1,
    updatedAt: 1,
    bundleCode: null,
    manifest: next,
    settings: { lang: "fr" },
  };
  expect(pluginSettings(next)).toEqual({ lang: "en" });
  expect(pluginSettings(next, previous)).toEqual({ lang: "fr" });
  expect(pluginSettings(next, { ...previous, settings: { lang: "old" } })).toEqual({ lang: "en" });
});
