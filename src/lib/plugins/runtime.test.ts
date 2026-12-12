import { afterEach, expect, mock, spyOn, test } from "bun:test";
import type { InstalledPluginRecord, PlaybackOption } from "@/types/plugin";
mock.module("@/stores/settings.svelte", () => ({
  settingsStore: { settings: { corsProxyUrl: "" } },
}));
const { createPluginBroker, resolveFromPlugin } = await import("./runtime");

const url = "https://api.test/path?q=a&b=x";
const plugin: InstalledPluginRecord = {
  id: "demo",
  enabled: true,
  installedAt: 0,
  updatedAt: 0,
  settings: {},
  bundleCode: null,
  manifest: {
    schemaVersion: 1,
    id: "demo",
    name: "Demo",
    authors: [],
    languages: [],
    version: "1.0.0",
    entry: "https://plugins.test/demo.js",
    capabilities: ["source:embed"],
    permissions: { hosts: ["https://api.test"], embedOrigins: ["https://embed.test"] },
  },
};

afterEach(() => mock.restore());

function session(record = plugin, proxy?: string, timeout?: number) {
  const caller = new AbortController();
  const broker = createPluginBroker(record, caller.signal, proxy, timeout);
  const { port1, port2 } = new MessageChannel();
  const result = broker.run(port1).finally(() => {
    broker.dispose();
    port1.close();
    port2.close();
  });
  function rpc(target: string, init?: RequestInit) {
    return new Promise<MessageEvent["data"]>((resolve) => {
      port2.onmessage = ({ data }) => resolve(data);
      port2.postMessage({ type: "fetch", id: 1, url: target, init });
    });
  }
  function finish(options: unknown = []) {
    port2.postMessage({ type: "result", options });
    return result;
  }
  return { caller, rpc, finish, result, port2, signal: broker.signal };
}

test("denies undeclared destinations, userinfo, cookies and arbitrary authorization", async () => {
  const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(new Response());
  const client = session();
  for (const host of ["https://api.test@evil.test/", "https://evil.test/", "data:,url"]) {
    expect((await client.rpc(host)).error).toContain("Host not permitted");
  }
  expect((await client.rpc(url, { headers: { authorization: "Bearer no" } })).error).toContain(
    "Authorization",
  );
  expect((await client.rpc(url, { headers: { Cookie: "token" } })).error).toContain("Forbidden");
  expect(fetcher).not.toHaveBeenCalled();
  expect(await client.finish()).toEqual([]);
});

test("forwards configured authorization, omits credentials and transfers the response", async () => {
  const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(
    new Response("Hello", { status: 201 }),
  );
  const client = session(
    { ...plugin, settings: { authorization: "Bearer key" } },
    "https://proxy.test",
  );
  const reply = await client.rpc(url, {
    credentials: "include",
    redirect: "follow",
    method: "POST",
    body: "payload",
    headers: { Authorization: "Bearer key" },
  });
  expect(fetcher).toHaveBeenCalledWith(
    url,
    expect.objectContaining({
      credentials: "omit",
      redirect: "error",
      method: "POST",
      body: "payload",
      signal: client.signal,
    }),
  );
  expect(reply.init.status).toBe(201);
  expect(new TextDecoder().decode(reply.body)).toBe("Hello");
  const option: PlaybackOption = {
    id: "1",
    label: "Dub",
    source: { kind: "embed", url: "https://embed.test/1" },
  };
  expect(await client.finish([option])).toEqual([option]);
  expect(client.signal.aborted).toBe(true);
});

test("applies an optional proxy only after checking the original host", async () => {
  const record = {
    ...plugin,
    manifest: {
      ...plugin.manifest,
      permissions: { ...plugin.manifest.permissions, needsProxy: true },
    },
  };
  const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  const client = session(record, "https://proxy.test/pass?key=a");
  expect((await client.rpc("https://evil.test")).error).toContain("Host");
  expect((await client.rpc(url)).body).toBeNull();
  expect(fetcher).toHaveBeenCalledWith(
    "https://proxy.test/pass?key=a&url=" + encodeURIComponent(url),
    expect.anything(),
  );
  await client.finish();
  const direct = session(record);
  await direct.rpc(url);
  expect(fetcher).toHaveBeenLastCalledWith(url, expect.anything());
  await direct.finish();
});

test("rejects mixed results outside each single-capability manifest", async () => {
  const sources = {
    "source:embed": { kind: "embed", url: "https://embed.test/1" },
    "source:stream": { kind: "mp4", url },
    "source:torrent": { kind: "torrent", url },
  } as const;
  for (const capability of ["source:embed", "source:stream", "source:torrent"] as const) {
    const record = { ...plugin, manifest: { ...plugin.manifest, capabilities: [capability] } };
    const allowed = { id: "1", label: "Allowed", source: sources[capability] };
    expect(await session(record).finish([allowed])).toEqual([allowed]);
    for (const source of Object.values(sources)) {
      if (source !== allowed.source)
        await expect(
          session(record).finish([allowed, { id: "2", label: "Other", source }]),
        ).rejects.toThrow("Invalid playback");
    }
  }
});

test("rejects invalid results and worker errors", async () => {
  await expect(
    session().finish([
      {
        id: "1",
        label: "Dub",
        source: {
          kind: "embed",
          url: "https://elsewhere.test",
        },
      },
    ]),
  ).rejects.toThrow("Invalid playback");
  const client = session();
  client.port2.postMessage({ type: "error", error: "Plugin failed" });
  await expect(client.result).rejects.toThrow("Plugin failed");
});

test("caller cancellation aborts the in-flight host fetch", async () => {
  const client = session();
  const target: { fetch: (url: string, init?: RequestInit) => Promise<Response> } = globalThis;
  const started = new Promise<AbortSignal>((ready) => {
    spyOn(target, "fetch").mockImplementationOnce((_input, init) => {
      const signal = init!.signal!;
      ready(signal);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    });
  });
  void client.rpc(url);
  const signal = await started;
  client.caller.abort(new Error("Cancelled"));
  await expect(client.result).rejects.toThrow("Cancelled");
  expect(signal.aborted).toBe(true);
});

test("times out even if a worker never posts a message", async () => {
  const client = session(plugin, "", 10);
  await expect(client.result).rejects.toThrow("timed out");
  expect(client.signal.reason.name).toBe("TimeoutError");
});

test("verifies missing and cached bundles before creating any iframe", async () => {
  const request = { catalog: { anilistId: 1, malId: null, titles: [] }, episode: 1 };
  const record = { ...plugin, manifest: { ...plugin.manifest, integrity: "sha256-AAAA" } };
  const fetcher = spyOn(globalThis, "fetch").mockResolvedValue(new Response("export {}"));
  const { signal } = new AbortController();
  await expect(resolveFromPlugin(record, request, signal)).rejects.toThrow("integrity");
  await expect(
    resolveFromPlugin({ ...record, bundleCode: "changed" }, request, signal),
  ).rejects.toThrow("integrity");
  await expect(resolveFromPlugin(record, request, AbortSignal.abort())).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test("same-version permission changes take effect in the next broker", async () => {
  const record: InstalledPluginRecord = {
    ...plugin,
    manifest: { ...plugin.manifest, permissions: { hosts: [] } },
  };
  const client = session(record);
  expect((await client.rpc(url)).error).toContain("Host not permitted");
  await expect(
    client.finish([
      { id: "1", label: "Video", source: { kind: "embed", url: "https://embed.test/1" } },
    ]),
  ).rejects.toThrow("Invalid playback");
});
