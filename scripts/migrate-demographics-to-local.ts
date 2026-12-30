import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { parseQuickReportText } from '../src/lib/genie/quickreport-parser';
import {
    closeLocalDemographicsDb,
    getLocalDemographicsDbPath,
    upsertLocalAppointmentDemographics,
    upsertLocalPatientDemographics,
    type LocalAppointmentDemographics,
    type LocalPatientDemographicPatch,
} from '../src/lib/local-demographics';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
    console.error('[migrate-demographics] Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env');
    process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
});

const wipeCloud = process.argv.includes('--wipe-cloud');

async function harvestCanonicalPatients(): Promise<number> {
    const PAGE_SIZE = 1000;
    let saved = 0;

    for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
            .from('canonical_patient')
            .select('id, date_of_birth, medicare_number, address, ihi_number, private_health_number, mobile, email, dva_number')
            .order('id', { ascending: true })
            .range(from, from + PAGE_SIZE - 1);

        if (error) {
            throw new Error(`canonical_patient fetch failed: ${error.message}`);
        }
        if (!data || data.length === 0) break;

        for (const row of data) {
            const patch: LocalPatientDemographicPatch = {
                date_of_birth: row.date_of_birth,
                medicare_number: row.medicare_number,
                address: row.address,
                ihi_number: row.ihi_number,
                private_health_number: row.private_health_number,
                mobile: row.mobile,
                email: row.email,
                dva_number: row.dva_number,
            };
            const hasAny = Object.values(patch).some((v) => v && String(v).trim().length > 0);
            if (!hasAny) continue;
            if (upsertLocalPatientDemographics(row.id, patch, { overwrite: false })) {
                saved++;
            }
        }

        if (data.length < PAGE_SIZE) break;
    }

    return saved;
}

async function harvestGenieAppointments(): Promise<number> {
    const { data, error } = await supabase
        .from('genie_appointments')
        .select('dedupe_key, canonical_patient_id, appointment_date, start_time, raw_name, first_name, surname, dob, sex, medicare_number, mobile, email, usual_gp, is_non_patient_block');

    if (error) {
        console.warn('[migrate-demographics] genie_appointments harvest skipped:', error.message);
        return 0;
    }
    if (!data || data.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const apptRows: Array<Omit<LocalAppointmentDemographics, 'updated_at'> & { updated_at: string }> = [];

    for (const r of data) {
        if (r.is_non_patient_block) continue;
        // Strip legacy 5th |dob segment from dedupe_key if present
        const parts = String(r.dedupe_key || '').split('|');
        const cleanKey =
            parts.length >= 4 && parts[2] !== 'block'
                ? parts.slice(0, 4).join('|')
                : String(r.dedupe_key);

        apptRows.push({
            dedupe_key: cleanKey,
            canonical_patient_id: r.canonical_patient_id,
            appointment_date: r.appointment_date,
            raw_name: r.raw_name,
            first_name: r.first_name,
            surname: r.surname,
            dob: r.dob,
            sex: r.sex,
            medicare_number: r.medicare_number,
            mobile: r.mobile,
            email: r.email,
            usual_gp: r.usual_gp,
            updated_at: nowIso,
        });

        if (r.canonical_patient_id) {
            upsertLocalPatientDemographics(
                r.canonical_patient_id,
                {
                    date_of_birth: r.dob,
                    sex: r.sex,
                    medicare_number: r.medicare_number,
                    mobile: r.mobile,
                    email: r.email,
                    usual_gp: r.usual_gp,
                },
                { overwrite: false }
            );
        }
    }

    return upsertLocalAppointmentDemographics(apptRows);
}

async function harvestProcessedExports(): Promise<number> {
    const processedDir = path.join(os.homedir(), 'GenieExports', 'processed');
    let files: string[];
    try {
        files = fs
            .readdirSync(processedDir)
            .filter((f) => /\.(txt|csv)$/i.test(f))
            .sort();
    } catch {
        return 0;
    }

    const nowIso = new Date().toISOString();
    let total = 0;

    for (const fileName of files) {
        const raw = fs.readFileSync(path.join(processedDir, fileName), 'utf8');
        const parsed = parseQuickReportText(raw);
        const rows = parsed.rows
            .filter((r) => !r.isNonPatientBlock)
            .map((r) => ({
                dedupe_key: r.dedupeKey,
                canonical_patient_id: null,
                appointment_date: r.appointmentDate,
                raw_name: r.rawName,
                first_name: r.firstName,
                surname: r.surname,
                dob: r.dob,
                sex: r.sex,
                medicare_number: r.medicareNumber,
                mobile: r.mobile,
                email: r.email,
                usual_gp: r.usualGp,
                updated_at: nowIso,
            }));
        total += upsertLocalAppointmentDemographics(rows);
    }

    return total;
}

async function wipeCloudDemographics(): Promise<void> {
    console.log('[migrate-demographics] Wiping demographic columns in Supabase...');

    const { error: apptErr } = await supabase
        .from('genie_appointments')
        .update({
            dob: null,
            sex: null,
            medicare_number: null,
            mobile: null,
            email: null,
            usual_gp: null,
        })
        .neq('id', '00000000-0000-0000-0000-000000000000');

    if (apptErr) {
        console.warn('[migrate-demographics] genie_appointments wipe error:', apptErr.message);
    } else {
        console.log('[migrate-demographics] Cleared demographic columns on genie_appointments.');
    }

    const { error: ptErr } = await supabase
        .from('canonical_patient')
        .update({
            date_of_birth: null,
            medicare_number: null,
            address: null,
            ihi_number: null,
            private_health_number: null,
            mobile: null,
            email: null,
            dva_number: null,
        })
        .neq('id', '00000000-0000-0000-0000-000000000000');

    if (ptErr) {
        console.warn('[migrate-demographics] canonical_patient wipe error:', ptErr.message);
    } else {
        console.log('[migrate-demographics] Cleared demographic columns on canonical_patient.');
    }
}

async function main() {
    const dbPath = getLocalDemographicsDbPath();
    console.log(`[migrate-demographics] Target local SQLite DB: ${dbPath}`);

    const ptSaved = await harvestCanonicalPatients();
    const apptSaved = await harvestGenieAppointments();
    const fileSaved = await harvestProcessedExports();

    console.log(
        `[migrate-demographics] Saved locally: ${ptSaved} patient row(s), ${apptSaved} Supabase appt row(s), ${fileSaved} processed Genie file row(s).`
    );

    if (wipeCloud) {
        await wipeCloudDemographics();
    } else {
        console.log(
            '[migrate-demographics] Cloud rows NOT wiped yet. To clear existing Supabase demographic columns, run supabase_migration_strip_cloud_demographics.sql in Supabase SQL Editor (or re-run with --wipe-cloud).'
        );
    }

    closeLocalDemographicsDb();
}

main().catch((err) => {
    console.error('[migrate-demographics] Fatal:', err);
    closeLocalDemographicsDb();
    process.exit(1);
});
