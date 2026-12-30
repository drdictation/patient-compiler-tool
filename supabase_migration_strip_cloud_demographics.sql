-- Migration: Strip sensitive patient demographics from Supabase cloud DB
-- Run AFTER scripts/migrate-demographics-to-local.ts has saved existing values into
-- data/local-demographics.sqlite inside the Patient Compiler folder.
--
-- Keeps in Supabase: patient name, referring_doctor, notes/records, appointment date/time/reason.
-- Removes from Supabase: DOB, sex, Medicare #, mobile, email, address, IHI, private health, DVA, usual GP.

-- 1. Wipe demographic columns on genie_appointments
UPDATE genie_appointments
SET
    dob = NULL,
    sex = NULL,
    medicare_number = NULL,
    mobile = NULL,
    email = NULL,
    usual_gp = NULL;

-- 2. Strip legacy 5th |dob segment from genie_appointments.dedupe_key on patient rows
--    (first handle any duplicate keys safely by deleting duplicate older rows)
WITH normalized AS (
    SELECT
        id,
        dedupe_key,
        CASE
            WHEN is_non_patient_block THEN dedupe_key
            WHEN array_length(string_to_array(dedupe_key, '|'), 1) > 4 THEN
                split_part(dedupe_key, '|', 1) || '|' ||
                split_part(dedupe_key, '|', 2) || '|' ||
                split_part(dedupe_key, '|', 3) || '|' ||
                split_part(dedupe_key, '|', 4)
            ELSE dedupe_key
        END AS new_key,
        ROW_NUMBER() OVER (
            PARTITION BY CASE
                WHEN is_non_patient_block THEN dedupe_key
                WHEN array_length(string_to_array(dedupe_key, '|'), 1) > 4 THEN
                    split_part(dedupe_key, '|', 1) || '|' ||
                    split_part(dedupe_key, '|', 2) || '|' ||
                    split_part(dedupe_key, '|', 3) || '|' ||
                    split_part(dedupe_key, '|', 4)
                ELSE dedupe_key
            END
            ORDER BY updated_at DESC, imported_at DESC
        ) AS rn
    FROM genie_appointments
)
DELETE FROM genie_appointments g
USING normalized n
WHERE g.id = n.id AND n.rn > 1;

UPDATE genie_appointments
SET dedupe_key =
    split_part(dedupe_key, '|', 1) || '|' ||
    split_part(dedupe_key, '|', 2) || '|' ||
    split_part(dedupe_key, '|', 3) || '|' ||
    split_part(dedupe_key, '|', 4)
WHERE NOT is_non_patient_block
  AND array_length(string_to_array(dedupe_key, '|'), 1) > 4;

-- 3. Wipe demographic columns on canonical_patient
UPDATE canonical_patient
SET
    date_of_birth = NULL,
    medicare_number = NULL,
    address = NULL,
    ihi_number = NULL,
    private_health_number = NULL,
    mobile = NULL,
    email = NULL,
    dva_number = NULL;
