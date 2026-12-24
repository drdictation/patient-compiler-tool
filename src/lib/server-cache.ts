import 'server-only';

interface CacheEntry<T> {
    value: T;
    expiresAt: number;
}

interface CacheStore {
    entries: Map<string, CacheEntry<unknown>>;
    inflight: Map<string, Promise<unknown>>;
}

declare global {
    // eslint-disable-next-line no-var
    var __pctServerCache: CacheStore | undefined;
}

function getStore(): CacheStore {
    if (!globalThis.__pctServerCache) {
        globalThis.__pctServerCache = {
            entries: new Map(),
            inflight: new Map(),
        };
    }
    return globalThis.__pctServerCache;
}

export async function getCached<T>(
    key: string,
    ttlMs: number,
    fetcher: () => Promise<T>
): Promise<T> {
    const store = getStore();
    const now = Date.now();
    const existing = store.entries.get(key);
    if (existing && existing.expiresAt > now) {
        return existing.value as T;
    }

    const inflight = store.inflight.get(key);
    if (inflight) {
        return inflight as Promise<T>;
    }

    const promise = fetcher()
        .then((value) => {
            store.entries.set(key, {
                value,
                expiresAt: Date.now() + ttlMs,
            });
            return value;
        })
        .finally(() => {
            store.inflight.delete(key);
        });

    store.inflight.set(key, promise);
    return promise;
}

export function invalidateCachePrefix(prefix: string): void {
    const store = getStore();
    for (const key of store.entries.keys()) {
        if (key.startsWith(prefix)) {
            store.entries.delete(key);
        }
    }
    for (const key of store.inflight.keys()) {
        if (key.startsWith(prefix)) {
            store.inflight.delete(key);
        }
    }
}

export function invalidateDashboardCache(): void {
    invalidateCachePrefix('dashboard:');
    invalidateCachePrefix('search:');
}

export function invalidatePatientCache(patientId?: string): void {
    if (patientId) {
        invalidateCachePrefix(`patient:${patientId}:`);
    } else {
        invalidateCachePrefix('patient:');
    }
    invalidateDashboardCache();
}

export function invalidateRosterCache(): void {
    invalidateCachePrefix('roster:');
}

export function invalidateAllCaches(): void {
    const store = getStore();
    store.entries.clear();
    store.inflight.clear();
}
