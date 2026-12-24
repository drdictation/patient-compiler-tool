-- Optional Phase 3 Speed Boost Migration (Free Tier Supabase)
-- Paste into Supabase SQL Editor to speed up cold loads on BOTH phone (Vercel) and Mac.

-- 1. Composite indexes for latest-version artifact lookup and timeline queries
CREATE INDEX IF NOT EXISTS idx_artifact_version_artifact_ver_desc
    ON artifact_version (artifact_id, version_number DESC);

CREATE INDEX IF NOT EXISTS idx_encounter_patient_date_desc
    ON encounter (canonical_patient_id, encounter_date DESC);

CREATE INDEX IF NOT EXISTS idx_source_record_patient_date_desc
    ON source_record_cache (canonical_patient_id, consult_date DESC);

CREATE INDEX IF NOT EXISTS idx_patient_task_pending_by_patient
    ON patient_task (canonical_patient_id)
    WHERE status = 'pending';

-- 2. Single-pass directory RPC (replaces 6 correlated subqueries per row in patient_summary)
-- Patient Compiler automatically detects and uses this RPC if present.
CREATE OR REPLACE FUNCTION get_patient_directory_fast()
RETURNS TABLE (
    id uuid,
    display_name text,
    normalized_name text,
    identity_verified boolean,
    last_seen date,
    encounter_count integer,
    record_count integer,
    referring_doctor text,
    next_recall_date date,
    date_of_birth date,
    medicare_number text,
    suggested_items_count integer,
    pending_task_count integer
)
LANGUAGE sql
STABLE
AS $$
    WITH enc AS (
        SELECT
            canonical_patient_id,
            MAX(encounter_date) AS last_seen,
            COUNT(*)::integer AS encounter_count
        FROM encounter
        GROUP BY canonical_patient_id
    ),
    rec AS (
        SELECT
            canonical_patient_id,
            COUNT(*)::integer AS record_count
        FROM source_record_cache
        GROUP BY canonical_patient_id
    ),
    iss AS (
        SELECT
            canonical_patient_id,
            COUNT(*)::integer AS cnt
        FROM patient_issue
        WHERE lifecycle_state = 'suggested'
        GROUP BY canonical_patient_id
    ),
    inv AS (
        SELECT
            canonical_patient_id,
            COUNT(*)::integer AS cnt
        FROM patient_investigation
        WHERE lifecycle_state = 'suggested'
        GROUP BY canonical_patient_id
    ),
    itv AS (
        SELECT
            canonical_patient_id,
            COUNT(*)::integer AS cnt
        FROM patient_intervention
        WHERE lifecycle_state = 'suggested'
        GROUP BY canonical_patient_id
    ),
    tsk AS (
        SELECT
            canonical_patient_id,
            COUNT(*)::integer AS pending_task_count
        FROM patient_task
        WHERE status = 'pending'
          AND (snoozed_until IS NULL OR snoozed_until <= CURRENT_DATE)
        GROUP BY canonical_patient_id
    )
    SELECT
        p.id,
        p.display_name,
        p.normalized_name,
        p.identity_verified,
        enc.last_seen,
        COALESCE(enc.encounter_count, 0) AS encounter_count,
        COALESCE(rec.record_count, 0) AS record_count,
        p.referring_doctor,
        p.next_recall_date,
        p.date_of_birth,
        p.medicare_number,
        (COALESCE(iss.cnt, 0) + COALESCE(inv.cnt, 0) + COALESCE(itv.cnt, 0)) AS suggested_items_count,
        COALESCE(tsk.pending_task_count, 0) AS pending_task_count
    FROM canonical_patient p
    LEFT JOIN enc ON enc.canonical_patient_id = p.id
    LEFT JOIN rec ON rec.canonical_patient_id = p.id
    LEFT JOIN iss ON iss.canonical_patient_id = p.id
    LEFT JOIN inv ON inv.canonical_patient_id = p.id
    LEFT JOIN itv ON itv.canonical_patient_id = p.id
    LEFT JOIN tsk ON tsk.canonical_patient_id = p.id
    ORDER BY enc.last_seen DESC NULLS LAST, p.id ASC;
$$;
