import { normalizeError } from "@/lib/errors";

export class StorageState {
  loading = $state(false);
  error = $state<string | null>(null);
  #revision = 0;

  #active = 0;

  #begin() {
    if (this.#active++ === 0) this.error = null;
    this.loading = true;
  }

  protected async load<T>(request: Promise<T>, apply: (result: T) => void) {
    const revision = ++this.#revision;
    this.#begin();
    try {
      const result = await request;
      if (revision === this.#revision) apply(result);
    } catch (error) {
      if (revision === this.#revision) this.error = normalizeError(error).message;
      throw error;
    } finally {
      this.loading = --this.#active > 0;
    }
  }

  protected async mutate<T>(request: Promise<T>, refresh: (result: T) => void | Promise<void>) {
    this.#begin();
    try {
      const result = await request;
      await refresh(result);
      return result;
    } catch (error) {
      this.error = normalizeError(error).message;
      throw error;
    } finally {
      this.loading = --this.#active > 0;
    }
  }
}
