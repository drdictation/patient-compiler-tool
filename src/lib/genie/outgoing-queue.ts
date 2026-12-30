import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { getGenieExportsDir } from './quickreport-ingest';
import { cleanPatientDisplayName } from '../patient-name';

export interface GenieQueuedLetter {
    id: string;
    createdAt: string;
    patientId: string;
    patientName: string;
    surname: string;
    dob: string | null;
    urn: string | null;
    medicareNumber: string | null;
    referringDoctor: string | null;
    gpEdi: string | null;
    gpMatchedInfo: string | null;
    encounterId: string;
    encounterDate: string | null;
    artifactType: string;
    title: string;
    html: string;
    plain: string;
    status: 'pending' | 'sent';
    sentAt?: string;
}

export type GenieQueuedLetterInput = Omit<GenieQueuedLetter, 'id' | 'createdAt' | 'surname' | 'status' | 'sentAt'> & {
    surname?: string;
};

export function getGenieOutgoingQueueDir(overrideDir?: string): string {
    return overrideDir || process.env.GENIE_OUTBOX_DIR || path.join(getGenieExportsDir(), 'OutgoingLetters');
}

function getPendingDir(baseDir?: string): string {
    return path.join(getGenieOutgoingQueueDir(baseDir), 'pending');
}

function getSentDir(baseDir?: string): string {
    return path.join(getGenieOutgoingQueueDir(baseDir), 'sent');
}

async function ensureQueueDirs(baseDir?: string): Promise<{ pendingDir: string; sentDir: string }> {
    const pendingDir = getPendingDir(baseDir);
    const sentDir = getSentDir(baseDir);
    await Promise.all([
        fs.mkdir(pendingDir, { recursive: true }),
        fs.mkdir(sentDir, { recursive: true }),
    ]);
    return { pendingDir, sentDir };
}

function extractSurname(fullName: string): string {
    const cleaned = cleanPatientDisplayName(fullName);
    if (cleaned.includes(',')) {
        return cleaned.split(',', 2)[0].trim() || cleaned;
    }
    const parts = cleaned.split(/\s+/).filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : cleaned;
}

function sanitizeFileSegment(value: string): string {
    const safe = value
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32);
    return safe || 'patient';
}

function formatTimestampForFilename(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
        `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_` +
        `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
    );
}

function validateId(id: string): string {
    const trimmed = (id || '').trim();
    if (!trimmed || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..') || trimmed.includes('\0')) {
        throw new Error('Invalid queue item id');
    }
    return trimmed;
}

async function readQueueDir(dir: string): Promise<Array<{ fileName: string; filePath: string; item: GenieQueuedLetter }>> {
    let entries: string[];
    try {
        entries = await fs.readdir(dir);
    } catch {
        return [];
    }

    const jsonFiles = entries.filter((f) => f.endsWith('.json') && !f.startsWith('.'));
    const items: Array<{ fileName: string; filePath: string; item: GenieQueuedLetter }> = [];

    for (const fileName of jsonFiles) {
        const filePath = path.join(dir, fileName);
        try {
            const raw = await fs.readFile(filePath, 'utf-8');
            const parsed = JSON.parse(raw) as GenieQueuedLetter;
            if (parsed && typeof parsed.id === 'string') {
                items.push({ fileName, filePath, item: parsed });
            }
        } catch {
            // Skip unreadable or partial files
        }
    }

    return items;
}

export async function enqueueGenieLetter(
    input: GenieQueuedLetterInput,
    baseDir?: string
): Promise<GenieQueuedLetter> {
    const { pendingDir } = await ensureQueueDirs(baseDir);
    const now = new Date();
    const shortId = crypto.randomBytes(4).toString('hex');
    const safeSurname = sanitizeFileSegment(input.surname || extractSurname(input.patientName));
    const id = `${formatTimestampForFilename(now)}_${safeSurname}_${shortId}`;

    const item: GenieQueuedLetter = {
        id,
        createdAt: now.toISOString(),
        patientId: input.patientId,
        patientName: input.patientName,
        surname: (input.surname || extractSurname(input.patientName)).trim(),
        dob: input.dob ?? null,
        urn: input.urn ?? null,
        medicareNumber: input.medicareNumber ?? null,
        referringDoctor: input.referringDoctor ?? null,
        gpEdi: input.gpEdi ?? null,
        gpMatchedInfo: input.gpMatchedInfo ?? null,
        encounterId: input.encounterId,
        encounterDate: input.encounterDate ?? null,
        artifactType: input.artifactType,
        title: input.title,
        html: input.html,
        plain: input.plain,
        status: 'pending',
    };

    const destPath = path.join(pendingDir, `${id}.json`);
    const tmpPath = path.join(pendingDir, `.${id}.${process.pid}.tmp`);

    await fs.writeFile(tmpPath, JSON.stringify(item, null, 2), 'utf-8');
    await fs.rename(tmpPath, destPath);

    return item;
}

export async function listGenieQueue(baseDir?: string): Promise<{
    pending: GenieQueuedLetter[];
    sent: GenieQueuedLetter[];
    outboxDir: string;
}> {
    const { pendingDir, sentDir } = await ensureQueueDirs(baseDir);
    const [pendingRows, sentRows] = await Promise.all([
        readQueueDir(pendingDir),
        readQueueDir(sentDir),
    ]);

    pendingRows.sort((a, b) => a.item.createdAt.localeCompare(b.item.createdAt));
    sentRows.sort((a, b) => (b.item.sentAt || b.item.createdAt).localeCompare(a.item.sentAt || a.item.createdAt));

    return {
        pending: pendingRows.map((r) => r.item),
        sent: sentRows.slice(0, 20).map((r) => r.item),
        outboxDir: getGenieOutgoingQueueDir(baseDir),
    };
}

export async function deleteGenieQueueItem(id: string, baseDir?: string): Promise<boolean> {
    const safeId = validateId(id);
    const { pendingDir } = await ensureQueueDirs(baseDir);
    const exactPath = path.join(pendingDir, `${safeId}.json`);
    try {
        await fs.unlink(exactPath);
        return true;
    } catch {
        // Fallback: scan directory in case filename differs from id
        const rows = await readQueueDir(pendingDir);
        const match = rows.find((r) => r.item.id === safeId);
        if (!match) return false;
        await fs.unlink(match.filePath);
        return true;
    }
}

export async function markGenieQueueItemSent(id: string, baseDir?: string): Promise<GenieQueuedLetter | null> {
    const safeId = validateId(id);
    const { pendingDir, sentDir } = await ensureQueueDirs(baseDir);
    const rows = await readQueueDir(pendingDir);
    const match = rows.find((r) => r.item.id === safeId);
    if (!match) return null;

    const sentAt = new Date().toISOString();
    const updated: GenieQueuedLetter = {
        ...match.item,
        status: 'sent',
        sentAt,
    };

    const destPath = path.join(sentDir, match.fileName);
    const tmpPath = path.join(sentDir, `.${safeId}.${process.pid}.tmp`);

    await fs.writeFile(tmpPath, JSON.stringify(updated, null, 2), 'utf-8');
    await fs.rename(tmpPath, destPath);
    try {
        await fs.unlink(match.filePath);
    } catch {
        // ignore if already removed
    }

    return updated;
}
