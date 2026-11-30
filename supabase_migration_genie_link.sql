-- Add optional persisted link to a patient's historical Genie XML record
ALTER TABLE canonical_patient
ADD COLUMN IF NOT EXISTS genie_file_id TEXT;
