const workerScript = `
self.onmessage = async ({ data: { code, request, settings } }) => {
  let sequence = 0;
  const pending = new Map();
  self.onmessage = ({ data }) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error) call.reject(new Error(data.error));
    else {
      try {
        call.resolve(new Response(data.body, data.init));
      } catch (error) {
        call.reject(error);
      }
    }
  };
  self.tsuki = Object.freeze({
    fetch(url, init = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        const headers = [...new Headers(init.headers)];
        self.postMessage({
          type: "fetch", id, url: String(url),
          init: { method: init.method, headers, body: init.body }
        });
        pending.set(id, { resolve, reject });
      });
    }
  });
  const bytes = new TextEncoder().encode(code);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  try {
    const plugin = await import("data:text/javascript;base64," + btoa(binary));
    const options = await plugin.resolve(request, { settings, fetch: self.tsuki.fetch, tsuki: self.tsuki });
    self.postMessage({ type: "result", options });
  } catch (error) {
    self.postMessage({ type: "error", error: String(error) });
  }
};
`;

export function sandboxHtml(nonce: string) {
  return `<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob: data:; worker-src blob:; connect-src 'none';">
<script>
function start(event) {
  if (event.source !== parent || event.data?.nonce !== ${JSON.stringify(nonce)} || !event.ports[0]) return;
  removeEventListener("message", start);
  const port = event.ports[0];
  const { code, request, settings } = event.data;
  let worker, url;
  function stop() {
    worker?.terminate();
    if (url) URL.revokeObjectURL(url);
    port.close();
    removeEventListener("pagehide", stop);
  }
  function finish(data) {
    port.postMessage(data);
    stop();
  }
  addEventListener("pagehide", stop);
  try {
    url = URL.createObjectURL(new Blob([${JSON.stringify(workerScript)}], { type: "text/javascript" }));
    worker = new Worker(url);
    worker.onmessage = ({ data }) => {
      if (data?.type === "fetch") port.postMessage(data);
      else finish(data);
    };
    worker.onerror = (error) => {
      error.preventDefault();
      finish({ type: "error", error: error.message || "Worker failed" });
    };
    worker.onmessageerror = () => finish({ type: "error", error: "Unreadable worker message" });
    port.onmessage = ({ data }) => {
      if (data.type === "stop") stop();
      else worker.postMessage(data, data.body ? [data.body] : []);
    };
    worker.postMessage({ code, request, settings });
  } catch (error) {
    finish({ type: "error", error: String(error) });
  }
}
addEventListener("message", start);
</script>`;
}
