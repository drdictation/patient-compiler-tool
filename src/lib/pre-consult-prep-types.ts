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
    latest_encounter_id: string | null;
    latest_encounter_date: string | null;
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
    reviewed_at?: string | null;
}

export interface PreConsultBatchStatus {
    running: boolean;
    mode: 'standard' | 'deep';
    label?: string;
    started_at: string;
    updated_at: string;
    total: number;
    completed: number;
    skipped_new: number;
    failed: number;
    current_patient_name: string | null;
    completed_patient_ids: string[];
    error?: string | null;
}
