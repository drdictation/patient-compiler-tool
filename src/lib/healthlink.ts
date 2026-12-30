import fs from 'node:fs/promises';
import path from 'node:path';
import { supabase } from './supabase';
import {
    buildAupdNameSearchUrl,
    normalizeDoctorKey,
    type HealthlinkCandidate,
    type HealthlinkDirectoryPayload,
    type HealthlinkEntry,
    type HealthlinkStatus,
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

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
    if (!error) return false;
    if (error.code === '42P01' || error.code === 'PGRST205') return true;
    const msg = (error.message || '').toLowerCase();
    return (
        (msg.includes('healthlink_directory') && msg.includes('does not exist')) ||
        msg.includes('could not find the table') ||
        msg.includes('schema cache')
    );
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
    try {
        const raw = await fs.readFile(filePath, 'utf-8');
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

interface RawSupabaseRow {
    doctor_key: string;
    doctor_name?: string | null;
    provider_number?: string | null;
    practice_name?: string | null;
    suburb?: string | null;
    postcode?: string | null;
    status?: HealthlinkStatus | null;
    edi?: string | null;
    matched_info?: string | null;
    match_type?: string | null;
    hit_count?: number | null;
    candidates?: Array<{ edi?: string; text?: string }> | null;
    source_file?: string | null;
    updated_at?: string | null;
}

interface RawLatestRow {
    key?: string;
    first_name?: string;
    last_name?: string;
    provider_number?: string;
    practice_name?: string;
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

function normalizeCandidates(raw: unknown): HealthlinkCandidate[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((c) => {
            const item = c as { edi?: unknown; text?: unknown };
            return {
                edi: typeof item?.edi === 'string' ? item.edi.trim() : '',
                text: typeof item?.text === 'string' ? item.text.trim() : '',
            };
        })
        .filter((c) => c.edi || c.text);
}

async function loadFromLocalFiles(): Promise<HealthlinkDirectoryPayload> {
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
            const doctorName = `${row.first_name || ''} ${row.last_name || ''}`.trim();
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
                candidates: normalizeCandidates(row.candidates),
                doctorName: doctorName || undefined,
                providerNumber: (row.provider_number || '').trim() || undefined,
                practiceName: (row.practice_name || '').trim() || undefined,
            };

            entriesByKey[primaryKey] = entry;
            if (nameKey && nameKey !== primaryKey && !entriesByKey[nameKey]) {
                entriesByKey[nameKey] = entry;
            }
            if (entry.providerNumber && !entriesByKey[entry.providerNumber]) {
                entriesByKey[entry.providerNumber] = entry;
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
                doctorName: prev?.doctorName,
                providerNumber: prev?.providerNumber,
                practiceName: prev?.practiceName,
                updatedAt: val?.updated_at,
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

export async function loadHealthlinkDirectory(): Promise<HealthlinkDirectoryPayload> {
    try {
        const { data, error } = await supabase
            .from('healthlink_directory')
            .select('*')
            .order('doctor_name', { ascending: true });

        if (!error && Array.isArray(data) && data.length > 0) {
            const entriesByKey: Record<string, HealthlinkEntry> = {};
            let latestUpdatedAt: string | null = null;
            let latestSourceFile: string | null = null;

            for (const row of data as RawSupabaseRow[]) {
                const primaryKey = (row.doctor_key || '').trim();
                if (!primaryKey) continue;
                const doctorName = (row.doctor_name || '').trim();
                const providerNumber = (row.provider_number || '').trim();
                const updatedAt = row.updated_at || undefined;
                if (updatedAt && (!latestUpdatedAt || updatedAt > latestUpdatedAt)) {
                    latestUpdatedAt = updatedAt;
                    latestSourceFile = (row.source_file || '').trim() || latestSourceFile;
                }

                const entry: HealthlinkEntry = {
                    key: primaryKey,
                    status: row.status || 'missing',
                    edi: (row.edi || '').trim(),
                    matchedInfo: (row.matched_info || '').trim(),
                    matchType: (row.match_type || '').trim() || undefined,
                    hitCount: typeof row.hit_count === 'number' ? row.hit_count : undefined,
                    candidates: normalizeCandidates(row.candidates),
                    doctorName: doctorName || undefined,
                    providerNumber: providerNumber || undefined,
                    practiceName: (row.practice_name || '').trim() || undefined,
                    updatedAt,
                };

                entriesByKey[primaryKey] = entry;
                const nameKey = doctorName ? normalizeDoctorKey(doctorName) : '';
                if (nameKey && nameKey !== primaryKey && !entriesByKey[nameKey]) {
                    entriesByKey[nameKey] = entry;
                }
                if (providerNumber && providerNumber !== primaryKey && !entriesByKey[providerNumber]) {
                    entriesByKey[providerNumber] = entry;
                }
            }

            return {
                generatedAt: latestUpdatedAt,
                sourceFile: latestSourceFile,
                reportAvailable: true,
                entriesByKey,
            };
        }

        if (error && !isMissingTableError(error)) {
            console.warn('[healthlink] Supabase read failed, falling back to local files:', error.message);
        }
    } catch (err) {
        console.warn('[healthlink] Supabase query error, falling back to local files:', err);
    }

    return loadFromLocalFiles();
}

async function bestEffortSaveLocalCache(key: string, edi: string, matchedInfo: string, updatedAt: string): Promise<void> {
    try {
        const dir = getHealthlinkDir();
        await fs.access(dir);
        const cachePath = getHealthlinkCachePath();
        const existing = (await readJsonFile<Record<string, RawCacheEntry>>(cachePath)) || {};
        existing[key] = {
            edi,
            matched_info: matchedInfo,
            match_type: 'manual',
            updated_at: updatedAt,
        };
        const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(tmpPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf-8');
        await fs.rename(tmpPath, cachePath);
    } catch {
        // Expected on Vercel / remote hosts without local HealthLink folder
    }
}

export async function saveHealthlinkSelection(
    key: string,
    edi: string,
    matchedInfo: string,
    doctorName = ''
): Promise<void> {
    const cleanKey = key.trim();
    const cleanEdi = edi.trim();
    const cleanInfo = matchedInfo.trim();
    const cleanDoctorName = doctorName.trim();
    if (!cleanKey || !cleanEdi) {
        throw new Error('Both key and edi are required.');
    }

    const updatedAt = new Date().toISOString();

    const { error } = await supabase
        .from('healthlink_directory')
        .upsert(
            {
                doctor_key: cleanKey,
                doctor_name: cleanDoctorName,
                status: 'cached',
                edi: cleanEdi,
                matched_info: cleanInfo,
                match_type: 'manual',
                hit_count: 1,
                candidates: [],
                updated_at: updatedAt,
            },
            { onConflict: 'doctor_key' }
        );

    if (error && !isMissingTableError(error)) {
        throw new Error(`Failed to save HealthLink selection: ${error.message}`);
    }

    await bestEffortSaveLocalCache(cleanKey, cleanEdi, cleanInfo, updatedAt);
}

function escHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatStatusBadge(entry: HealthlinkEntry): string {
    switch (entry.status) {
        case 'exact':
            return '<span class="badge badge-exact">Exact (Provider #)</span>';
        case 'cached':
            return `<span class="badge badge-cached">Cached${entry.matchType ? ` (${escHtml(entry.matchType)})` : ''}</span>`;
        case 'fallback':
            return '<span class="badge badge-fallback">Fallback (Match)</span>';
        case 'multiple': {
            const count = entry.hitCount || entry.candidates.length;
            return `<span class="badge badge-multiple">Multiple (${count} hits)</span>`;
        }
        default:
            return '<span class="badge badge-missing">Not Found</span>';
    }
}

function formatDisplayName(entry: HealthlinkEntry): string {
    if (entry.doctorName) return entry.doctorName;
    if (entry.key.includes('|')) {
        const [first, last] = entry.key.split('|');
        const combined = `${first || ''} ${last || ''}`.trim();
        if (combined) {
            return combined
                .toLowerCase()
                .replace(/\b\w/g, (ch) => ch.toUpperCase());
        }
    }
    return entry.key;
}

export function renderHealthlinkReportHtml(payload: HealthlinkDirectoryPayload): string {
    const seen = new Set<string>();
    const entries: HealthlinkEntry[] = [];
    for (const entry of Object.values(payload.entriesByKey)) {
        if (seen.has(entry.key)) continue;
        seen.add(entry.key);
        entries.push(entry);
    }
    entries.sort((a, b) => formatDisplayName(a).localeCompare(formatDisplayName(b)));

    const totalCount = entries.length;
    const reviewCount = entries.filter(
        (e) => e.status === 'fallback' || e.status === 'multiple' || e.status === 'missing'
    ).length;
    const matchedCount = entries.filter(
        (e) => e.edi && e.status !== 'multiple'
    ).length;
    const defaultFilter = reviewCount > 0 ? 'review' : 'all';

    const rowsHtml = entries
        .map((entry) => {
            const displayName = formatDisplayName(entry);
            const practice = entry.practiceName || '—';
            const provHtml = entry.providerNumber
                ? `<div class="subtext mono">Provider #: ${escHtml(entry.providerNumber)}</div>`
                : '';
            const aupdUrl = buildAupdNameSearchUrl(displayName);

            let previewHtml = '';
            if (entry.status === 'multiple' && entry.candidates.length > 0) {
                const items = entry.candidates
                    .map((cand, idx) => {
                        const copyBtn = cand.edi
                            ? `<button type="button" class="copy-btn copy-btn-sm" data-edi="${escHtml(cand.edi)}">Copy ${escHtml(cand.edi)}</button>`
                            : '';
                        return `<li class="candidate-item"><span class="candidate-text" title="${escHtml(cand.text)}">${idx + 1}. ${escHtml(cand.text || cand.edi)}</span>${copyBtn}</li>`;
                    })
                    .join('');
                previewHtml = `<ul class="candidate-list">${items}</ul>`;
            } else if (entry.matchedInfo) {
                previewHtml = `<div class="matched-preview" title="${escHtml(entry.matchedInfo)}">${escHtml(entry.matchedInfo)}</div>`;
            }

            const actionHtml =
                entry.edi && entry.status !== 'multiple'
                    ? `<button type="button" class="copy-btn" data-edi="${escHtml(entry.edi)}">Copy ${escHtml(entry.edi)}</button>`
                    : `<a class="manual-link" href="${escHtml(aupdUrl)}" target="_blank" rel="noopener noreferrer">Search AUPD &rarr;</a>`;

            const searchBlob = [
                displayName,
                entry.providerNumber || '',
                entry.practiceName || '',
                entry.edi,
                entry.matchedInfo,
                ...entry.candidates.map((c) => `${c.edi} ${c.text}`),
            ]
                .join(' ')
                .toLowerCase();

            return `<tr class="result-row" data-status="${escHtml(entry.status)}" data-has-edi="${entry.edi && entry.status !== 'multiple' ? '1' : '0'}" data-search="${escHtml(searchBlob)}">
  <td class="col-referrer"><div class="primary-text">${escHtml(displayName)}</div>${provHtml}</td>
  <td class="col-practice"><div class="primary-text">${escHtml(practice)}</div></td>
  <td class="col-status">${formatStatusBadge(entry)}${previewHtml}</td>
  <td class="col-action">${actionHtml}</td>
</tr>`;
        })
        .join('\n');

    const updatedLabel = payload.generatedAt
        ? new Date(payload.generatedAt).toLocaleString('en-AU', { timeZone: 'Australia/Melbourne' })
        : '—';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>HealthLink EDI Directory</title>
<style>
  :root {
    --bg: #f6f8fa; --card: #ffffff; --text: #1f2328; --muted: #59636e;
    --border: #d1d9e0; --accent: #0969da;
    --green-bg: #dafbe1; --green-fg: #116329; --green-btn: #1a7f37;
    --blue-bg: #ddf4ff; --blue-fg: #0969da;
    --yellow-bg: #fff8c5; --yellow-fg: #9a6700;
    --orange-bg: #ffefe2; --orange-fg: #bc4c00;
    --red-bg: #ffebe9; --red-fg: #cf222e;
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: var(--bg); color: var(--text); line-height: 1.4; }
  .container { max-width: 1220px; margin: 0 auto; background: var(--card); border: 1px solid var(--border); border-radius: 10px; overflow: hidden; box-shadow: 0 1px 3px rgba(31,35,40,0.06); }
  .header { padding: 20px 24px; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 16px; }
  .header h1 { margin: 0 0 4px 0; font-size: 20px; font-weight: 650; }
  .meta { font-size: 13px; color: var(--muted); }
  .stats { display: flex; flex-wrap: wrap; gap: 10px; }
  .stat { background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 6px 12px; font-size: 12px; color: var(--muted); }
  .stat strong { color: var(--text); font-size: 14px; margin-right: 4px; }
  .controls { padding: 14px 24px; border-bottom: 1px solid var(--border); display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; background: #fcfdfd; }
  .filter-pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill { border: 1px solid var(--border); background: #fff; color: var(--text); border-radius: 999px; padding: 6px 14px; font-size: 13px; font-weight: 500; cursor: pointer; }
  .pill.active { background: var(--accent); color: #fff; border-color: var(--accent); }
  .search-input { width: 280px; max-width: 100%; padding: 7px 12px; font-size: 13px; border: 1px solid var(--border); border-radius: 6px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  thead th { padding: 10px 16px; font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); background: var(--bg); border-bottom: 1px solid var(--border); }
  tbody td { padding: 14px 16px; border-bottom: 1px solid #eaeef2; vertical-align: top; font-size: 14px; }
  tbody tr.is-hidden { display: none; }
  .primary-text { font-weight: 600; }
  .subtext { font-size: 12px; color: var(--muted); margin-top: 3px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .badge-exact { background: var(--green-bg); color: var(--green-fg); }
  .badge-cached { background: var(--blue-bg); color: var(--blue-fg); }
  .badge-fallback { background: var(--yellow-bg); color: var(--yellow-fg); }
  .badge-multiple { background: var(--orange-bg); color: var(--orange-fg); }
  .badge-missing { background: var(--red-bg); color: var(--red-fg); }
  .matched-preview { margin-top: 6px; font-size: 12px; color: var(--muted); max-width: 440px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .candidate-list { list-style: none; margin: 8px 0 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  .candidate-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px; background: #f6f8fa; border: 1px solid #e1e6eb; border-radius: 6px; font-size: 12px; }
  .candidate-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 320px; }
  .copy-btn { border: 1px solid var(--accent); background: var(--accent); color: #fff; padding: 7px 12px; border-radius: 6px; font-size: 13px; font-weight: 600; cursor: pointer; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  .copy-btn.copied { background: var(--green-btn); border-color: var(--green-btn); }
  .copy-btn-sm { padding: 3px 8px; font-size: 11px; flex-shrink: 0; }
  .manual-link { display: inline-block; font-size: 13px; color: var(--muted); text-decoration: none; padding: 6px 10px; border: 1px solid var(--border); border-radius: 6px; background: #fff; }
  .manual-link:hover { color: var(--text); border-color: #8c959f; }
  .empty-row td { text-align: center; padding: 32px; color: var(--muted); }
</style>
</head>
<body>
<div class="container">
  <div class="header">
    <div>
      <h1>HealthLink EDI Directory</h1>
      <div class="meta">Source: <strong>${escHtml(payload.sourceFile || 'Supabase')}</strong> &middot; Updated ${escHtml(updatedLabel)}</div>
    </div>
    <div class="stats">
      <div class="stat"><strong>${totalCount}</strong>Total</div>
      <div class="stat"><strong>${reviewCount}</strong>Needs Review</div>
      <div class="stat"><strong>${matchedCount}</strong>Matched</div>
    </div>
  </div>
  <div class="controls">
    <div class="filter-pills">
      <button type="button" class="pill" data-filter="review">Needs Review (${reviewCount})</button>
      <button type="button" class="pill" data-filter="matched">Matched (${matchedCount})</button>
      <button type="button" class="pill" data-filter="all">All (${totalCount})</button>
    </div>
    <input type="search" id="search-box" class="search-input" placeholder="Search name, provider #, practice, EDI..." />
  </div>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Referrer</th>
          <th>Practice / Role</th>
          <th>Match Status</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr class="empty-row"><td colspan="4">No HealthLink entries synced yet.</td></tr>'}
      </tbody>
    </table>
  </div>
</div>
<script>
(function() {
  let activeFilter = ${JSON.stringify(defaultFilter)};
  const rows = Array.from(document.querySelectorAll('tr.result-row'));
  const pills = Array.from(document.querySelectorAll('.pill'));
  const searchBox = document.getElementById('search-box');

  function applyFilters() {
    const query = (searchBox.value || '').trim().toLowerCase();
    for (const row of rows) {
      const status = row.dataset.status || '';
      const hasEdi = row.dataset.hasEdi === '1';
      const search = row.dataset.search || '';
      let show = true;
      if (activeFilter === 'review') {
        show = status === 'fallback' || status === 'multiple' || status === 'missing';
      } else if (activeFilter === 'matched') {
        show = hasEdi;
      }
      if (show && query) show = search.includes(query);
      row.classList.toggle('is-hidden', !show);
    }
    for (const pill of pills) {
      pill.classList.toggle('active', pill.dataset.filter === activeFilter);
    }
  }

  for (const pill of pills) {
    pill.addEventListener('click', () => {
      activeFilter = pill.dataset.filter || 'all';
      applyFilters();
    });
  }
  searchBox.addEventListener('input', applyFilters);
  applyFilters();

  function flashCopied(btn, edi) {
    if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent;
    btn.classList.add('copied');
    btn.textContent = 'Copied ' + edi + '!';
    if (btn._copyTimer) clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.classList.remove('copied');
      btn.textContent = btn.dataset.origLabel;
    }, 1800);
  }

  document.addEventListener('click', (event) => {
    const btn = event.target.closest('.copy-btn');
    if (!btn) return;
    const edi = btn.dataset.edi || '';
    if (!edi) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(edi).then(
        () => flashCopied(btn, edi),
        () => window.prompt('Copy HealthLink EDI:', edi)
      );
    } else {
      window.prompt('Copy HealthLink EDI:', edi);
    }
  });
})();
</script>
</body>
</html>`;
}
