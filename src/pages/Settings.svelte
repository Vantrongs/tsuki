<script lang="ts">
  import Icon from "@/components/Icon.svelte";
  import Toggle from "@/components/Toggle.svelte";
  import { normalizeError } from "@/lib/errors";
  import { testWebtorConnection } from "@/lib/player/webtor";
  import { settingsStore } from "@/stores/settings.svelte";
  import type { ThemePreference } from "@/types/storage";

  const settings = $derived(settingsStore.settings);
  const control =
    "min-w-0 rounded-lg border border-neutral-300 bg-white px-3 py-2 text-base dark:border-neutral-700 dark:bg-neutral-900";
  const switches = [
    { key: "transitions", label: "Transitions" },
    { key: "hideEpisodeImages", label: "Hide Episode Thumbnails" },
    { key: "confirmDelete", label: "Confirm History Delete" },
  ] as const;

  type Field = "webtorBaseUrl" | "webtorApiKey" | "corsProxyUrl" | "catalogUrl";
  const drafts = $state<Partial<Record<Field, { value: string }>>>({});
  const baseUrl = $derived(drafts.webtorBaseUrl?.value ?? settings.webtorBaseUrl);
  const apiKey = $derived(drafts.webtorApiKey?.value ?? settings.webtorApiKey);

  async function save(field: Field) {
    const draft = drafts[field];
    if (!draft) return;
    try {
      await settingsStore.update({ [field]: draft.value.trim() });
    } catch {
      // The store exposes the failure in the settings alert.
    } finally {
      if (drafts[field] === draft) delete drafts[field];
    }
  }

  let reveal = $state(false);
  let checking = $state(false);
  let result = $state<{ ok: boolean; message: string } | null>(null);
  let request: AbortController | undefined;

  $effect(() => {
    void baseUrl;
    void apiKey;
    result = null;
    checking = false;
    return () => request?.abort();
  });

  async function testConnection() {
    request = new AbortController();
    const { signal } = request;
    result = null;
    checking = true;
    try {
      const probe = await testWebtorConnection({ baseUrl, apiKey }, signal);
      if (!signal.aborted) {
        result = probe.ok ? { ok: true, message: "Connected to Webtor." } : probe;
      }
    } catch (error) {
      if (!signal.aborted) result = { ok: false, message: normalizeError(error).message };
    } finally {
      if (!signal.aborted) checking = false;
    }
  }
</script>

<div class="mx-auto max-w-2xl">
  <h1>Settings</h1>
  {#if settingsStore.error}
    <p role="alert" class="mt-4 text-sm text-rose-700 dark:text-rose-300">{settingsStore.error}</p>
  {/if}
  <section class="mt-9" aria-labelledby="appearance">
    <h2 id="appearance" class="text-xl font-semibold">Appearance &amp; Behavior</h2>
    <div class="mt-3 divide-y divide-neutral-200 dark:divide-neutral-800">
      <label class="flex items-center justify-between gap-4 py-4">
        Theme
        <select
          class={control}
          value={settings.theme}
          onchange={(event) =>
            settingsStore.update({ theme: event.currentTarget.value as ThemePreference })}
        >
          <option value="system">System</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </label>
      {#each switches as item (item.key)}
        <Toggle
          label={item.label}
          checked={settings[item.key]}
          onChange={(checked) => settingsStore.update({ [item.key]: checked })}
        />
      {/each}
      <label class="flex items-center justify-between gap-4 py-4">
        History Page Size
        <select
          class={control}
          value={settings.historyPageSize}
          onchange={(event) =>
            settingsStore.update({ historyPageSize: Number(event.currentTarget.value) })}
        >
          {#each [12, 24, 36, 48] as size}
            <option value={size}>{size}</option>
          {/each}
        </select>
      </label>
    </div>
  </section>

  <section class="mt-10 space-y-5" aria-labelledby="networking">
    <h2 id="networking" class="text-xl font-semibold">Self-Hosted Webtor &amp; Networking</h2>
    <div>
      <label for="webtor-url" class="block font-medium">Webtor base URL</label>
      <input
        id="webtor-url"
        type="url"
        class={`${control} mt-2 w-full`}
        placeholder="https://webtor.example.com"
        value={baseUrl}
        oninput={(event) => (drafts.webtorBaseUrl = { value: event.currentTarget.value })}
        onchange={() => save("webtorBaseUrl")}
        aria-describedby="webtor-help"
      />
      <p id="webtor-help" class="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
        Use HTTPS or a local server such as http://localhost:8080.
      </p>
    </div>
    <div>
      <label for="webtor-key" class="block font-medium">Webtor API key</label>
      <div class="mt-2 flex gap-2">
        <input
          id="webtor-key"
          type={reveal ? "text" : "password"}
          class={`${control} flex-1`}
          autocomplete="off"
          spellcheck="false"
          value={apiKey}
          oninput={(event) => (drafts.webtorApiKey = { value: event.currentTarget.value })}
          onchange={() => save("webtorApiKey")}
          aria-describedby="storage-note"
        />
        <button
          type="button"
          class="rounded-lg p-3 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          aria-label={reveal ? "Hide API key" : "Show API key"}
          onclick={() => (reveal = !reveal)}
        >
          <Icon name={reveal ? "eye-off" : "eye"} />
        </button>
      </div>
      <p id="storage-note" class="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
        Tsuki stores this key unencrypted in this browser’s IndexedDB. Anyone with access to this
        browser profile can read it.
      </p>
    </div>
    <div>
      <button
        type="button"
        disabled={checking}
        class="inline-flex items-center gap-2 rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-rose-800 disabled:opacity-70"
        onclick={testConnection}
      >
        <Icon
          name={checking ? "loader" : "refresh"}
          size={16}
          class={checking ? "animate-spin" : ""}
        />
        Test Webtor Connection
      </button>
      <p role="status" class="mt-2 min-h-5 text-sm wrap-anywhere">
        {#if checking}
          Connecting…
        {:else if result}
          <span
            class={result.ok
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-rose-700 dark:text-rose-300"}
          >
            {result.message}
          </span>
        {/if}
      </p>
    </div>
    <label class="block">
      CORS proxy URL (optional)
      <input
        type="url"
        class={`${control} mt-2 w-full`}
        placeholder="https://proxy.example.com"
        value={drafts.corsProxyUrl?.value ?? settings.corsProxyUrl}
        oninput={(event) => (drafts.corsProxyUrl = { value: event.currentTarget.value })}
        onchange={() => save("corsProxyUrl")}
      />
    </label>
    <label class="block">
      Plugin catalog URL
      <input
        type="url"
        class={`${control} mt-2 w-full`}
        placeholder="https://example.com/catalog.json"
        value={drafts.catalogUrl?.value ?? settings.catalogUrl}
        oninput={(event) => (drafts.catalogUrl = { value: event.currentTarget.value })}
        onchange={() => save("catalogUrl")}
      />
    </label>
  </section>
  <p class="mt-10 text-sm text-neutral-500">tsuki · {__GIT_SHA__}</p>
</div>
