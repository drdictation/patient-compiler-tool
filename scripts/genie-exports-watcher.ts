import 'dotenv/config';
import fs from 'node:fs';
import { createClient } from '@supabase/supabase-js';
import { getGenieExportsDir, ingestGenieExportsDir } from '../src/lib/genie/quickreport-ingest';
import { triggerTomorrowPreConsultPrepBackground } from '../src/lib/pre-consult-prep';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('[genie-watcher] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: {
        persistSession: false,
        autoRefreshToken: false,
    },
});

const exportsDir = getGenieExportsDir();
const isOnce = process.argv.includes('--once');
const isDryRun = process.argv.includes('--dry-run');

let running = false;
let pendingRerun = false;

async function runIngest(reason: string): Promise<void> {
    if (running) {
        pendingRerun = true;
        return;
    }
    running = true;
    try {
        const summary = await ingestGenieExportsDir(supabase, {
            exportsDir,
            dryRun: isDryRun,
        });

        if (summary.tableMissing) {
            console.warn(`[genie-watcher] (${reason}) ${summary.error}`);
        } else if (summary.error) {
            console.error(`[genie-watcher] (${reason}) Error: ${summary.error}`);
        } else if (summary.filesFound > 0) {
            const prefix = isDryRun ? '[DRY RUN] ' : '';
            console.log(
                `[genie-watcher] ${prefix}(${reason}) Processed ${summary.filesProcessed}/${summary.filesFound} file(s): ` +
                `${summary.totalUpserted} rows (${summary.totalMatched} matched, ${summary.totalUnmatched} unmatched, ` +
                `${summary.totalBackfilled} backfilled, ${summary.totalCancelled} cancelled).`
            );
            for (const f of summary.files) {
                if (f.error) {
                    console.warn(`[genie-watcher]   ${f.fileName}: ${f.error}`);
                } else {
                    console.log(
                        `[genie-watcher]   ${f.fileName}: ${f.patientRows} pts, ${f.blockRows} blocks, ` +
                        `${f.minDate}..${f.maxDate}` +
                        (f.archivedTo ? ` -> ${f.archivedTo}` : '')
                    );
                }
            }
            if (!isDryRun) {
                const prep = triggerTomorrowPreConsultPrepBackground({ sendEmail: true });
                if (prep.started) {
                    console.log('[genie-watcher] Triggered background pre-consult prep for tomorrow.');
                } else {
                    console.warn(`[genie-watcher] Skipped pre-consult prep trigger: ${prep.reason}`);
                }
            }
        }
    } catch (err) {
        console.error('[genie-watcher] Unexpected error:', err);
    } finally {
        running = false;
        if (pendingRerun) {
            pendingRerun = false;
            setTimeout(() => void runIngest('queued'), 500);
        }
    }
}

async function main() {
    if (!fs.existsSync(exportsDir)) {
        fs.mkdirSync(exportsDir, { recursive: true });
    }

    console.log(`[genie-watcher] Watching ${exportsDir}${isDryRun ? ' (dry-run)' : ''}`);
    await runIngest('startup');

    if (isOnce) {
        return;
    }

    let debounceTimer: NodeJS.Timeout | null = null;
    try {
        fs.watch(exportsDir, (_eventType, filename) => {
            if (!filename || !/\.(txt|csv)$/i.test(filename)) return;
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                void runIngest(`fs-watch:${filename}`);
            }, 1500);
        });
    } catch (err) {
        console.warn('[genie-watcher] fs.watch unavailable, relying on 15s poll:', err);
    }

    setInterval(() => {
        void runIngest('poll');
    }, 15_000);
}

void main();
