-- Migration: Genie QuickReport Appointments & Schedule Sync
-- Stores imported appointments and non-patient calendar blocks from Genie QuickReport exports.
-- Enables cross-device sync (Local Mac, Vercel, mobile) and auto-prepopulation of Today's List.

CREATE TABLE IF NOT EXISTS genie_appointments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dedupe_key TEXT UNIQUE NOT NULL,
    appointment_date DATE NOT NULL,
    start_time TEXT NOT NULL,
    raw_name TEXT NOT NULL,
    first_name TEXT,
    surname TEXT,
    dob DATE,
    sex TEXT,
    medicare_number TEXT,
    mobile TEXT,
    email TEXT,
    referring_doctor TEXT,
    usual_gp TEXT,
    reason TEXT,
    is_non_patient_block BOOLEAN NOT NULL DEFAULT FALSE,
    canonical_patient_id UUID REFERENCES canonical_patient(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active',
    source_file TEXT,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_genie_appointments_date_time
    ON genie_appointments (appointment_date, start_time);

CREATE INDEX IF NOT EXISTS idx_genie_appointments_patient_id
    ON genie_appointments (canonical_patient_id);

CREATE INDEX IF NOT EXISTS idx_genie_appointments_status
    ON genie_appointments (status);

-- Enable Row Level Security
ALTER TABLE genie_appointments ENABLE ROW LEVEL SECURITY;

-- Allow all operations for single-user practice deployment
CREATE POLICY "Allow all operations on genie_appointments" ON genie_appointments
    FOR ALL USING (true);
