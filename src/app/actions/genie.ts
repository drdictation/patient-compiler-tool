'use server';

import fs from 'node:fs/promises';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { supabase } from '@/lib/supabase';
import { invalidatePatientCache } from '@/lib/server-cache';
import {
  exportFileAsPdf,
  getDriveClient,
  getFileBinary,
  getFileContent,
  isGenieDriveConfigured,
} from '@/lib/genie/google-drive';
import { convertWordDocumentToHtml, extractPlainTextFromHtml } from '@/lib/genie/docx-html';
import {
  matchGeniePatients,
  type GenieMatchResult,
  type LetterIndexEntry,
  type PatientIndexEntry,
} from '@/lib/genie/matcher';

const PATIENT_INDEX_PATH = path.join(process.cwd(), 'data', 'genie', 'patient-index.json');
const LETTERS_INDEX_PATH = path.join(process.cwd(), 'data', 'genie', 'letters-index.json');

let cachedPatientIndex: PatientIndexEntry[] | null = null;
let cachedLettersIndex: Record<string, LetterIndexEntry> | null = null;

async function loadPatientIndex(): Promise<PatientIndexEntry[]> {
  if (cachedPatientIndex) return cachedPatientIndex;
  try {
    const raw = await fs.readFile(PATIENT_INDEX_PATH, 'utf8');
    cachedPatientIndex = JSON.parse(raw) as PatientIndexEntry[];
    return cachedPatientIndex;
  } catch (error) {
    console.error('Failed to load Genie patient-index.json:', error);
    return [];
  }
}

async function loadLettersIndex(): Promise<Record<string, LetterIndexEntry>> {
  if (cachedLettersIndex) return cachedLettersIndex;
  try {
    const raw = await fs.readFile(LETTERS_INDEX_PATH, 'utf8');
    cachedLettersIndex = JSON.parse(raw) as Record<string, LetterIndexEntry>;
    return cachedLettersIndex;
  } catch (error) {
    console.error('Failed to load Genie letters-index.json:', error);
    return {};
  }
}

export async function findGenieMatchesForPatient(
  patientName: string,
  patientDob?: string | null,
  linkedFileId?: string | null,
): Promise<GenieMatchResult> {
  const index = await loadPatientIndex();
  const result = matchGeniePatients(patientName, patientDob, index, linkedFileId);
  return {
    configured: isGenieDriveConfigured(),
    ...result,
  };
}

export async function searchGeniePatients(query: string): Promise<PatientIndexEntry[]> {
  const index = await loadPatientIndex();
  const q = query.trim().toLowerCase();
  if (!q) return index.slice(0, 30);

  const tokens = q.split(/\s+/).filter(Boolean);
  const matches: PatientIndexEntry[] = [];

  for (const entry of index) {
    const haystack = [
      entry.name,
      entry.firstname,
      entry.surname,
      entry.dob,
      entry.urn,
      entry.suburb,
    ]
      .join(' ')
      .toLowerCase();

    if (tokens.every((token) => haystack.includes(token))) {
      matches.push(entry);
      if (matches.length >= 30) break;
    }
  }

  return matches;
}

export async function getGeniePatientXml(filePath: string): Promise<{
  content: string;
  matchedLetters: Record<string, LetterIndexEntry>;
}> {
  if (!filePath) {
    throw new Error('No Genie file ID provided.');
  }

  let content: string;

  if (filePath.startsWith('/') || filePath.includes(':\\')) {
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      const fileName = path.basename(filePath).replace(/'/g, "\\'");
      const folderId = process.env.GOOGLE_DRIVE_FOLDER_ID;
      const drive = await getDriveClient();
      const q = folderId
        ? `'${folderId}' in parents and name = '${fileName}' and trashed = false`
        : `name = '${fileName}' and trashed = false`;
      const listRes = await drive.files.list({ q, fields: 'files(id, name)', pageSize: 1 });
      const match = listRes.data.files?.[0];
      if (!match?.id) {
        throw new Error(`Genie XML file not found locally or on Google Drive: ${path.basename(filePath)}`);
      }
      content = await getFileContent(match.id);
    }
  } else {
    content = await getFileContent(filePath);
  }

  const lettersIndex = await loadLettersIndex();
  const matchedLetters: Record<string, LetterIndexEntry> = {};
  const idTokens = content.match(/\b\d{4,}\b/g);

  if (idTokens) {
    for (const token of idTokens) {
      const entry = lettersIndex[token];
      if (entry && !matchedLetters[token]) {
        matchedLetters[token] = entry;
      }
    }
  }

  return { content, matchedLetters };
}

export async function getGenieLetterPreview(
  fileId: string,
  fileName: string,
  mimeType: string,
): Promise<
  | { type: 'pdf'; base64: string }
  | { type: 'html'; content: string; plainText: string }
> {
  if (mimeType === 'application/pdf' || /\.pdf$/i.test(fileName)) {
    const buffer = await getFileBinary(fileId);
    return { type: 'pdf', base64: buffer.toString('base64') };
  }

  const isWord =
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    mimeType === 'application/msword' ||
    /\.docx?$/i.test(fileName);

  if (isWord) {
    const buffer = await getFileBinary(fileId);
    const content = convertWordDocumentToHtml(buffer, fileName);
    const plainText = extractPlainTextFromHtml(content);
    return { type: 'html', content, plainText };
  }

  const pdfBuffer = await exportFileAsPdf(fileId);
  return { type: 'pdf', base64: pdfBuffer.toString('base64') };
}

export async function getGenieLetterDownload(fileId: string): Promise<string> {
  const buffer = await getFileBinary(fileId);
  return buffer.toString('base64');
}

export async function linkGeniePatient(
  patientId: string,
  genieFileId: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase
    .from('canonical_patient')
    .update({ genie_file_id: genieFileId })
    .eq('id', patientId);

  if (error) {
    const isMissingColumn =
      error.code === '42703' ||
      error.code === 'PGRST204' ||
      error.message?.toLowerCase().includes('genie_file_id');

    if (isMissingColumn) {
      return {
        ok: false,
        error: 'Run supabase_migration_genie_link.sql in Supabase to save links permanently.',
      };
    }

    return { ok: false, error: error.message || 'Failed to save Genie link.' };
  }

  invalidatePatientCache(patientId);
  revalidatePath(`/patient/${patientId}`);
  return { ok: true };
}
