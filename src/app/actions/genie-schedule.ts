'use server';

import { revalidatePath } from 'next/cache';
import { supabase } from '@/lib/supabase';
import { invalidateDashboardCache, invalidateRosterCache } from '@/lib/server-cache';
import { cleanPatientDisplayName, normalizePatientName } from '@/lib/patient-name';
import {
    ingestGenieExportsDir,
    isMissingTableError,
    type GenieIngestSummary,
} from '@/lib/genie/quickreport-ingest';
import { computeDemographicBackfill } from '@/lib/genie/quickreport-parser';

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

        return {
            appointments: (data || []) as GenieAppointment[],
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

        const insertPayload: Record<string, unknown> = {
            display_name: cleanName,
            normalized_name: normalizedName,
            identity_verified: false,
        };
        if (typedAppt.dob) insertPayload.date_of_birth = typedAppt.dob;
        if (typedAppt.medicare_number) insertPayload.medicare_number = typedAppt.medicare_number;
        if (typedAppt.email) insertPayload.email = typedAppt.email;
        if (typedAppt.referring_doctor) insertPayload.referring_doctor = typedAppt.referring_doctor;
        if (typedAppt.mobile) insertPayload.mobile = typedAppt.mobile;

        let patientId: string | null = null;
        let finalDisplayName = cleanName;
        let finalNormalizedName = normalizedName;

        const { data: created, error: createError } = await supabase
            .from('canonical_patient')
            .insert(insertPayload)
            .select('id, display_name, normalized_name')
            .single();

        if (createError) {
            // If patient with this normalized_name already exists, reuse & backfill empty demographics
            if (createError.code === '23505') {
                const { data: existing, error: existingErr } = await supabase
                    .from('canonical_patient')
                    .select('id, display_name, normalized_name, date_of_birth, medicare_number, email, referring_doctor, mobile')
                    .eq('normalized_name', normalizedName)
                    .maybeSingle();
                if (existingErr || !existing) {
                    return { success: false, error: existingErr?.message || createError.message };
                }
                patientId = existing.id;
                finalDisplayName = existing.display_name;
                finalNormalizedName = existing.normalized_name;

                const patch = computeDemographicBackfill(existing, {
                    dob: typedAppt.dob,
                    medicareNumber: typedAppt.medicare_number,
                    email: typedAppt.email,
                    referringDoctor: typedAppt.referring_doctor,
                    mobile: typedAppt.mobile,
                });
                if (Object.keys(patch).length > 0) {
                    await supabase.from('canonical_patient').update(patch).eq('id', patientId);
                }
            } else {
                return { success: false, error: createError.message };
            }
        } else if (created) {
            patientId = created.id;
            finalDisplayName = created.display_name;
            finalNormalizedName = created.normalized_name;
        }

        if (!patientId) {
            return { success: false, error: 'Failed to resolve patient ID.' };
        }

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

        // Also link any other unlinked appointments with the same normalized first+surname and DOB
        if (typedAppt.first_name && typedAppt.surname) {
            let siblingQuery = supabase
                .from('genie_appointments')
                .select('id')
                .is('canonical_patient_id', null)
                .eq('is_non_patient_block', false)
                .ilike('first_name', typedAppt.first_name.trim())
                .ilike('surname', typedAppt.surname.trim());

            if (typedAppt.dob) {
                siblingQuery = siblingQuery.eq('dob', typedAppt.dob);
            } else {
                siblingQuery = siblingQuery.is('dob', null);
            }

            const { data: siblings } = await siblingQuery;
            const siblingIds = (siblings || []).map((s) => s.id).filter((id) => id !== appointmentId);
            if (siblingIds.length > 0) {
                const { error: sibErr } = await supabase
                    .from('genie_appointments')
                    .update({ canonical_patient_id: patientId, updated_at: nowIso })
                    .in('id', siblingIds);
                if (!sibErr) {
                    linkedCount += siblingIds.length;
                }
            }
        }

        invalidateDashboardCache();
        invalidateRosterCache();
        revalidatePath('/');

        return {
            success: true,
            linkedCount,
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
                date_of_birth: typedAppt.dob,
                medicare_number: typedAppt.medicare_number,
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
        const patch = computeDemographicBackfill(patient, {
            dob: typedAppt.dob,
            medicareNumber: typedAppt.medicare_number,
            email: typedAppt.email,
            referringDoctor: typedAppt.referring_doctor,
            mobile: typedAppt.mobile,
        });

        if (Object.keys(patch).length > 0) {
            const { error: patchError } = await supabase
                .from('canonical_patient')
                .update(patch)
                .eq('id', canonicalPatientId);
            if (patchError) {
                console.warn('[genie_appointments] Backfill during link failed:', patchError.message);
            }
        }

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
