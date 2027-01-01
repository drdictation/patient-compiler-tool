import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { supabase } from '@/lib/supabase';
import { isMissingTableError } from '@/lib/genie/quickreport-ingest';
import type {
    PreConsultBatchStatus,
    PreConsultPrepRecord,
    PreConsultPrepSections,
} from '@/lib/pre-consult-prep-types';

export type { PreConsultBatchStatus, PreConsultPrepRecord, PreConsultPrepSections };

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const PREP_DIR = path.join(process.cwd(), 'data', 'pre-consult-prep');
const RUNNER_SCRIPT = path.join(process.cwd(), 'scripts', 'pre_consult_prep.py');
const RUNNER_LOG = path.join(PREP_DIR, 'runner.log');
const BATCH_STATUS_FILE = path.join(PREP_DIR, '.batch-status.json');
const TABLE_NAME = 'patient_pre_consult_prep';

export function isLocalPreConsultPrepAvailable(): boolean {
    return !process.env.VERCEL;
}

function resolvePrepPath(patientId: string): string | null {
    if (!patientId || !SAFE_ID_RE.test(patientId)) {
        return null;
    }
    return path.join(PREP_DIR, `${patientId}.json`);
}

function mapRowToRecord(row: Record<string, unknown>): PreConsultPrepRecord {
    const timings = (row.timings_sec as { pass1?: number; pass2?: number; total?: number } | null) || {};
    return {
        patient_id: String(row.patient_id),
        patient_name: String(row.patient_name || 'Unknown'),
        generated_at: String(row.generated_at || ''),
        mode: row.mode === 'deep' ? 'deep' : 'standard',
        model: String(row.model || ''),
        latest_encounter_id: row.latest_encounter_id ? String(row.latest_encounter_id) : null,
        latest_encounter_date: row.latest_encounter_date ? String(row.latest_encounter_date).slice(0, 10) : null,
        encounter_count: Number(row.encounter_count || 0),
        raw_transcripts_used_pass2: Number(row.raw_transcripts_used_pass2 || 0),
        timings_sec: {
            pass1: Number(timings.pass1 || 0),
            pass2: Number(timings.pass2 || 0),
            total: Number(timings.total || 0),
        },
        sections: (row.sections as PreConsultPrepSections) || {
            one_liner: '',
            patient_dynamics: '',
            loose_threads: '',
            trajectory_meds_ix: '',
        },
        markdown: String(row.markdown || ''),
        reviewed_at: row.reviewed_at ? String(row.reviewed_at) : null,
    };
}

export async function readLocalPreConsultPrep(patientId: string): Promise<PreConsultPrepRecord | null> {
    if (!isLocalPreConsultPrepAvailable()) return null;
    const filePath = resolvePrepPath(patientId);
    if (!filePath) return null;
    try {
        const raw = await fsp.readFile(filePath, 'utf8');
        return JSON.parse(raw) as PreConsultPrepRecord;
    } catch {
        return null;
    }
}

export async function readLocalPreConsultPreps(
    patientIds: string[]
): Promise<Record<string, PreConsultPrepRecord>> {
    const out: Record<string, PreConsultPrepRecord> = {};
    if (!isLocalPreConsultPrepAvailable() || patientIds.length === 0) return out;
    await Promise.all(
        patientIds.map(async (id) => {
            const rec = await readLocalPreConsultPrep(id);
            if (rec) out[id] = rec;
        })
    );
    return out;
}

async function readAllLocalPreConsultPreps(): Promise<PreConsultPrepRecord[]> {
    if (!isLocalPreConsultPrepAvailable()) return [];
    try {
        const entries = await fsp.readdir(PREP_DIR);
        const jsonFiles = entries.filter((f) => f.endsWith('.json') && !f.startsWith('.'));
        const records = await Promise.all(
            jsonFiles.map(async (file) => {
                try {
                    const raw = await fsp.readFile(path.join(PREP_DIR, file), 'utf8');
                    const parsed = JSON.parse(raw) as PreConsultPrepRecord;
                    return parsed?.patient_id ? parsed : null;
                } catch {
                    return null;
                }
            })
        );
        return records.filter((r): r is PreConsultPrepRecord => r !== null);
    } catch {
        return [];
    }
}

export async function getPreConsultPrep(patientId: string): Promise<PreConsultPrepRecord | null> {
    if (!patientId || !SAFE_ID_RE.test(patientId)) return null;
    try {
        const { data, error } = await supabase
            .from(TABLE_NAME)
            .select('*')
            .eq('patient_id', patientId)
            .maybeSingle();
        if (!error && data) {
            return mapRowToRecord(data as Record<string, unknown>);
        }
    } catch {
        // Fallback to local JSON disk
    }
    return readLocalPreConsultPrep(patientId);
}

export async function getPreConsultPreps(
    patientIds: string[]
): Promise<Record<string, PreConsultPrepRecord>> {
    const out: Record<string, PreConsultPrepRecord> = {};
    const validIds = Array.from(new Set(patientIds.filter((id) => SAFE_ID_RE.test(id))));
    if (validIds.length === 0) return out;

    try {
        const { data, error } = await supabase
            .from(TABLE_NAME)
            .select('*')
            .in('patient_id', validIds);
        if (!error && Array.isArray(data)) {
            for (const row of data) {
                const rec = mapRowToRecord(row as Record<string, unknown>);
                out[rec.patient_id] = rec;
            }
        }
    } catch {
        // Fallback to local JSON disk
    }

    if (isLocalPreConsultPrepAvailable()) {
        const missing = validIds.filter((id) => !out[id]);
        if (missing.length > 0) {
            const localMap = await readLocalPreConsultPreps(missing);
            Object.assign(out, localMap);
        }
    }
    return out;
}

export async function getAllPreConsultPreps(): Promise<{
    records: PreConsultPrepRecord[];
    tableMissing: boolean;
}> {
    let tableMissing = false;
    const byId = new Map<string, PreConsultPrepRecord>();

    try {
        const { data, error } = await supabase
            .from(TABLE_NAME)
            .select('*')
            .order('generated_at', { ascending: false });
        if (error) {
            if (isMissingTableError(error)) {
                tableMissing = true;
            } else {
                console.warn('[pre-consult-prep] Supabase read failed:', error.message);
            }
        } else if (Array.isArray(data)) {
            for (const row of data) {
                const rec = mapRowToRecord(row as Record<string, unknown>);
                byId.set(rec.patient_id, rec);
            }
        }
    } catch (err) {
        console.warn('[pre-consult-prep] Supabase read error:', err);
    }

    if (isLocalPreConsultPrepAvailable()) {
        const locals = await readAllLocalPreConsultPreps();
        for (const rec of locals) {
            if (!byId.has(rec.patient_id)) {
                byId.set(rec.patient_id, rec);
            }
        }
    }

    const records = Array.from(byId.values()).sort((a, b) =>
        (b.generated_at || '').localeCompare(a.generated_at || '')
    );
    return { records, tableMissing };
}

export async function setPreConsultPrepReviewed(
    patientId: string,
    reviewed: boolean
): Promise<{ ok: boolean; reviewed_at: string | null; error?: string }> {
    if (!patientId || !SAFE_ID_RE.test(patientId)) {
        return { ok: false, reviewed_at: null, error: 'Invalid patient ID.' };
    }
    const reviewedAt = reviewed ? new Date().toISOString() : null;
    let updatedCloud = false;
    let cloudErr: string | undefined;

    try {
        const { error } = await supabase
            .from(TABLE_NAME)
            .update({ reviewed_at: reviewedAt, updated_at: new Date().toISOString() })
            .eq('patient_id', patientId);
        if (error) {
            if (!isMissingTableError(error)) {
                cloudErr = error.message;
            }
        } else {
            updatedCloud = true;
        }
    } catch (err) {
        cloudErr = err instanceof Error ? err.message : 'Supabase update failed';
    }

    // Mirror to local JSON if running locally and file exists
    let updatedLocal = false;
    const localPath = resolvePrepPath(patientId);
    if (isLocalPreConsultPrepAvailable() && localPath && fs.existsSync(localPath)) {
        try {
            const raw = await fsp.readFile(localPath, 'utf8');
            const parsed = JSON.parse(raw) as PreConsultPrepRecord;
            parsed.reviewed_at = reviewedAt;
            await fsp.writeFile(localPath, JSON.stringify(parsed, null, 2) + '\n', 'utf8');
            updatedLocal = true;
        } catch {
            // Non-fatal
        }
    }

    if (!updatedCloud && !updatedLocal && cloudErr) {
        return { ok: false, reviewed_at: null, error: cloudErr };
    }
    return { ok: true, reviewed_at: reviewedAt };
}

export async function readBatchStatus(): Promise<PreConsultBatchStatus | null> {
    if (!isLocalPreConsultPrepAvailable()) return null;
    try {
        const raw = await fsp.readFile(BATCH_STATUS_FILE, 'utf8');
        return JSON.parse(raw) as PreConsultBatchStatus;
    } catch {
        return null;
    }
}

/**
 * Spawns tomorrow's (or a specific date's) Pre-Consult Prep batch detached in the background.
 */
export function triggerTomorrowPreConsultPrepBackground(options?: {
    date?: string;
    sendEmail?: boolean;
    force?: boolean;
    deep?: boolean;
}): { started: boolean; reason?: string } {
    if (!isLocalPreConsultPrepAvailable()) {
        return { started: false, reason: 'unavailable_on_vercel' };
    }
    if (!fs.existsSync(RUNNER_SCRIPT)) {
        return { started: false, reason: 'runner_script_missing' };
    }

    try {
        fs.mkdirSync(PREP_DIR, { recursive: true });
        const logFd = fs.openSync(RUNNER_LOG, 'a');
        const args = [RUNNER_SCRIPT];
        if (options?.date && /^\d{4}-\d{2}-\d{2}$/.test(options.date)) {
            args.push('--date', options.date);
        } else {
            args.push('--tomorrow');
        }
        if (options?.deep) args.push('--deep');
        if (options?.sendEmail !== false) args.push('--send-email');
        if (options?.force) args.push('--force');

        const child = spawn('python3', args, {
            cwd: process.cwd(),
            detached: true,
            stdio: ['ignore', logFd, logFd],
        });
        child.unref();
        fs.closeSync(logFd);
        return { started: true };
    } catch (err) {
        return {
            started: false,
            reason: err instanceof Error ? err.message : 'spawn_failed',
        };
    }
}

/**
 * Spawns a bulk Pre-Consult Prep run for an explicit list of patient IDs across dates.
 */
export function triggerBulkPreConsultPrepBackground(options: {
    patientIds: string[];
    deep?: boolean;
    sendEmail?: boolean;
    force?: boolean;
    label?: string;
}): { started: boolean; reason?: string } {
    if (!isLocalPreConsultPrepAvailable()) {
        return { started: false, reason: 'unavailable_on_vercel' };
    }
    if (!fs.existsSync(RUNNER_SCRIPT)) {
        return { started: false, reason: 'runner_script_missing' };
    }
    const validIds = Array.from(new Set(options.patientIds.filter((id) => SAFE_ID_RE.test(id))));
    if (validIds.length === 0) {
        return { started: false, reason: 'no_valid_patient_ids' };
    }

    try {
        fs.mkdirSync(PREP_DIR, { recursive: true });
        const logFd = fs.openSync(RUNNER_LOG, 'a');
        const args = [RUNNER_SCRIPT, '--patient-ids', validIds.join(',')];
        if (options.label) args.push('--label', options.label);
        if (options.deep) args.push('--deep');
        if (options.sendEmail) args.push('--send-email');
        if (options.force) args.push('--force');

        const child = spawn('python3', args, {
            cwd: process.cwd(),
            detached: true,
            stdio: ['ignore', logFd, logFd],
        });
        child.unref();
        fs.closeSync(logFd);
        return { started: true };
    } catch (err) {
        return {
            started: false,
            reason: err instanceof Error ? err.message : 'spawn_failed',
        };
    }
}

export async function runSinglePatientPreConsultPrep(
    patientId: string,
    options?: { deep?: boolean; force?: boolean }
): Promise<{
    ok: boolean;
    record: PreConsultPrepRecord | null;
    output?: string;
    error?: string;
}> {
    if (!isLocalPreConsultPrepAvailable()) {
        return { ok: false, record: null, error: 'Pre-consult prep is only available in local mode.' };
    }
    if (!SAFE_ID_RE.test(patientId)) {
        return { ok: false, record: null, error: 'Invalid patient ID.' };
    }
    if (!fs.existsSync(RUNNER_SCRIPT)) {
        return { ok: false, record: null, error: 'pre_consult_prep.py not found.' };
    }

    const args = [RUNNER_SCRIPT, '--patient-id', patientId];
    if (options?.deep) args.push('--deep');
    if (options?.force) args.push('--force');

    const result = await new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        const child = spawn('python3', args, {
            cwd: process.cwd(),
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString();
        });
        child.on('close', (code) => resolve({ code, stdout, stderr }));
        child.on('error', (err) => resolve({ code: 1, stdout, stderr: err.message }));
    });

    if (result.code !== 0) {
        return {
            ok: false,
            record: null,
            output: result.stdout.trim(),
            error: result.stderr.trim() || result.stdout.trim() || `Exited with code ${result.code}`,
        };
    }

    const record = await getPreConsultPrep(patientId);
    return {
        ok: true,
        record,
        output: result.stdout.trim(),
    };
}
