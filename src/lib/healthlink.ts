import fs from 'node:fs/promises';
import path from 'node:path';
import type {
    HealthlinkCandidate,
    HealthlinkDirectoryPayload,
    HealthlinkEntry,
    HealthlinkStatus,
} from './healthlink-shared';

export {
    buildAupdNameSearchUrl,
    normalizeDoctorKey,
    parseDoctorName,
    type HealthlinkCandidate,
    type HealthlinkDirectoryPayload,
    type HealthlinkEntry,
    type HealthlinkStatus,
} from './healthlink-shared';

const DEFAULT_HEALTHLINK_DIR = '/Users/cbasnayake/Documents/Microsaas/Healthlink';

export function getHealthlinkDir(): string {
    return process.env.HEALTHLINK_DIR || DEFAULT_HEALTHLINK_DIR;
}

export function getHealthlinkReportPath(): string {
    return path.join(getHealthlinkDir(), 'healthlink_results.html');
}

function getHealthlinkCachePath(): string {
    return path.join(getHealthlinkDir(), 'healthlink_cache.json');
}

function getHealthlinkLatestPath(): string {
    return path.join(getHealthlinkDir(), 'healthlink_latest.json');
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
    try {
        const raw = await fs.readFile(filePath, 'utf-8');
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

interface RawLatestRow {
    key?: string;
    first_name?: string;
    last_name?: string;
    provider_number?: string;
    status?: HealthlinkStatus;
    edi?: string;
    matched_info?: string;
    match_type?: string;
    hit_count?: number;
    candidates?: Array<{ edi?: string; text?: string }>;
}

interface RawLatestFile {
    generated_at?: string;
    source_file?: string;
    results?: RawLatestRow[];
}

interface RawCacheEntry {
    edi?: string;
    matched_info?: string;
    match_type?: string;
    updated_at?: string;
}

export async function loadHealthlinkDirectory(): Promise<HealthlinkDirectoryPayload> {
    const latest = await readJsonFile<RawLatestFile>(getHealthlinkLatestPath());
    const cache = await readJsonFile<Record<string, RawCacheEntry>>(getHealthlinkCachePath());

    let reportAvailable = false;
    try {
        await fs.access(getHealthlinkReportPath());
        reportAvailable = true;
    } catch {
        reportAvailable = false;
    }

    const entriesByKey: Record<string, HealthlinkEntry> = {};

    if (latest?.results && Array.isArray(latest.results)) {
        for (const row of latest.results) {
            const rawKey = (row.key || '').trim();
            const nameKey =
                row.first_name || row.last_name
                    ? `${(row.first_name || '').trim().toUpperCase()}|${(row.last_name || '').trim().toUpperCase()}|`
                    : '';
            const primaryKey = rawKey || nameKey;
            if (!primaryKey) continue;

            const entry: HealthlinkEntry = {
                key: primaryKey,
                status: row.status || 'missing',
                edi: (row.edi || '').trim(),
                matchedInfo: (row.matched_info || '').trim(),
                matchType: row.match_type || undefined,
                hitCount: typeof row.hit_count === 'number' ? row.hit_count : undefined,
                candidates: Array.isArray(row.candidates)
                    ? row.candidates
                          .map((c) => ({
                              edi: (c.edi || '').trim(),
                              text: (c.text || '').trim(),
                          }))
                          .filter((c) => c.edi || c.text)
                    : [],
            };

            entriesByKey[primaryKey] = entry;
            if (nameKey && nameKey !== primaryKey && !entriesByKey[nameKey]) {
                entriesByKey[nameKey] = entry;
            }
        }
    }

    if (cache && typeof cache === 'object') {
        for (const [key, val] of Object.entries(cache)) {
            const edi = (val?.edi || '').trim();
            if (!edi) continue;
            const prev = entriesByKey[key];
            entriesByKey[key] = {
                key,
                status: 'cached',
                edi,
                matchedInfo: (val?.matched_info || prev?.matchedInfo || '').trim(),
                matchType: val?.match_type || prev?.matchType || 'cached',
                hitCount: 1,
                candidates: [],
            };
        }
    }

    return {
        generatedAt: latest?.generated_at || null,
        sourceFile: latest?.source_file || null,
        reportAvailable,
        entriesByKey,
    };
}

export async function saveHealthlinkSelection(
    key: string,
    edi: string,
    matchedInfo: string
): Promise<void> {
    const cleanKey = key.trim();
    const cleanEdi = edi.trim();
    if (!cleanKey || !cleanEdi) {
        throw new Error('Both key and edi are required.');
    }

    const cachePath = getHealthlinkCachePath();
    const existing = (await readJsonFile<Record<string, RawCacheEntry>>(cachePath)) || {};
    existing[cleanKey] = {
        edi: cleanEdi,
        matched_info: matchedInfo.trim(),
        match_type: 'manual',
        updated_at: new Date().toISOString(),
    };

    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmpPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf-8');
    await fs.rename(tmpPath, cachePath);
}
