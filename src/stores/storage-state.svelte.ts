import { normalizeError } from "@/lib/errors";

export class StorageState {
  loading = $state(false);
  error = $state<string | null>(null);
  #revision = 0;

  protected async load<T>(request: Promise<T>, apply: (result: T) => void | Promise<void>) {
    const revision = ++this.#revision;
    this.loading = true;
    this.error = null;
    try {
      const result = await request;
      if (revision === this.#revision) await apply(result);
    } catch (error) {
      if (revision === this.#revision) this.error = normalizeError(error).message;
      throw error;
    } finally {
      if (revision === this.#revision) this.loading = false;
    }
  }
}
