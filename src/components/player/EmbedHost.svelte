<script lang="ts">
  import {
    parseEmbedMessage,
    sendCommand,
    type EmbedCommand,
    type EmbedEvent,
    type EmbedSource,
  } from "@/lib/player/embed-bridge";

  let {
    url,
    bridge = "none",
    title,
    signal,
    onEvent,
  }: {
    url: string;
    bridge?: EmbedSource["bridge"];
    title: string;
    signal: AbortSignal;
    onEvent: (event: EmbedEvent, send: (command: EmbedCommand) => void) => void;
  } = $props();

  let iframe = $state<HTMLIFrameElement>();

  $effect(() => {
    const frame = iframe;
    const origin = new URL(url).origin;
    const protocol = bridge;
    const active = signal;
    if (!frame || protocol === "none" || active.aborted) return;

    const send = (command: EmbedCommand) => sendCommand(frame, origin, command, protocol);
    const receive = (message: MessageEvent<unknown>) => {
      const event = parseEmbedMessage(message, frame, origin, protocol);
      if (event) onEvent(event, send);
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
