import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

export interface PreConsultPrepSections {
    one_liner: string;
    patient_dynamics: string;
    loose_threads: string;
    loose_threads_clinical?: string;
    missed_verbal_threads?: string;
    trajectory_meds_ix: string;
}

export interface PreConsultPrepRecord {
    patient_id: string;
    patient_name: string;
    generated_at: string;
    mode: 'standard' | 'deep';
    model: string;
    latest_encounter_id: string;
    latest_encounter_date: string;
    encounter_count: number;
    raw_transcripts_used_pass2: number;
    fallback_transcripts_used_pass1?: number;
    timings_sec: {
        pass1: number;
        pass2: number;
        total: number;
    };
    sections: PreConsultPrepSections;
    markdown: string;
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const PREP_DIR = path.join(process.cwd(), 'data', 'pre-consult-prep');
const RUNNER_SCRIPT = path.join(process.cwd(), 'scripts', 'pre_consult_prep.py');
const RUNNER_LOG = path.join(PREP_DIR, 'runner.log');

export function isLocalPreConsultPrepAvailable(): boolean {
    return !process.env.VERCEL;
}

function resolvePrepPath(patientId: string): string | null {
    if (!patientId || !SAFE_ID_RE.test(patientId)) {
        return null;
    }
    return path.join(PREP_DIR, `${patientId}.json`);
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
            if (rec) {
                out[id] = rec;
            }
        })
    );
    return out;
}

/**
 * Spawns tomorrow's Pre-Consult Prep batch detached in the background.
 * Safe no-op on Vercel. Uses fcntl lock inside the Python script so duplicate spawns exit immediately.
 */
export function triggerTomorrowPreConsultPrepBackground(options?: {
    date?: string;
    sendEmail?: boolean;
    force?: boolean;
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
        if (options?.sendEmail !== false) {
            args.push('--send-email');
        }
        if (options?.force) {
            args.push('--force');
        }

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

    const record = await readLocalPreConsultPrep(patientId);
    return {
        ok: true,
        record,
        output: result.stdout.trim(),
    };
}
