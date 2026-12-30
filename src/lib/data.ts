import { supabase } from './supabase';
import { ClinicalSnapshot } from './clinical-snapshot';
import { getCached } from './server-cache';
import { readEncounterNotes, type ImportedReferral } from './referral-text';
import { getAllLocalPatientDemographics, getLocalPatientDemographics } from './local-demographics';

export type { ClinicalSnapshot };

export interface PatientDetails {
    id: string;
    normalized_name: string;
    display_name: string;
    identity_verified: boolean;
    notes?: string;
    clinical_snapshot?: ClinicalSnapshot | null;
    // Administrative
    date_of_birth?: string | null;
    medicare_number?: string | null;
    address?: string | null;
    ihi_number?: string | null;
    private_health_number?: string | null;
    mobile?: string | null;
    email?: string | null;
    dva_number?: string | null;
    // Clinical
    referring_doctor?: string | null;
    last_encounter_date?: string | null;
    next_recall_date?: string | null;
    // Historical Genie XML archive link
    genie_file_id?: string | null;
}

export interface PatientDirectoryItem {
    id: string;
    display_name: string;
    normalized_name: string;
    identity_verified: boolean;
    last_seen: string | null;
    encounter_count: number;
    record_count: number;
    referring_doctor?: string | null;
    next_recall_date?: string | null;
    date_of_birth?: string | null;
    medicare_number?: string | null;
    suggested_items_count?: number;
    pending_task_count?: number;
}

export interface TimelineEncounter {
    id: string;
    encounter_date: string;
    notes?: string;
    referrals?: ImportedReferral[];
    source_records: Array<{
        id: string;
        heroku_id: number;
        transcription: string; // The raw text
        ai_formatted_transcription?: string; // The pretty text
        consult_date: string;
        created_at_heroku: string;
    }>;
    artifacts: Array<{
        id: string;
        artifact_type: 'RAW_TRANSCRIPT' | 'INTERNAL_NOTE' | 'REFERRER_LETTER' | 'REFERRAL_LETTER' | 'PATIENT_SUMMARY';
        current_version: number;
        versions: Array<{
            version_number: number;
            content: string;
            created_at: string;
        }>;
    }>;
}

type TimelineSourceRecord = TimelineEncounter['source_records'][number];
type TimelineArtifact = TimelineEncounter['artifacts'][number];

const PATIENT_SUMMARY_COLUMNS = `
  id,
  display_name,
  normalized_name,
  identity_verified,
  last_seen,
  encounter_count,
  record_count,
  referring_doctor,
  next_recall_date,
  suggested_items_count,
  pending_task_count
`;

async function fetchAllPaginated<T>(
    buildQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
) {
    const PAGE_SIZE = 1000;
    const rows: T[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await buildQuery(from, from + PAGE_SIZE - 1);
        if (error) return { data: null, error };
        if (!data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE_SIZE) break;
    }
    return { data: rows, error: null };
}

export async function getAllPatientDirectory(): Promise<PatientDirectoryItem[]> {
    return getCached('dashboard:directory', 45_000, async () => {
        const localDemographics = getAllLocalPatientDemographics();
        // Optional fast RPC if supabase_migration_speed_boost.sql has been applied.
        const rpcRes = await supabase.rpc('get_patient_directory_fast');
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
            return (rpcRes.data as PatientDirectoryItem[]).map((patient) => {
                const local = localDemographics.get(patient.id);
                if (!local) return patient;
                return {
                    ...patient,
                    date_of_birth: local.date_of_birth || patient.date_of_birth || null,
                    medicare_number: local.medicare_number || patient.medicare_number || null,
                };
            });
        }

        const [summaryRes, identifierRes] = await Promise.all([
            fetchAllPaginated<PatientDirectoryItem>((from, to) =>
                supabase
                    .from('patient_summary')
                    .select(PATIENT_SUMMARY_COLUMNS)
                    .order('last_seen', { ascending: false, nullsFirst: false })
                    .order('id', { ascending: true })
                    .range(from, to)
            ),
            fetchAllPaginated<{ id: string; date_of_birth: string | null; medicare_number: string | null }>((from, to) =>
                supabase
                    .from('canonical_patient')
                    .select('id, date_of_birth, medicare_number')
                    .order('id', { ascending: true })
                    .range(from, to)
            ),
        ]);

        if (summaryRes.error) {
            throw new Error(summaryRes.error.message);
        }

        const identifierMap = new Map<string, { date_of_birth: string | null; medicare_number: string | null }>();
        for (const row of identifierRes.data || []) {
            identifierMap.set(row.id, {
                date_of_birth: row.date_of_birth ?? null,
                medicare_number: row.medicare_number ?? null,
            });
        }

        return (summaryRes.data || []).map((patient) => {
            const ids = identifierMap.get(patient.id);
            const local = localDemographics.get(patient.id);
            return {
                ...patient,
                date_of_birth: local?.date_of_birth || ids?.date_of_birth || null,
                medicare_number: local?.medicare_number || ids?.medicare_number || null,
            };
        });
    });
}

export async function getRecordCountEstimate(): Promise<number> {
    return getCached('dashboard:record_count', 120_000, async () => {
        const { count } = await supabase
            .from('source_record_cache')
            .select('*', { count: 'estimated', head: true });
        return count || 0;
    });
}

export async function getPatientDetails(id: string) {
    return getCached(`patient:${id}:details`, 45_000, async () => {
        const { data, error } = await supabase
            .from('canonical_patient')
            .select('*')
            .eq('id', id)
            .maybeSingle();

        if (error) throw error;
        if (!data) return null;
        const local = getLocalPatientDemographics(id);
        if (!local) return data as PatientDetails;
        return {
            ...(data as PatientDetails),
            date_of_birth: local.date_of_birth ?? data.date_of_birth ?? null,
            medicare_number: local.medicare_number ?? data.medicare_number ?? null,
            address: local.address ?? data.address ?? null,
            ihi_number: local.ihi_number ?? data.ihi_number ?? null,
            private_health_number: local.private_health_number ?? data.private_health_number ?? null,
            mobile: local.mobile ?? data.mobile ?? null,
            email: local.email ?? data.email ?? null,
            dva_number: local.dva_number ?? data.dva_number ?? null,
        };
    });
}

export async function getPatientTimeline(patientId: string, latestOnly: boolean = true) {
    const cacheKey = `patient:${patientId}:timeline:${latestOnly ? 'latest' : 'full'}`;
    return getCached(cacheKey, 45_000, async () => {
        // 1. Fetch encounters and source records concurrently to eliminate waterfall round-trip
        const [{ data: encounters, error: encError }, { data: records, error: recError }] = await Promise.all([
            supabase
                .from('encounter')
                .select('*')
                .eq('canonical_patient_id', patientId)
                .order('encounter_date', { ascending: false }),
            supabase
                .from('source_record_cache')
                .select('*')
                .eq('canonical_patient_id', patientId)
        ]);

        if (encError) throw encError;
        if (recError) {
            console.error('Error fetching source records:', recError);
        }
        if (!encounters || encounters.length === 0) return [];

        const encounterIds = encounters.map((enc) => enc.id);

        // 2. Fetch associated artifacts for all encounters (latest version only by default)
        let artifacts: unknown[] | null = null;
        if (latestOnly) {
            const latestRes = await supabase
                .from('artifact')
                .select(`
                    id,
                    encounter_id,
                    artifact_type,
                    current_version,
                    versions:artifact_version(version_number, content, created_at)
                `)
                .in('encounter_id', encounterIds)
                .order('version_number', { referencedTable: 'versions', ascending: false })
                .limit(1, { referencedTable: 'versions' });

            if (!latestRes.error) {
                artifacts = latestRes.data;
            } else {
                const fallbackRes = await supabase
                    .from('artifact')
                    .select(`
                        id,
                        encounter_id,
                        artifact_type,
                        current_version,
                        versions:artifact_version(version_number, content, created_at)
                    `)
                    .in('encounter_id', encounterIds);
                if (fallbackRes.error) {
                    console.error('Error fetching artifacts:', fallbackRes.error);
                }
                artifacts = fallbackRes.data;
            }
        } else {
            const fullRes = await supabase
                .from('artifact')
                .select(`
                    id,
                    encounter_id,
                    artifact_type,
                    current_version,
                    versions:artifact_version(version_number, content, created_at)
                `)
                .in('encounter_id', encounterIds);

            if (fullRes.error) {
                console.error('Error fetching artifacts:', fullRes.error);
            }
            artifacts = fullRes.data;
        }

        const recordsByDate = (records || []).reduce<Record<string, TimelineSourceRecord[]>>((acc, record) => {
            const key = record.consult_date;
            if (!acc[key]) acc[key] = [];
            acc[key].push(record as TimelineSourceRecord);
            return acc;
        }, {});

        const artifactsByEncounter = ((artifacts || []) as Array<{ encounter_id: string }>).reduce<Record<string, TimelineArtifact[]>>((acc, artifact) => {
            const key = artifact.encounter_id;
            if (!acc[key]) acc[key] = [];
            acc[key].push(artifact as unknown as TimelineArtifact);
            return acc;
        }, {});

        return encounters.map((enc) => {
            const { notes, referrals } = readEncounterNotes(enc.notes);
            return {
                id: enc.id,
                encounter_date: enc.encounter_date,
                notes: notes ?? undefined,
                referrals,
                source_records: recordsByDate[enc.encounter_date] || [],
                artifacts: artifactsByEncounter[enc.id] || []
            };
        });
    });
}

export interface PatientIssue {
    id: string;
    issue_name: string;
    status: 'active' | 'monitoring' | 'resolved';
    lifecycle_state: 'suggested' | 'accepted' | 'rejected' | 'clinician_entered';
    evidence_quote?: string;
    source_count?: number;
}

export async function getPatientIssues(patientId: string): Promise<PatientIssue[]> {
    const { data, error } = await supabase
        .from('patient_issue')
        .select(`
            *,
            sources:patient_issue_source(count)
        `)
        .eq('canonical_patient_id', patientId)
        .neq('lifecycle_state', 'rejected') // Don't fetch rejected by default
        .order('status', { ascending: true }); // active < monitoring < resolved

    if (error) throw error;

    return data.map((issue) => ({
        ...issue,
        source_count: issue.sources?.[0]?.count || 0
    }));
}

export async function getPatientInvestigations(patientId: string) {
    const { data, error } = await supabase
        .from('patient_investigation')
        .select(`
            id, test_name, test_category, test_date, result_summary, status, next_due_date, lifecycle_state
        `)
        .eq('canonical_patient_id', patientId)
        .order('test_date', { ascending: false });

    if (error) {
        console.error('Error fetching investigations:', error);
        return [];
    }

    return data || [];
}

export async function getPatientInterventions(patientId: string) {
    const { data, error } = await supabase
        .from('patient_intervention')
        .select(`
            id, intervention_name, intervention_type, start_date, end_date, response, response_notes, lifecycle_state
        `)
        .eq('canonical_patient_id', patientId)
        .order('start_date', { ascending: false });

    if (error) {
        console.error('Error fetching interventions:', error);
        return [];
    }

    return data || [];
}

export interface PatientTask {
    id: string;
    task_description: string;
    task_category: 'clinical' | 'administrative' | 'follow_up';
    evidence_quote: string | null;
    status: string;
    lifecycle_state: string;
    confidence: string;
    snoozed_until: string | null;
    created_at: string;
}

export async function getPatientTasks(patientId: string): Promise<PatientTask[]> {
    const today = new Date().toISOString().split('T')[0];

    const { data, error } = await supabase
        .from('patient_task')
        .select('*')
        .eq('canonical_patient_id', patientId)
        .eq('status', 'pending')
        .or(`snoozed_until.is.null,snoozed_until.lte.${today}`)
        .order('created_at', { ascending: false });

    if (error) {
        console.error('Error fetching tasks:', error);
        return [];
    }

    return data || [];
}
