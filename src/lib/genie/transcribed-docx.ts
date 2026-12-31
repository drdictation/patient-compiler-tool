import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getGenieExportsDir } from './quickreport-ingest';
import { cleanPatientDisplayName } from '../patient-name';

export function getGenieTranscribedLettersDir(overrideDir?: string): string {
    return (
        overrideDir ||
        process.env.GENIE_TRANSCRIBED_DIR ||
        path.join(getGenieExportsDir(), 'TranscribedLetters')
    );
}

/**
 * Formats DOB strictly as 8-digit DDMMYYYY for Genie Import Transcribed Letters.
 * Accepts YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, or DDMMYYYY.
 */
export function formatGenieDobDDMMYYYY(raw: string | null | undefined): string | null {
    const text = (raw || '').trim();
    if (!text) return null;

    // YYYY-MM-DD or YYYY/MM/DD
    let m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text);
    if (m) {
        const [, yyyy, mm, dd] = m;
        return `${dd.padStart(2, '0')}${mm.padStart(2, '0')}${yyyy}`;
    }

    // DD/MM/YYYY or DD-MM-YYYY
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text);
    if (m) {
        const [, dd, mm, yyyy] = m;
        return `${dd.padStart(2, '0')}${mm.padStart(2, '0')}${yyyy}`;
    }

    // Already DDMMYYYY
    if (/^\d{8}$/.test(text)) {
        return text;
    }

    return null;
}

function getTodayMelbourneDDMMYYYY(): string {
    const parts = new Intl.DateTimeFormat('en-AU', {
        timeZone: 'Australia/Melbourne',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
    }).formatToParts(new Date());
    const day = parts.find((p) => p.type === 'day')?.value || '01';
    const month = parts.find((p) => p.type === 'month')?.value || '01';
    const year = parts.find((p) => p.type === 'year')?.value || '2026';
    return `${day}${month}${year}`;
}

function sanitizeFilenameSegment(value: string): string {
    return value
        .replace(/[;/\\:*?"<>|\0]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function splitNameParts(
    patientName: string,
    explicitFirstName?: string | null,
    explicitSurname?: string | null
): { firstName: string; surname: string } {
    const first = sanitizeFilenameSegment(explicitFirstName || '');
    const last = sanitizeFilenameSegment(explicitSurname || '');
    if (first && last) {
        return { firstName: first, surname: last };
    }

    const cleaned = cleanPatientDisplayName(patientName);
    if (cleaned.includes(',')) {
        const [sur, giv] = cleaned.split(',', 2);
        return {
            surname: last || sanitizeFilenameSegment(sur || '') || 'Unknown',
            firstName: first || sanitizeFilenameSegment((giv || '').trim().split(/\s+/)[0] || '') || 'Patient',
        };
    }

    const tokens = cleaned.split(/\s+/).filter(Boolean);
    if (tokens.length === 1) {
        return {
            surname: last || sanitizeFilenameSegment(tokens[0]) || 'Unknown',
            firstName: first || 'Patient',
        };
    }

    return {
        firstName: first || sanitizeFilenameSegment(tokens[0]) || 'Patient',
        surname: last || sanitizeFilenameSegment(tokens[tokens.length - 1]) || 'Unknown',
    };
}

export function buildGenieTranscribedFilename(input: {
    patientName: string;
    firstName?: string | null;
    surname?: string | null;
    dob?: string | null;
    letterDate?: string | null;
}): {
    filename: string;
    hasDob: boolean;
    dobDDMMYYYY: string | null;
    letterDateDDMMYYYY: string;
} {
    const { firstName, surname } = splitNameParts(input.patientName, input.firstName, input.surname);
    const dobDDMMYYYY = formatGenieDobDDMMYYYY(input.dob);
    const letterDateDDMMYYYY = formatGenieDobDDMMYYYY(input.letterDate) || getTodayMelbourneDDMMYYYY();

    const filename = dobDDMMYYYY
        ? `${surname};${firstName};${dobDDMMYYYY};${letterDateDDMMYYYY}.docx`
        : `${surname};${firstName};;${letterDateDDMMYYYY}.docx`;

    return {
        filename,
        hasDob: Boolean(dobDDMMYYYY),
        dobDDMMYYYY,
        letterDateDDMMYYYY,
    };
}

function runMarkdownToDocx(markdown: string, outputPath: string): Promise<void> {
    const pythonBin = process.env.PYTHON_BIN || 'python3';
    const scriptPath = path.join(process.cwd(), 'scripts', 'markdown_to_docx.py');

    return new Promise((resolve, reject) => {
        const child = spawn(pythonBin, [scriptPath], {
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
            reject(new Error('markdown_to_docx timed out'));
        }, 20_000);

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
        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const trimmed = stdout.trim();
            if (code !== 0) {
                reject(new Error(stderr.trim() || trimmed || `markdown_to_docx exited with code ${code}`));
                return;
            }
            try {
                const parsed = JSON.parse(trimmed) as { ok?: boolean; error?: string };
                if (!parsed.ok) {
                    reject(new Error(parsed.error || 'markdown_to_docx returned ok=false'));
                    return;
                }
                resolve();
            } catch {
                reject(new Error(`Invalid JSON from markdown_to_docx: ${trimmed.slice(0, 200)}`));
            }
        });

        child.stdin.write(JSON.stringify({ markdown, outputPath }));
        child.stdin.end();
    });
}

export interface GenieTranscribedDocxResult {
    filename: string;
    outputPath: string;
    hasDob: boolean;
    dobDDMMYYYY: string | null;
    letterDateDDMMYYYY: string;
}

export async function writeGenieTranscribedDocx(
    input: {
        patientName: string;
        firstName?: string | null;
        surname?: string | null;
        dob?: string | null;
        letterDate?: string | null;
        markdown: string;
    },
    overrideDir?: string
): Promise<GenieTranscribedDocxResult> {
    const outDir = getGenieTranscribedLettersDir(overrideDir);
    await fs.mkdir(outDir, { recursive: true });

    const meta = buildGenieTranscribedFilename(input);
    const outputPath = path.join(outDir, meta.filename);
    await runMarkdownToDocx(input.markdown, outputPath);

    return {
        ...meta,
        outputPath,
    };
}
