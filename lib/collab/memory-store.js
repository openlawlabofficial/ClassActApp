/**
 * An in-memory store with the reducer's interface, ordered by key like
 * Hyperbee. Used by tests and by tools that replay operations.
 */
export function createMemoryStore() {
  const map = new Map();
  const clone = (value) => (value === undefined ? undefined : structuredClone(value));
  return {
    map,
    async get(key) {
      return map.has(key) ? clone(map.get(key)) : null;
    },
    async put(key, value) {
      map.set(key, clone(value));
    },
    async del(key) {
      map.delete(key);
    },
    async list(prefix, { lt = null } = {}) {
      return [...map.keys()]
        .filter((key) => key.startsWith(prefix) && (lt === null || key < lt))
        .sort()
        .map((key) => ({ key, value: clone(map.get(key)) }));
    },
    snapshot() {
      return Object.fromEntries([...map.entries()].sort(([a], [b]) => (a < b ? -1 : 1)));
    },
  };
}
