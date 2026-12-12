<script lang="ts">
  import { pluginsStore } from "@/stores/plugins.svelte";
  import type { InstalledPluginRecord } from "@/types/plugin";

  let { plugin }: { plugin: InstalledPluginRecord } = $props();
  let saved = $state(false);
  let saving = $state(false);
  const fields = $derived(plugin.manifest.settingsSchema ?? []);
  const control =
    "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 dark:border-neutral-700 dark:bg-neutral-950";

  async function save(event: SubmitEvent & { currentTarget: HTMLFormElement }) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const nextSettings: InstalledPluginRecord["settings"] = {};
    for (const field of fields) {
      nextSettings[field.key] =
        field.type === "boolean" ? data.has(field.key) : String(data.get(field.key) ?? "");
    }
    saving = true;
    try {
      await pluginsStore.updateSettings(plugin.id, nextSettings);
      saved = true;
    } finally {
      saving = false;
    }
  }
</script>

<form class="mt-4 space-y-4 text-sm" onsubmit={save} oninput={() => (saved = false)}>
  <fieldset class="space-y-3" disabled={saving}>
    {#each fields as field (field.key)}
      {@const value = plugin.settings[field.key] ?? field.default}
      {#if field.type === "boolean"}
        <label class="flex items-center gap-2">
          <input
            type="checkbox"
            class="size-4 accent-rose-600"
            name={field.key}
            checked={value === true}
          />
          {field.label}
        </label>
      {:else}
        <label class="block space-y-1.5">
          <span class="block font-medium">{field.label}</span>
          {#if field.type === "select"}
            <select class={control} name={field.key} value={value ?? field.options?.[0]?.value}>
              {#each field.options ?? [] as option (option.value)}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          {:else}
            <input
              class={control}
              type={field.type === "secret" ? "password" : field.type}
              autocomplete={field.type === "secret" ? "new-password" : "off"}
              name={field.key}
              value={value ?? ""}
              placeholder={field.placeholder}
            />
          {/if}
        </label>
      {/if}
    {/each}
  </fieldset>
  {#if fields.some((field) => field.type === "secret")}
    <p class="text-xs text-neutral-600 dark:text-neutral-400">
      Secrets are stored unencrypted in this browser and shared with this extension.
      {#if plugin.manifest.permissions.needsProxy}Your configured proxy can read its requests.{/if}
    </p>
  {/if}
  <div class="flex flex-wrap items-center gap-3">
    <button
      class="rounded-lg bg-rose-600 px-4 py-2 font-medium text-white hover:bg-rose-700 disabled:opacity-60"
      disabled={saving}
    >
      Save settings
    </button>
    <span role="status">{saving ? "Saving…" : saved ? "Saved" : ""}</span>
  </div>
</form>
