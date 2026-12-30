import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
    computeDemographicBackfill,
    matchGenieRowToPatient,
    parseQuickReportText,
    type CanonicalPatientMatchCandidate,
} from './quickreport-parser';
import {
    getAllLocalPatientDemographics,
    upsertLocalAppointmentDemographics,
    upsertLocalPatientDemographics,
    type LocalAppointmentDemographics,
    type LocalPatientDemographicPatch,
} from '../local-demographics';

export interface GenieIngestFileSummary {
    fileName: string;
    totalRows: number;
    patientRows: number;
    blockRows: number;
    matchedCount: number;
    unmatchedCount: number;
    backfilledCount: number;
    cancelledCount: number;
    minDate: string | null;
    maxDate: string | null;
    archivedTo: string | null;
    skipped?: boolean;
    error?: string;
}

export interface GenieIngestSummary {
    exportsDir: string;
    filesFound: number;
    filesProcessed: number;
    totalUpserted: number;
    totalMatched: number;
    totalUnmatched: number;
    totalBackfilled: number;
    totalCancelled: number;
    tableMissing?: boolean;
    error?: string;
    files: GenieIngestFileSummary[];
}

export function getGenieExportsDir(): string {
    return process.env.GENIE_EXPORTS_DIR || path.join(os.homedir(), 'GenieExports');
}

export function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
    if (!error) return false;
    if (error.code === '42P01' || error.code === 'PGRST205') return true;
    const msg = (error.message || '').toLowerCase();
    return (
        (msg.includes('genie_appointments') && msg.includes('does not exist')) ||
        msg.includes('could not find the table') ||
        msg.includes('schema cache')
    );
}

function formatArchiveTimestamp(date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

async function moveFileToProcessed(sourcePath: string, processedDir: string): Promise<string> {
    await fs.mkdir(processedDir, { recursive: true });
    const baseName = path.basename(sourcePath);
    let destPath = path.join(processedDir, baseName);

    try {
        await fs.access(destPath);
        const ext = path.extname(baseName);
        const stem = path.basename(baseName, ext);
        destPath = path.join(processedDir, `${stem}_${formatArchiveTimestamp()}${ext}`);
    } catch {
        // Destination does not exist, safe to use original filename
    }

    await fs.rename(sourcePath, destPath);
    return destPath;
}

async function fetchAllCanonicalPatients(
    supabaseClient: SupabaseClient
): Promise<CanonicalPatientMatchCandidate[]> {
    const PAGE_SIZE = 1000;
    const patients: CanonicalPatientMatchCandidate[] = [];
    const localDemographics = getAllLocalPatientDemographics();

    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabaseClient
            .from('canonical_patient')
            .select('id, display_name, normalized_name, date_of_birth, medicare_number, email, referring_doctor, mobile')
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);

        if (error) {
            throw new Error(`Failed to fetch canonical_patient: ${error.message}`);
        }
        if (!data || data.length === 0) break;
        for (const row of data as CanonicalPatientMatchCandidate[]) {
            const local = localDemographics.get(row.id);
            patients.push({
                ...row,
                date_of_birth: local?.date_of_birth || row.date_of_birth || null,
                medicare_number: local?.medicare_number || row.medicare_number || null,
                email: local?.email || row.email || null,
                mobile: local?.mobile || row.mobile || null,
            });
        }
        if (data.length < PAGE_SIZE) break;
    }

    return patients;
}

export async function ingestGenieExportsDir(
    supabaseClient: SupabaseClient,
    options?: {
        exportsDir?: string;
        dryRun?: boolean;
    }
): Promise<GenieIngestSummary> {
    const exportsDir = options?.exportsDir || getGenieExportsDir();
    const dryRun = Boolean(options?.dryRun);
    const processedDir = path.join(exportsDir, 'processed');

    const summary: GenieIngestSummary = {
        exportsDir,
        filesFound: 0,
        filesProcessed: 0,
        totalUpserted: 0,
        totalMatched: 0,
        totalUnmatched: 0,
        totalBackfilled: 0,
        totalCancelled: 0,
        files: [],
    };

    let entries: string[];
    try {
        const dirents = await fs.readdir(exportsDir, { withFileTypes: true });
        entries = dirents
            .filter((d) => d.isFile() && !d.name.startsWith('.') && /\.(txt|csv)$/i.test(d.name))
            .map((d) => d.name)
            .sort();
    } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') {
            return summary;
        }
        summary.error = err instanceof Error ? err.message : String(err);
        return summary;
    }

    summary.filesFound = entries.length;
    if (entries.length === 0) {
        return summary;
    }

    // Fail fast without moving any files if genie_appointments migration hasn't been applied
    if (!dryRun) {
        const { error: probeError } = await supabaseClient
            .from('genie_appointments')
            .select('id')
            .limit(1);
        if (probeError) {
            if (isMissingTableError(probeError)) {
                summary.tableMissing = true;
                summary.error = 'Table genie_appointments does not exist yet. Run supabase_migration_genie_appointments.sql in Supabase SQL Editor.';
                return summary;
            }
            summary.error = probeError.message;
            return summary;
        }
    }

    let patients: CanonicalPatientMatchCandidate[] = [];
    try {
        patients = await fetchAllCanonicalPatients(supabaseClient);
    } catch (err) {
        summary.error = err instanceof Error ? err.message : String(err);
        return summary;
    }

    // Track in-memory updates so multiple appointments for the same patient in one file don't re-patch
    const patientMap = new Map<string, CanonicalPatientMatchCandidate>();
    for (const p of patients) {
        patientMap.set(p.id, { ...p });
    }

    for (const fileName of entries) {
        const filePath = path.join(exportsDir, fileName);
        const fileSummary: GenieIngestFileSummary = {
            fileName,
            totalRows: 0,
            patientRows: 0,
            blockRows: 0,
            matchedCount: 0,
            unmatchedCount: 0,
            backfilledCount: 0,
            cancelledCount: 0,
            minDate: null,
            maxDate: null,
            archivedTo: null,
        };

        try {
            const rawText = await fs.readFile(filePath, 'utf8');
            const parsed = parseQuickReportText(rawText);

            fileSummary.totalRows = parsed.rows.length;
            fileSummary.minDate = parsed.minDate;
            fileSummary.maxDate = parsed.maxDate;

            if (parsed.rows.length === 0 || !parsed.minDate || !parsed.maxDate) {
                fileSummary.skipped = true;
                fileSummary.error = 'No recognized appointment rows found (skipped without moving).';
                summary.files.push(fileSummary);
                continue;
            }

            const nowIso = new Date().toISOString();
            const upsertPayload: Array<Record<string, unknown>> = [];
            const localApptRows: Array<Omit<LocalAppointmentDemographics, 'updated_at'> & { updated_at: string }> = [];
            const fileDedupeKeys = new Set<string>();
            const pendingCloudReferrerBackfills = new Map<string, string>();
            const pendingLocalBackfills = new Map<string, LocalPatientDemographicPatch>();

            for (const row of parsed.rows) {
                fileDedupeKeys.add(row.dedupeKey);

                let canonicalPatientId: string | null = null;
                if (row.isNonPatientBlock) {
                    fileSummary.blockRows++;
                } else {
                    fileSummary.patientRows++;
                    const matched = matchGenieRowToPatient(row, patients);
                    if (matched) {
                        canonicalPatientId = matched.id;
                        fileSummary.matchedCount++;

                        const currentState = patientMap.get(matched.id) || matched;
                        const patch = computeDemographicBackfill(currentState, row);
                        if (patch.referring_doctor) {
                            pendingCloudReferrerBackfills.set(matched.id, patch.referring_doctor);
                        }

                        const localPatch: LocalPatientDemographicPatch = {};
                        if (patch.date_of_birth) localPatch.date_of_birth = patch.date_of_birth;
                        if (patch.medicare_number) localPatch.medicare_number = patch.medicare_number;
                        if (patch.email) localPatch.email = patch.email;
                        if (patch.mobile) localPatch.mobile = patch.mobile;
                        if (row.sex) localPatch.sex = row.sex;
                        if (row.usualGp) localPatch.usual_gp = row.usualGp;

                        if (Object.keys(localPatch).length > 0) {
                            const mergedLocal = { ...(pendingLocalBackfills.get(matched.id) || {}), ...localPatch };
                            pendingLocalBackfills.set(matched.id, mergedLocal);
                        }
                        if (Object.keys(patch).length > 0) {
                            patientMap.set(matched.id, { ...currentState, ...patch });
                        }
                    } else {
                        fileSummary.unmatchedCount++;
                    }

                    // Store full appointment demographics strictly in local SQLite
                    localApptRows.push({
                        dedupe_key: row.dedupeKey,
                        canonical_patient_id: canonicalPatientId,
                        appointment_date: row.appointmentDate,
                        raw_name: row.rawName,
                        first_name: row.firstName,
                        surname: row.surname,
                        dob: row.dob,
                        sex: row.sex,
                        medicare_number: row.medicareNumber,
                        mobile: row.mobile,
                        email: row.email,
                        usual_gp: row.usualGp,
                        updated_at: nowIso,
                    });
                }

                // Cloud payload: ONLY name, referrer, reason, schedule times (NO extra demographics)
                upsertPayload.push({
                    dedupe_key: row.dedupeKey,
                    appointment_date: row.appointmentDate,
                    start_time: row.startTime,
                    raw_name: row.rawName,
                    first_name: row.firstName,
                    surname: row.surname,
                    dob: null,
                    sex: null,
                    medicare_number: null,
                    mobile: null,
                    email: null,
                    referring_doctor: row.referringDoctor,
                    usual_gp: null,
                    reason: row.reason,
                    is_non_patient_block: row.isNonPatientBlock,
                    canonical_patient_id: canonicalPatientId,
                    status: 'active',
                    source_file: fileName,
                    updated_at: nowIso,
                });
            }

            if (!dryRun) {
                // 1a. Save full appointment demographics to local SQLite ONLY
                if (localApptRows.length > 0) {
                    upsertLocalAppointmentDemographics(localApptRows);
                }

                // 1b. Backfill empty demographics on matched patients in local SQLite ONLY
                for (const [patientId, localPatch] of pendingLocalBackfills.entries()) {
                    const updated = upsertLocalPatientDemographics(patientId, { ...localPatch, source: 'genie_quickreport' }, { overwriteNonEmpty: true });
                    if (updated) {
                        fileSummary.backfilledCount++;
                    }
                }

                // 1c. Backfill ONLY referring_doctor in Supabase canonical_patient
                for (const [patientId, referringDoctor] of pendingCloudReferrerBackfills.entries()) {
                    const { error: patchError } = await supabaseClient
                        .from('canonical_patient')
                        .update({ referring_doctor: referringDoctor })
                        .eq('id', patientId);
                    if (patchError) {
                        console.warn(`[genie-ingest] Referrer backfill failed for ${patientId}:`, patchError.message);
                    }
                }

                // 2. Upsert appointments in chunks
                const CHUNK_SIZE = 200;
                for (let i = 0; i < upsertPayload.length; i += CHUNK_SIZE) {
                    const chunk = upsertPayload.slice(i, i + CHUNK_SIZE);
                    const { error: upsertError } = await supabaseClient
                        .from('genie_appointments')
                        .upsert(chunk, { onConflict: 'dedupe_key' });
                    if (upsertError) {
                        if (isMissingTableError(upsertError)) {
                            summary.tableMissing = true;
                            summary.error = 'Table genie_appointments does not exist yet.';
                            summary.files.push(fileSummary);
                            return summary;
                        }
                        throw new Error(`Upsert failed: ${upsertError.message}`);
                    }
                }

                // 3. Reconcile [minDate..maxDate]: mark previously active rows missing from this file as cancelled
                const { data: existingInRange, error: rangeError } = await supabaseClient
                    .from('genie_appointments')
                    .select('id, dedupe_key')
                    .gte('appointment_date', parsed.minDate)
                    .lte('appointment_date', parsed.maxDate)
                    .eq('status', 'active');

                if (rangeError) {
                    console.warn(`[genie-ingest] Reconciliation query failed:`, rangeError.message);
                } else if (existingInRange && existingInRange.length > 0) {
                    const toCancelIds = existingInRange
                        .filter((r) => !fileDedupeKeys.has(r.dedupe_key))
                        .map((r) => r.id);

                    if (toCancelIds.length > 0) {
                        for (let i = 0; i < toCancelIds.length; i += CHUNK_SIZE) {
                            const chunkIds = toCancelIds.slice(i, i + CHUNK_SIZE);
                            const { error: cancelError } = await supabaseClient
                                .from('genie_appointments')
                                .update({ status: 'cancelled', updated_at: nowIso })
                                .in('id', chunkIds);
                            if (cancelError) {
                                console.warn(`[genie-ingest] Cancel update failed:`, cancelError.message);
                            } else {
                                fileSummary.cancelledCount += chunkIds.length;
                            }
                        }
                    }
                }

                // 4. Archive file into processed/
                fileSummary.archivedTo = await moveFileToProcessed(filePath, processedDir);
            } else {
                fileSummary.backfilledCount = pendingLocalBackfills.size;
            }

            summary.filesProcessed++;
            summary.totalUpserted += fileSummary.totalRows;
            summary.totalMatched += fileSummary.matchedCount;
            summary.totalUnmatched += fileSummary.unmatchedCount;
            summary.totalBackfilled += fileSummary.backfilledCount;
            summary.totalCancelled += fileSummary.cancelledCount;
        } catch (err) {
            fileSummary.error = err instanceof Error ? err.message : String(err);
        }

        summary.files.push(fileSummary);
    }

    return summary;
}
