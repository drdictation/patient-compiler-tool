'use server';

import fs from 'node:fs/promises';
import path from 'node:path';
import { revalidatePath } from 'next/cache';
import { supabase } from '@/lib/supabase';
import { invalidateDashboardCache, invalidateRosterCache } from '@/lib/server-cache';
import { cleanPatientDisplayName, normalizePatientName } from '@/lib/patient-name';
import {
    ingestGenieExportsDir,
    isMissingTableError,
    type GenieIngestSummary,
} from '@/lib/genie/quickreport-ingest';
import { matchGeniePatients, type PatientIndexEntry } from '@/lib/genie/matcher';
import {
    getAllLocalPatientDemographics,
    getLocalAppointmentDemographicsMap,
    linkLocalAppointmentDemographics,
    upsertLocalPatientDemographics,
    type LocalPatientDemographicPatch,
} from '@/lib/local-demographics';
import { triggerTomorrowPreConsultPrepBackground } from '@/lib/pre-consult-prep';

const PATIENT_INDEX_PATH = path.join(process.cwd(), 'data', 'genie', 'patient-index.json');
let cachedArchiveIndex: PatientIndexEntry[] | null = null;

async function loadGenieArchiveIndex(): Promise<PatientIndexEntry[]> {
    if (cachedArchiveIndex) return cachedArchiveIndex;
    try {
        const raw = await fs.readFile(PATIENT_INDEX_PATH, 'utf8');
        cachedArchiveIndex = JSON.parse(raw) as PatientIndexEntry[];
        return cachedArchiveIndex;
    } catch {
        return [];
    }
}

export interface GenieArchiveMatchHint {
    filePath: string;
    file: string;
    name: string;
    dob: string;
    matchType: 'dob_match' | 'exact' | 'similar';
    score: number;
    autoLinkable: boolean;
}

function findArchiveHint(
    fullName: string,
    dob: string | null | undefined,
    index: PatientIndexEntry[]
): GenieArchiveMatchHint | null {
    if (index.length === 0 || !fullName.trim()) return null;
    const matchRes = matchGeniePatients(fullName, dob, index);
    const top = matchRes.candidates[0];
    if (matchRes.autoLoadEntry) {
        const entry = matchRes.autoLoadEntry;
        const matchType = top && (top.matchType === 'dob_match' || top.matchType === 'exact')
            ? top.matchType
            : 'exact';
        return {
            filePath: entry.filePath,
            file: entry.file,
            name: entry.name,
            dob: entry.dob,
            matchType,
            score: top?.score ?? 100,
            autoLinkable: true,
        };
    }
    if (top && top.score >= 85) {
        return {
            filePath: top.entry.filePath,
            file: top.entry.file,
            name: top.entry.name,
            dob: top.entry.dob,
            matchType: top.matchType === 'linked' ? 'exact' : top.matchType,
            score: top.score,
            autoLinkable: false,
        };
    }
    return null;
}

export interface GenieAppointment {
    id: string;
    dedupe_key: string;
    appointment_date: string; // YYYY-MM-DD
    start_time: string; // HH:MM:SS
    raw_name: string;
    first_name: string | null;
    surname: string | null;
    dob: string | null;
    sex: string | null;
    medicare_number: string | null;
    mobile: string | null;
    email: string | null;
    referring_doctor: string | null;
    usual_gp: string | null;
    reason: string | null;
    is_non_patient_block: boolean;
    canonical_patient_id: string | null;
    status: string;
    source_file: string | null;
    imported_at: string;
    updated_at: string;
    genie_archive_match?: GenieArchiveMatchHint | null;
}

export interface GetGenieAppointmentsResult {
    appointments: GenieAppointment[];
    tableMissing: boolean;
    error?: string;
}

export async function getGenieAppointments(options?: {
    startDate?: string;
    endDate?: string;
    includeCancelled?: boolean;
}): Promise<GetGenieAppointmentsResult> {
    try {
        let query = supabase
            .from('genie_appointments')
            .select('*')
            .order('appointment_date', { ascending: true })
            .order('start_time', { ascending: true });

        if (options?.startDate) {
            query = query.gte('appointment_date', options.startDate);
        }
        if (options?.endDate) {
            query = query.lte('appointment_date', options.endDate);
        }
        if (!options?.includeCancelled) {
            query = query.eq('status', 'active');
        }

        const { data, error } = await query;

        if (error) {
            if (isMissingTableError(error)) {
                return { appointments: [], tableMissing: true };
            }
            console.warn('[genie_appointments] Fetch failed:', error.message);
            return { appointments: [], tableMissing: false, error: error.message };
        }

        const rawAppointments = (data || []) as GenieAppointment[];
        const dedupeKeys = rawAppointments.map((a) => a.dedupe_key);
        const localApptMap = getLocalAppointmentDemographicsMap(dedupeKeys);
        const localPatientMap = getAllLocalPatientDemographics();

        // Merge local-only SQLite demographics onto cloud appointment records (no-op on Vercel)
        const mergedAppointments = rawAppointments.map((a) => {
            const localAppt = localApptMap.get(a.dedupe_key);
            const localPt = a.canonical_patient_id ? localPatientMap.get(a.canonical_patient_id) : undefined;
            return {
                ...a,
                dob: localAppt?.dob ?? localPt?.date_of_birth ?? a.dob ?? null,
                sex: localAppt?.sex ?? localPt?.sex ?? a.sex ?? null,
                medicare_number: localAppt?.medicare_number ?? localPt?.medicare_number ?? a.medicare_number ?? null,
                mobile: localAppt?.mobile ?? localPt?.mobile ?? a.mobile ?? null,
                email: localAppt?.email ?? localPt?.email ?? a.email ?? null,
                usual_gp: localAppt?.usual_gp ?? localPt?.usual_gp ?? a.usual_gp ?? null,
            };
        });

        const hasUnlinked = mergedAppointments.some(
            (a) => !a.canonical_patient_id && !a.is_non_patient_block && a.status === 'active'
        );
        const archiveIndex = hasUnlinked ? await loadGenieArchiveIndex() : [];

        const appointments = mergedAppointments.map((a) => {
            if (!a.canonical_patient_id && !a.is_non_patient_block && a.status === 'active') {
                const fullName = [a.first_name, a.surname].filter(Boolean).join(' ').trim() || a.raw_name;
                return {
                    ...a,
                    genie_archive_match: findArchiveHint(fullName, a.dob, archiveIndex),
                };
            }
            return { ...a, genie_archive_match: null };
        });

        return {
            appointments,
            tableMissing: false,
        };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (isMissingTableError({ message: msg })) {
            return { appointments: [], tableMissing: true };
        }
        console.warn('[genie_appointments] Fetch error:', msg);
        return { appointments: [], tableMissing: false, error: msg };
    }
}

export async function syncLocalGenieExportsAction(): Promise<GenieIngestSummary> {
    const summary = await ingestGenieExportsDir(supabase);
    if (summary.filesProcessed > 0) {
        invalidateDashboardCache();
        invalidateRosterCache();
        revalidatePath('/');
        triggerTomorrowPreConsultPrepBackground({ sendEmail: true });
    }
    return summary;
}

export interface CreatedPatientSummary {
    id: string;
    display_name: string;
    normalized_name: string;
    identity_verified: boolean;
    last_seen: string | null;
    encounter_count: number;
    record_count: number;
    referring_doctor: string | null;
    next_recall_date: string | null;
    date_of_birth: string | null;
    medicare_number: string | null;
}

export async function createAndLinkGeniePatientAction(appointmentId: string): Promise<{
    success: boolean;
    patient?: CreatedPatientSummary;
    linkedCount?: number;
    linkedArchive?: boolean;
    error?: string;
}> {
    try {
        const { data: appt, error: apptError } = await supabase
            .from('genie_appointments')
            .select('*')
            .eq('id', appointmentId)
            .single();

        if (apptError || !appt) {
            return { success: false, error: apptError?.message || 'Appointment not found' };
        }

        const typedAppt = appt as GenieAppointment;
        if (typedAppt.is_non_patient_block) {
            return { success: false, error: 'Cannot create a patient from a non-patient calendar block.' };
        }

        const rawDisplayName = [typedAppt.first_name, typedAppt.surname].filter(Boolean).join(' ').trim() || typedAppt.raw_name;
        const cleanName = cleanPatientDisplayName(rawDisplayName);
        const normalizedName = normalizePatientName(cleanName);

        // Read sensitive demographics from local SQLite (fallback to legacy cloud fields if not wiped yet)
        const localApptDemo = getLocalAppointmentDemographicsMap([typedAppt.dedupe_key]).get(typedAppt.dedupe_key);
        const effectiveDob = localApptDemo?.dob ?? typedAppt.dob ?? null;
        const effectiveMedicare = localApptDemo?.medicare_number ?? typedAppt.medicare_number ?? null;
        const effectiveEmail = localApptDemo?.email ?? typedAppt.email ?? null;
        const effectiveMobile = localApptDemo?.mobile ?? typedAppt.mobile ?? null;
        const effectiveSex = localApptDemo?.sex ?? typedAppt.sex ?? null;
        const effectiveUsualGp = localApptDemo?.usual_gp ?? typedAppt.usual_gp ?? null;

        const archiveIndex = await loadGenieArchiveIndex();
        const archiveMatch = matchGeniePatients(cleanName, effectiveDob, archiveIndex);
        const matchedArchiveFileId = archiveMatch.autoLoadEntry?.filePath || null;
        let linkedArchive = false;

        // Cloud payload: ONLY name, referrer, genie_file_id (NO extra demographics)
        const insertPayload: Record<string, unknown> = {
            display_name: cleanName,
            normalized_name: normalizedName,
            identity_verified: false,
        };
        if (typedAppt.referring_doctor) insertPayload.referring_doctor = typedAppt.referring_doctor;
        if (matchedArchiveFileId) {
            insertPayload.genie_file_id = matchedArchiveFileId;
        }

        let patientId: string | null = null;
        let finalDisplayName = cleanName;
        let finalNormalizedName = normalizedName;

        const { data: created, error: createError } = await supabase
            .from('canonical_patient')
            .insert(insertPayload)
            .select('id, display_name, normalized_name')
            .single();

        if (createError) {
            // If patient with this normalized_name already exists, reuse & backfill ONLY cloud-safe fields
            if (createError.code === '23505') {
                const { data: existing, error: existingErr } = await supabase
                    .from('canonical_patient')
                    .select('id, display_name, normalized_name, referring_doctor, genie_file_id')
                    .eq('normalized_name', normalizedName)
                    .maybeSingle();
                if (existingErr || !existing) {
                    return { success: false, error: existingErr?.message || createError.message };
                }
                patientId = existing.id;
                finalDisplayName = existing.display_name;
                finalNormalizedName = existing.normalized_name;

                const cloudPatch: Record<string, string> = {};
                if (!existing.referring_doctor && typedAppt.referring_doctor) {
                    cloudPatch.referring_doctor = typedAppt.referring_doctor;
                }
                if (!existing.genie_file_id && matchedArchiveFileId) {
                    cloudPatch.genie_file_id = matchedArchiveFileId;
                    linkedArchive = true;
                }
                if (Object.keys(cloudPatch).length > 0) {
                    await supabase.from('canonical_patient').update(cloudPatch).eq('id', patientId);
                }
            } else {
                return { success: false, error: createError.message };
            }
        } else if (created) {
            patientId = created.id;
            finalDisplayName = created.display_name;
            finalNormalizedName = created.normalized_name;
            linkedArchive = Boolean(matchedArchiveFileId);
        }

        if (!patientId) {
            return { success: false, error: 'Failed to resolve patient ID.' };
        }

        // Persist sensitive demographics strictly in local SQLite
        upsertLocalPatientDemographics(
            patientId,
            {
                date_of_birth: effectiveDob,
                medicare_number: effectiveMedicare,
                email: effectiveEmail,
                mobile: effectiveMobile,
                sex: effectiveSex,
                usual_gp: effectiveUsualGp,
            },
            { overwrite: false }
        );
        linkLocalAppointmentDemographics(typedAppt.dedupe_key, patientId);

        const nowIso = new Date().toISOString();
        let linkedCount = 0;

        // Link this appointment
        const { error: linkErr } = await supabase
            .from('genie_appointments')
            .update({ canonical_patient_id: patientId, updated_at: nowIso })
            .eq('id', appointmentId);

        if (linkErr) {
            return { success: false, error: linkErr.message };
        }
        linkedCount = 1;

        // Also link any other unlinked appointments with same normalized first+surname (and matching local DOB if present)
        if (typedAppt.first_name && typedAppt.surname) {
            const { data: candidates } = await supabase
                .from('genie_appointments')
                .select('id, dedupe_key, dob')
                .is('canonical_patient_id', null)
                .eq('is_non_patient_block', false)
                .ilike('first_name', typedAppt.first_name.trim())
                .ilike('surname', typedAppt.surname.trim());

            const siblingCandidates = (candidates || []).filter((s) => s.id !== appointmentId);
            const siblingLocalMap = getLocalAppointmentDemographicsMap(siblingCandidates.map((s) => s.dedupe_key));
            const matchingSiblings = siblingCandidates.filter((s) => {
                const sDob = siblingLocalMap.get(s.dedupe_key)?.dob ?? s.dob ?? null;
                if (effectiveDob && sDob && effectiveDob !== sDob) return false;
                return true;
            });

            const siblingIds = matchingSiblings.map((s) => s.id);
            if (siblingIds.length > 0) {
                const { error: sibErr } = await supabase
                    .from('genie_appointments')
                    .update({ canonical_patient_id: patientId, updated_at: nowIso })
                    .in('id', siblingIds);
                if (!sibErr) {
                    linkedCount += siblingIds.length;
                    for (const s of matchingSiblings) {
                        linkLocalAppointmentDemographics(s.dedupe_key, patientId);
                    }
                }
            }
        }

        invalidateDashboardCache();
        invalidateRosterCache();
        revalidatePath('/');

        return {
            success: true,
            linkedCount,
            linkedArchive,
            patient: {
                id: patientId,
                display_name: finalDisplayName,
                normalized_name: finalNormalizedName,
                identity_verified: false,
                last_seen: null,
                encounter_count: 0,
                record_count: 0,
                referring_doctor: typedAppt.referring_doctor,
                next_recall_date: null,
                date_of_birth: effectiveDob,
                medicare_number: effectiveMedicare,
            },
        };
    } catch (err) {
        return {
            success: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

export async function linkGenieAppointmentToPatientAction(
    appointmentId: string,
    canonicalPatientId: string
): Promise<{ success: boolean; error?: string }> {
    try {
        const [{ data: appt, error: apptError }, { data: patient, error: patientError }] = await Promise.all([
            supabase.from('genie_appointments').select('*').eq('id', appointmentId).single(),
            supabase
                .from('canonical_patient')
                .select('id, display_name, normalized_name, date_of_birth, medicare_number, email, referring_doctor, mobile')
                .eq('id', canonicalPatientId)
                .single(),
        ]);

        if (apptError || !appt) {
            return { success: false, error: apptError?.message || 'Appointment not found' };
        }
        if (patientError || !patient) {
            return { success: false, error: patientError?.message || 'Patient not found' };
        }

        const typedAppt = appt as GenieAppointment;
        const localApptDemo = getLocalAppointmentDemographicsMap([typedAppt.dedupe_key]).get(typedAppt.dedupe_key);

        // Backfill ONLY referring_doctor in Supabase canonical_patient
        if ((!patient.referring_doctor || !patient.referring_doctor.trim()) && typedAppt.referring_doctor) {
            const { error: patchError } = await supabase
                .from('canonical_patient')
                .update({ referring_doctor: typedAppt.referring_doctor })
                .eq('id', canonicalPatientId);
            if (patchError) {
                console.warn('[genie_appointments] Referrer backfill during link failed:', patchError.message);
            }
        }

        // Backfill sensitive demographics strictly in local SQLite
        const localPatch: LocalPatientDemographicPatch = {
            date_of_birth: localApptDemo?.dob ?? typedAppt.dob,
            medicare_number: localApptDemo?.medicare_number ?? typedAppt.medicare_number,
            email: localApptDemo?.email ?? typedAppt.email,
            mobile: localApptDemo?.mobile ?? typedAppt.mobile,
            sex: localApptDemo?.sex ?? typedAppt.sex,
            usual_gp: localApptDemo?.usual_gp ?? typedAppt.usual_gp,
        };
        upsertLocalPatientDemographics(canonicalPatientId, localPatch, { overwrite: false });
        linkLocalAppointmentDemographics(typedAppt.dedupe_key, canonicalPatientId);

        const { error: linkError } = await supabase
            .from('genie_appointments')
            .update({ canonical_patient_id: canonicalPatientId, updated_at: new Date().toISOString() })
            .eq('id', appointmentId);

        if (linkError) {
            return { success: false, error: linkError.message };
        }

        invalidateDashboardCache();
        invalidateRosterCache();
        revalidatePath('/');
        return { success: true };
    } catch (err) {
        return {
            success: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

export interface CreatePatientXmlSuggestion {
    name: string;
    dob: string;
    suburb: string;
    filePath: string;
}

export interface CreatePatientCalendarSuggestion {
    appointmentId: string;
    displayName: string;
    dob: string | null;
    appointmentDate: string;
    referringDoctor: string | null;
    hasArchiveMatch: boolean;
}

export async function findAutoLinkArchiveFileId(
    displayName: string,
    dob?: string | null
): Promise<string | null> {
    const cleanName = cleanPatientDisplayName(displayName);
    if (!cleanName) return null;
    const index = await loadGenieArchiveIndex();
    if (index.length === 0) return null;
    const match = matchGeniePatients(cleanName, dob, index);
    return match.autoLoadEntry?.filePath ?? null;
}

export async function relinkUnlinkedGenieAppointmentsForPatient(
    patientId: string,
    displayName: string,
    dob?: string | null
): Promise<number> {
    try {
        const targetNorm = normalizePatientName(displayName);
        if (!targetNorm) return 0;

        const { data: rows, error } = await supabase
            .from('genie_appointments')
            .select('id, dedupe_key, first_name, surname, raw_name, dob, medicare_number, email, referring_doctor, mobile, sex, usual_gp')
            .is('canonical_patient_id', null)
            .eq('is_non_patient_block', false)
            .eq('status', 'active');

        if (error) {
            if (isMissingTableError(error)) return 0;
            console.warn('[genie_appointments] Relink query failed:', error.message);
            return 0;
        }
        if (!rows || rows.length === 0) return 0;

        const localApptMap = getLocalAppointmentDemographicsMap(rows.map((r) => r.dedupe_key));
        const normalizedTargetDob = dob ? dob.slice(0, 10) : null;
        const matched = rows.filter((r) => {
            const fullName = [r.first_name, r.surname].filter(Boolean).join(' ').trim() || r.raw_name;
            if (normalizePatientName(fullName) !== targetNorm) return false;
            const localDob = localApptMap.get(r.dedupe_key)?.dob ?? r.dob;
            const rowDob = localDob ? String(localDob).slice(0, 10) : null;
            if (normalizedTargetDob && rowDob && normalizedTargetDob !== rowDob) return false;
            return true;
        });

        if (matched.length === 0) return 0;

        const matchedIds = matched.map((m) => m.id);
        const nowIso = new Date().toISOString();
        const { error: updateError } = await supabase
            .from('genie_appointments')
            .update({ canonical_patient_id: patientId, updated_at: nowIso })
            .in('id', matchedIds);

        if (updateError) {
            console.warn('[genie_appointments] Relink update failed:', updateError.message);
            return 0;
        }

        // Link and backfill sensitive demographics strictly in local SQLite
        const first = matched[0];
        const firstLocal = localApptMap.get(first.dedupe_key);
        upsertLocalPatientDemographics(
            patientId,
            {
                date_of_birth: firstLocal?.dob ?? first.dob,
                medicare_number: firstLocal?.medicare_number ?? first.medicare_number,
                email: firstLocal?.email ?? first.email,
                mobile: firstLocal?.mobile ?? first.mobile,
                sex: firstLocal?.sex ?? first.sex,
                usual_gp: firstLocal?.usual_gp ?? first.usual_gp,
            },
            { overwrite: false }
        );
        for (const m of matched) {
            linkLocalAppointmentDemographics(m.dedupe_key, patientId);
        }

        // Backfill ONLY referring_doctor in Supabase canonical_patient
        if (first.referring_doctor) {
            const { data: patient } = await supabase
                .from('canonical_patient')
                .select('id, referring_doctor')
                .eq('id', patientId)
                .maybeSingle();
            if (patient && (!patient.referring_doctor || !patient.referring_doctor.trim())) {
                await supabase
                    .from('canonical_patient')
                    .update({ referring_doctor: first.referring_doctor })
                    .eq('id', patientId);
            }
        }

        return matchedIds.length;
    } catch (err) {
        console.warn('[genie_appointments] Relink error:', err);
        return 0;
    }
}

export async function searchCreatePatientSuggestionsAction(query: string): Promise<{
    xmlMatches: CreatePatientXmlSuggestion[];
    calendarMatches: CreatePatientCalendarSuggestion[];
}> {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
        return { xmlMatches: [], calendarMatches: [] };
    }

    const tokens = trimmed.toLowerCase().split(/\s+/).filter(Boolean);
    const archiveIndex = await loadGenieArchiveIndex();

    // 1. XML archive suggestions (prioritize matchGeniePatients candidates, then token search)
    const xmlSeen = new Set<string>();
    const xmlMatches: CreatePatientXmlSuggestion[] = [];

    if (archiveIndex.length > 0) {
        const fuzzy = matchGeniePatients(trimmed, null, archiveIndex);
        for (const c of fuzzy.candidates) {
            if (xmlMatches.length >= 5) break;
            if (!xmlSeen.has(c.entry.filePath)) {
                xmlSeen.add(c.entry.filePath);
                xmlMatches.push({
                    name: c.entry.name,
                    dob: c.entry.dob,
                    suburb: c.entry.suburb,
                    filePath: c.entry.filePath,
                });
            }
        }

        if (xmlMatches.length < 5) {
            for (const entry of archiveIndex) {
                if (xmlMatches.length >= 5) break;
                if (xmlSeen.has(entry.filePath)) continue;
                const haystack = [entry.name, entry.firstname, entry.surname, entry.dob, entry.suburb]
                    .join(' ')
                    .toLowerCase();
                if (tokens.every((t) => haystack.includes(t))) {
                    xmlSeen.add(entry.filePath);
                    xmlMatches.push({
                        name: entry.name,
                        dob: entry.dob,
                        suburb: entry.suburb,
                        filePath: entry.filePath,
                    });
                }
            }
        }
    }

    // 2. Unlinked active Genie Calendar suggestions (deduplicated per patient)
    const calendarMatches: CreatePatientCalendarSuggestion[] = [];
    try {
        const { data, error } = await supabase
            .from('genie_appointments')
            .select('id, dedupe_key, first_name, surname, raw_name, dob, appointment_date, referring_doctor')
            .is('canonical_patient_id', null)
            .eq('is_non_patient_block', false)
            .eq('status', 'active')
            .order('appointment_date', { ascending: true });

        if (!error && data) {
            const localApptMap = getLocalAppointmentDemographicsMap(data.map((r) => r.dedupe_key));
            const calSeen = new Set<string>();
            for (const row of data) {
                if (calendarMatches.length >= 5) break;
                const displayName =
                    [row.first_name, row.surname].filter(Boolean).join(' ').trim() || row.raw_name;
                const effectiveDob = localApptMap.get(row.dedupe_key)?.dob ?? row.dob ?? null;
                const haystack = [displayName, row.first_name, row.surname, row.raw_name, effectiveDob]
                    .filter(Boolean)
                    .join(' ')
                    .toLowerCase();
                if (!tokens.every((t) => haystack.includes(t))) continue;

                const dedupeKey = `${normalizePatientName(displayName)}|${effectiveDob || ''}`;
                if (calSeen.has(dedupeKey)) continue;
                calSeen.add(dedupeKey);

                const archiveHint = findArchiveHint(displayName, effectiveDob, archiveIndex);
                calendarMatches.push({
                    appointmentId: row.id,
                    displayName,
                    dob: effectiveDob,
                    appointmentDate: row.appointment_date,
                    referringDoctor: row.referring_doctor,
                    hasArchiveMatch: Boolean(archiveHint),
                });
            }
        }
    } catch {
        // Gracefully ignore if table missing or unreachable
    }

    return { xmlMatches, calendarMatches };
}
