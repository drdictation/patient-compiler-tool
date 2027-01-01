-- Migration: Pre-Consult Prep Briefs (synced from Local Mac LM Studio)
-- Local Mac runs local LLM inference (free/private) and upserts finished briefs here
-- so the /prep mobile walking reader, Patient page, and SmartNoteDialog cockpit work across all devices.

CREATE TABLE IF NOT EXISTS patient_pre_consult_prep (
    patient_id UUID PRIMARY KEY REFERENCES canonical_patient(id) ON DELETE CASCADE,
    patient_name TEXT NOT NULL,
    mode TEXT NOT NULL DEFAULT 'standard',
    model TEXT NOT NULL,
    latest_encounter_id UUID,
    latest_encounter_date DATE,
    encounter_count INTEGER NOT NULL DEFAULT 0,
    raw_transcripts_used_pass2 INTEGER NOT NULL DEFAULT 0,
    timings_sec JSONB,
    sections JSONB NOT NULL,
    markdown TEXT NOT NULL,
    generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patient_pre_consult_prep_generated_at
    ON patient_pre_consult_prep (generated_at DESC);

-- Enable Row Level Security
ALTER TABLE patient_pre_consult_prep ENABLE ROW LEVEL SECURITY;

-- Allow all operations for single-user practice deployment
CREATE POLICY "Allow all operations on patient_pre_consult_prep" ON patient_pre_consult_prep
    FOR ALL USING (true);
