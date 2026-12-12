import { settingsStore } from "@/stores/settings.svelte";
import type { InstalledPluginRecord, PlaybackOption, ResolveRequest } from "@/types/plugin";
import { loadPluginCode } from "./catalog";
import { isHostPermitted, parsePluginUrl, validatePlaybackOptions } from "./manifest";
import { sandboxHtml } from "./sandbox-html";

const resolutionTimeoutMs = 15_000;

export function createPluginBroker(
  plugin: InstalledPluginRecord,
  caller: AbortSignal,
  proxyUrl = "",
  timeoutMs = resolutionTimeoutMs,
) {
  const { permissions, capabilities } = plugin.manifest;
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, caller]);
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Plugin timed out", "TimeoutError"));
  }, timeoutMs);

  async function forward(url: string, init: RequestInit = {}) {
    signal.throwIfAborted();
    if (!isHostPermitted(url, permissions.hosts)) throw new Error("Host not permitted");
    let target = url;
    if (permissions.needsProxy && proxyUrl) {
      const proxy = parsePluginUrl(proxyUrl);
      if (!proxy) throw new Error("Invalid proxy URL");
      proxy.searchParams.set("url", url);
      target = proxy.href;
    }

    const headers = new Headers(init.headers);
    const authorization = headers.get("Authorization");
    if (
      authorization !== null &&
      (!authorization || authorization !== plugin.settings.authorization)
    ) {
      throw new Error("Authorization not configured");
    }
    for (const name of headers.keys()) {
      if (/^(cookie2?|proxy-.*|sec-.*|host|origin|referer)$/i.test(name)) {
        throw new Error("Forbidden request header");
      }
    }
    return fetch(target, {
      method: init.method,
      headers,
      body: init.body,
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
  }

  function run(port: MessagePort): Promise<PlaybackOption[]> {
    return new Promise((resolve, reject) => {
      signal.throwIfAborted();
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      port.onmessageerror = () => reject(new Error("Unreadable plugin message"));
      port.onmessage = async ({ data }) => {
        if (signal.aborted) return;
        try {
          if (data?.type === "error") throw new Error(String(data.error));
          if (data?.type === "result") {
            resolve(
              validatePlaybackOptions(data.options, permissions.embedOrigins ?? [], capabilities),
            );
            return;
          }
          if (data?.type !== "fetch" || !Number.isSafeInteger(data.id)) {
            throw new Error("Invalid plugin message");
          }
          const { id, url, init } = data;
          try {
            const response = await forward(url, init);
            const body = response.body === null ? null : await response.arrayBuffer();
            signal.throwIfAborted();
            port.postMessage(
              {
                id,
                body,
                init: {
                  status: response.status,
                  statusText: response.statusText,
                  headers: [...response.headers],
                },
              },
              body ? [body] : [],
            );
          } catch (error) {
            if (!signal.aborted) port.postMessage({ id, error: String(error) });
          }
        } catch (error) {
          reject(error);
        }
      };
    });
  }

  function dispose() {
    clearTimeout(timer);
    controller.abort();
  }

  return { signal, run, dispose };
}

export async function resolveFromPlugin(
  plugin: InstalledPluginRecord,
  request: ResolveRequest,
  signal: AbortSignal,
): Promise<PlaybackOption[]> {
  signal.throwIfAborted();
  const proxyUrl = plugin.manifest.permissions.needsProxy
    ? settingsStore.settings.corsProxyUrl
    : "";
  const broker = createPluginBroker(plugin, signal, proxyUrl);
  try {
    const code = await loadPluginCode(plugin.manifest, broker.signal, plugin.bundleCode);
    const nonce = crypto.randomUUID();
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.srcdoc = sandboxHtml(nonce);
    const { port1, port2 } = new MessageChannel();
    try {
      frame.onload = () => {
        try {
          frame.contentWindow!.postMessage(
            {
              nonce,
              code,
              request: {
                catalog: {
                  anilistId: request.catalog.anilistId,
                  malId: request.catalog.malId,
                  titles: [...request.catalog.titles],
                },
                episode: request.episode,
              },
              settings: { ...plugin.settings },
            },
            "*",
            [port2],
          );
        } catch (error) {
          port2.postMessage({ type: "error", error: String(error) });
        }
      };
      frame.onerror = () => port2.postMessage({ type: "error", error: "Sandbox failed to load" });
      document.body.append(frame);
      return await broker.run(port1);
    } finally {
      frame.onload = frame.onerror = null;
      port1.postMessage({ type: "stop" });
      port1.close();
      port2.close();
      frame.remove();
    }
  } finally {
    broker.dispose();
  }
}
