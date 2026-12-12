<script lang="ts">
  import { normalizeError } from "@/lib/errors";
  import { pluginsStore } from "@/stores/plugins.svelte";
  import type { InstalledPluginRecord } from "@/types/plugin";

  let { plugin }: { plugin: InstalledPluginRecord } = $props();
  let saved = $state(false);
  let saving = $state(false);
  let error = $state("");
  let draft = $state.raw<InstalledPluginRecord>();
  const editing = $derived(draft ?? plugin);
  const fields = $derived(editing.manifest.settingsSchema ?? []);

  function edit() {
    draft ??= plugin;
    saved = false;
    error = "";
  }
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
    error = "";
    saved = false;
    saving = true;
    try {
      await pluginsStore.updateSettings(editing.id, editing.updatedAt, nextSettings);
      draft = undefined;
      saved = true;
    } catch (reason) {
      error = normalizeError(reason).message;
      if (editing.updatedAt !== plugin.updatedAt) draft = undefined;
    } finally {
      saving = false;
    }
  }
</script>

<form class="mt-4 space-y-4 text-sm" onsubmit={save} oninput={edit}>
  {#key editing.updatedAt}
    <fieldset class="space-y-3" disabled={saving}>
      {#each fields as field (field.key)}
        {@const value = editing.settings[field.key] ?? field.default}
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
  {/key}
  {#if error}<p role="alert" class="text-rose-700 dark:text-rose-300">{error}</p>{/if}
  {#if fields.some((field) => field.type === "secret")}
    <p class="text-xs text-neutral-600 dark:text-neutral-400">
      Secrets are stored unencrypted in this browser and shared with this extension.
      {#if editing.manifest.permissions.needsProxy}Your configured proxy can read its requests.{/if}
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
