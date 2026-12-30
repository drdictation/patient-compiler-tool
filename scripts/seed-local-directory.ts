import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import {
    countDirectoryDoctors,
    countDirectoryPatients,
    getLocalAppointmentDemographicsMap,
    upsertDirectoryDoctors,
    upsertDirectoryPatients,
    upsertLocalPatientDemographics,
    type DirectoryPatientInput,
} from '../src/lib/local-demographics';

const DEFAULT_CACHE_PATH = '/Users/cbasnayake/Documents/Microsaas/XML Reader/letter_app/data_cache.json';

function normalizeName(value: string | null | undefined): string {
    return (value || '')
        .toLowerCase()
        .replace(/^(mr|mrs|ms|miss|dr|prof|a\/prof|doctor)\.?\s+/i, '')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function normalizeIsoDate(value: string | null | undefined): string | null {
    const text = (value || '').trim();
    if (!text || text.startsWith('0000')) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
    const dmy = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    return text;
}

async function main() {
    const cachePath = process.argv[2] || DEFAULT_CACHE_PATH;
    if (!fs.existsSync(cachePath)) {
        console.error(`Cache file not found: ${cachePath}`);
        process.exit(1);
    }

    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as {
        patients?: Array<Record<string, unknown>>;
        doctors?: Array<Record<string, unknown>>;
    };

    const xmlPatients = Array.isArray(raw.patients) ? raw.patients : [];
    const xmlDoctors = Array.isArray(raw.doctors) ? raw.doctors : [];
    console.log(`Loaded ${xmlPatients.length} patients and ${xmlDoctors.length} doctors from ${cachePath}`);

    // Build name -> canonical_patient_id lookup from Supabase (names only, no PHI pulled to cloud)
    const canonicalByNameDob = new Map<string, string>();
    const canonicalByName = new Map<string, string>();

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (supabaseUrl && supabaseKey) {
        try {
            const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
            let totalFetched = 0;
            const PAGE_SIZE = 1000;
            for (let from = 0; ; from += PAGE_SIZE) {
                const { data: rows, error } = await supabase
                    .from('canonical_patient')
                    .select('id, display_name')
                    .range(from, from + PAGE_SIZE - 1);
                if (error) {
                    console.warn('Warning: could not query canonical_patient:', error.message);
                    break;
                }
                if (!rows || rows.length === 0) break;
                for (const r of rows) {
                    const key = normalizeName(r.display_name);
                    if (key && !canonicalByName.has(key)) {
                        canonicalByName.set(key, r.id);
                    }
                }
                totalFetched += rows.length;
                if (rows.length < PAGE_SIZE) break;
            }
            console.log(`Fetched ${totalFetched} canonical patients from Supabase for ID linking.`);
        } catch (err) {
            console.warn('Warning: Supabase lookup skipped:', err);
        }
    } else {
        console.log('Supabase env not set; skipping canonical_patient linking.');
    }

    // Also use local appointment demographics for exact name + DOB -> canonical_patient_id linking
    const apptMap = getLocalAppointmentDemographicsMap();
    for (const appt of apptMap.values()) {
        if (!appt.canonical_patient_id) continue;
        const candidates = [
            appt.raw_name,
            [appt.first_name, appt.surname].filter(Boolean).join(' '),
            [appt.surname, appt.first_name].filter(Boolean).join(' '),
        ];
        const dob = normalizeIsoDate(appt.dob);
        for (const c of candidates) {
            const key = normalizeName(c);
            if (!key) continue;
            if (dob) canonicalByNameDob.set(`${key}|${dob}`, appt.canonical_patient_id);
            if (!canonicalByName.has(key)) canonicalByName.set(key, appt.canonical_patient_id);
        }
    }

    const mappedPatients: DirectoryPatientInput[] = xmlPatients
        .map((p) => {
            const str = (k: string) => (typeof p[k] === 'string' && (p[k] as string).trim() ? (p[k] as string).trim() : null);
            const name = str('name');
            if (!name) return null;
            const dob = normalizeIsoDate(str('dob'));
            const first = str('firstname');
            const surname = str('surname');
            const normFull = normalizeName(name);
            const normAlt = normalizeName([first, surname].filter(Boolean).join(' '));
            const canonicalId =
                (dob && canonicalByNameDob.get(`${normFull}|${dob}`)) ||
                (dob && normAlt && canonicalByNameDob.get(`${normAlt}|${dob}`)) ||
                canonicalByName.get(normFull) ||
                (normAlt ? canonicalByName.get(normAlt) : undefined) ||
                null;

            return {
                canonical_patient_id: canonicalId,
                name,
                firstname: first,
                surname,
                dob,
                sex: str('sex'),
                urn: str('urn'),
                address: str('address') || str('full_address'),
                full_address: str('full_address') || str('address'),
                suburb: str('suburb'),
                mobile_phone: str('mobile_phone'),
                home_phone: str('home_phone'),
                phone: str('phone') || str('mobile_phone') || str('home_phone'),
                email: str('email'),
                medicare_number: str('medicare_number'),
                medicare_ref_number: str('medicare_ref_number'),
                medicare: str('medicare'),
                private_health: str('private_health'),
                usual_gp: str('usual_gp'),
                referring_doctor: str('referring_doctor'),
                ref_clinic: str('ref_clinic'),
                ref_address: str('ref_address'),
                ref_phone: str('ref_phone'),
                ref_email: str('ref_email'),
                source: 'xml_seed',
            };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

    // Seed directory patients with overwriteNonEmpty: false so newer local/Genie data is never clobbered
    const patientStats = upsertDirectoryPatients(mappedPatients, {
        overwriteNonEmpty: false,
        source: 'xml_seed',
    });

    // Also enrich linked local_patient_demographics (empty fields only)
    let enrichedLocal = 0;
    for (const p of mappedPatients) {
        if (!p.canonical_patient_id) continue;
        const changed = upsertLocalPatientDemographics(
            p.canonical_patient_id,
            {
                date_of_birth: p.dob,
                medicare_number: p.medicare_number || p.medicare,
                medicare_ref_number: p.medicare_ref_number,
                address: p.full_address || p.address,
                private_health_number: p.private_health,
                mobile: p.mobile_phone || p.phone,
                home_phone: p.home_phone,
                email: p.email,
                sex: p.sex,
                usual_gp: p.usual_gp || p.referring_doctor,
                urn: p.urn,
            },
            { overwrite: false }
        );
        if (changed) enrichedLocal++;
    }

    const mappedDoctors = xmlDoctors
        .map((d) => {
            const name = typeof d.name === 'string' ? d.name.trim() : '';
            if (!name) return null;
            return {
                name,
                email: typeof d.email === 'string' && d.email.trim() ? d.email.trim() : null,
                clinic: typeof d.clinic === 'string' && d.clinic.trim() ? d.clinic.trim() : null,
            };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

    const doctorCount = upsertDirectoryDoctors(mappedDoctors);

    console.log('Seed complete:', {
        directoryPatientsInserted: patientStats.inserted,
        directoryPatientsUpdated: patientStats.updated,
        totalDirectoryPatients: countDirectoryPatients(),
        localPatientsEnriched: enrichedLocal,
        doctorsUpserted: doctorCount,
        totalDirectoryDoctors: countDirectoryDoctors(),
    });
}

main().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
});
