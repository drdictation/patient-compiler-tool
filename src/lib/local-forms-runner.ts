import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const REFERRAL_FORM_TYPES = [
    'pathology',
    'radiology',
    'ius',
    'manometry',
    'public-iron',
    'private-iron',
    'endoscopy',
] as const;

export type ReferralFormType = (typeof REFERRAL_FORM_TYPES)[number];

export function isLocalFormsEnabled(): boolean {
    return !process.env.VERCEL;
}

export function getGeneratedFormsDir(): string {
    return path.join(process.cwd(), 'data', 'generated-forms');
}

export function getReferralFormsPythonPath(): string {
    const venvPy = path.join(process.cwd(), 'scripts', 'referral_forms', '.venv', 'bin', 'python3');
    if (fs.existsSync(venvPy)) return venvPy;
    return 'python3';
}

export function getReferralFormsCliPath(): string {
    return path.join(process.cwd(), 'scripts', 'referral_forms', 'cli.py');
}

export function resolveGeneratedFormPath(relativePath: string): string | null {
    const baseDir = path.resolve(getGeneratedFormsDir());
    const cleaned = (relativePath || '').replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('\0')) return null;
    const resolved = path.resolve(baseDir, cleaned);
    if (resolved === baseDir || !resolved.startsWith(baseDir + path.sep)) {
        return null;
    }
    return resolved;
}

export interface CliResult {
    ok: boolean;
    error?: string;
    [key: string]: unknown;
}

export function runReferralFormsCli(
    request: Record<string, unknown>,
    options?: { timeoutMs?: number }
): Promise<CliResult> {
    if (!isLocalFormsEnabled()) {
        return Promise.resolve({ ok: false, error: 'Local referral forms are disabled on Vercel.' });
    }

    const pythonPath = getReferralFormsPythonPath();
    const cliPath = getReferralFormsCliPath();
    const timeoutMs = options?.timeoutMs ?? 45_000;

    return new Promise((resolve, reject) => {
        const child = spawn(pythonPath, [cliPath], {
            cwd: path.join(process.cwd(), 'scripts', 'referral_forms'),
            env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
            stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stdout = '';
        let stderr = '';
        let settled = false;

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
                child.kill('SIGKILL');
            } catch {
                // ignore
            }
            reject(new Error(`Referral form runner timed out after ${timeoutMs}ms`));
        }, timeoutMs);

        child.stdout.on('data', (chunk) => {
            stdout += chunk.toString('utf-8');
        });
        child.stderr.on('data', (chunk) => {
            stderr += chunk.toString('utf-8');
        });
        child.on('error', (err) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
        });
        child.on('close', () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const trimmed = stdout.trim();
            if (!trimmed) {
                reject(new Error(stderr.trim() || 'Empty response from referral form runner'));
                return;
            }
            try {
                const parsed = JSON.parse(trimmed) as CliResult;
                resolve(parsed);
            } catch {
                reject(new Error(`Invalid JSON from referral form runner: ${trimmed.slice(0, 300)}`));
            }
        });

        child.stdin.write(JSON.stringify(request));
        child.stdin.end();
    });
}
