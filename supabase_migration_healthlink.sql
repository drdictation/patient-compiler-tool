-- Migration: HealthLink EDI Directory
-- Stores looked-up HealthLink EDI addresses and multiple-match candidates
-- so both localhost and Vercel Patient Compiler deployments can read/save EDIs.

CREATE TABLE IF NOT EXISTS healthlink_directory (
    doctor_key TEXT PRIMARY KEY,
    doctor_name TEXT NOT NULL DEFAULT '',
    provider_number TEXT NOT NULL DEFAULT '',
    practice_name TEXT NOT NULL DEFAULT '',
    suburb TEXT NOT NULL DEFAULT '',
    postcode TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'missing',
    edi TEXT NOT NULL DEFAULT '',
    matched_info TEXT NOT NULL DEFAULT '',
    match_type TEXT NOT NULL DEFAULT '',
    hit_count INTEGER NOT NULL DEFAULT 0,
    candidates JSONB NOT NULL DEFAULT '[]'::jsonb,
    source_file TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_healthlink_directory_status
    ON healthlink_directory (status);

-- Enable Row Level Security
ALTER TABLE healthlink_directory ENABLE ROW LEVEL SECURITY;

-- Allow all operations for single-user practice deployment
CREATE POLICY "Allow all operations on healthlink_directory" ON healthlink_directory
    FOR ALL USING (true);
