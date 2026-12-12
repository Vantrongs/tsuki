<script lang="ts">
  import {
    parseEmbedMessage,
    sendCommand,
    type EmbedEvent,
    type EmbedSource,
  } from "@/lib/player/embed-bridge";

  let {
    url,
    bridge = "none",
    title,
    resumeAt,
    signal,
    onEvent,
  }: {
    url: string;
    bridge?: EmbedSource["bridge"];
    title: string;
    resumeAt: number;
    signal: AbortSignal;
    onEvent: (event: EmbedEvent) => void;
  } = $props();

  let iframe = $state<HTMLIFrameElement>();

  $effect(() => {
    const frame = iframe;
    const origin = new URL(url).origin;
    const protocol = bridge;
    const position = resumeAt;
    const active = signal;
    if (!frame || protocol === "none" || active.aborted) return;

    let resumed = false;
    const receive = (message: MessageEvent<unknown>) => {
      const event = parseEmbedMessage(message, frame, origin, protocol);
      if (!event) return;
      const ready =
        protocol === "kodik"
          ? event.type === "play" || event.type === "time"
          : event.type === "ready";
      if (ready && !resumed && position > 0) {
        resumed = true;
        sendCommand(frame, origin, { method: "seek", seconds: position }, protocol);
        if (event.type === "time" && event.positionSec !== undefined) return;
      }
      onEvent(event);
    };
    window.addEventListener("message", receive, { signal: active });
    return () => window.removeEventListener("message", receive);
  });
</script>

{#key url}
  <iframe
    bind:this={iframe}
    src={url}
    {title}
    class="aspect-video w-full rounded-xl border-0 bg-black"
    sandbox="allow-scripts allow-same-origin allow-presentation allow-forms allow-popups"
    allow="fullscreen; autoplay; encrypted-media"
    referrerpolicy="no-referrer"
    allowfullscreen
  ></iframe>
{/key}
