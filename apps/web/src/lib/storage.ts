import { Debouncer } from "@tanstack/react-pacer";

export interface StateStorage<R = unknown> {
  getItem: (name: string) => string | null | Promise<string | null>;
  setItem: (name: string, value: string) => R;
  removeItem: (name: string) => R;
}

export interface DeferredStorage<TValue> {
  getItem: (name: string) => string | null | Promise<string | null>;
  setItem: (name: string, value: TValue) => void;
  removeItem: (name: string) => void;
  /** Returns false when `serialize` deferred the pending write. */
  flush: () => boolean;
}

export function createMemoryStorage(): StateStorage {
  const store = new Map<string, string>();
  return {
    getItem: (name) => store.get(name) ?? null,
    setItem: (name, value) => {
      store.set(name, value);
    },
    removeItem: (name) => {
      store.delete(name);
    },
  };
}

function isStateStorage(
  storage: Partial<StateStorage> | null | undefined,
): storage is StateStorage {
  return (
    storage !== null &&
    storage !== undefined &&
    typeof storage.getItem === "function" &&
    typeof storage.setItem === "function" &&
    typeof storage.removeItem === "function"
  );
}

export function resolveStorage(storage: Partial<StateStorage> | null | undefined): StateStorage {
  return isStateStorage(storage) ? storage : createMemoryStorage();
}

export function createDeferredStorage<TValue>(
  baseStorage: Partial<StateStorage> | null | undefined,
  serialize: (value: TValue) => string | null,
  debounceMs: number = 300,
): DeferredStorage<TValue> {
  const resolvedStorage = resolveStorage(baseStorage);
  let pending: { name: string; value: TValue } | undefined;
  const writePending = () => {
    if (!pending) return true;
    const text = serialize(pending.value);
    if (text === null) return false;
    resolvedStorage.setItem(pending.name, text);
    pending = undefined;
    return true;
  };
  const debouncedSetItem = new Debouncer(writePending, { wait: debounceMs });

  return {
    getItem: (name) => resolvedStorage.getItem(name),
    setItem: (name, value) => {
      pending = { name, value };
      debouncedSetItem.maybeExecute();
    },
    removeItem: (name) => {
      debouncedSetItem.cancel();
      pending = undefined;
      resolvedStorage.removeItem(name);
    },
    flush: () => {
      debouncedSetItem.cancel();
      return writePending();
    },
  };
}
