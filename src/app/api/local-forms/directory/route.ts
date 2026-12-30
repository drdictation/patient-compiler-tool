import { NextResponse } from 'next/server';
import { getPatientDetails, getPatientTimeline } from '@/lib/data';
import { buildPriorNotesFromTimeline } from '@/lib/clinical-snapshot';
import { isLocalFormsEnabled } from '@/lib/local-forms-runner';
import {
    countDirectoryDoctors,
    countDirectoryPatients,
    getDirectoryPatientByCanonicalId,
    getLocalPatientDemographics,
    listDirectoryDoctors,
    searchDirectoryPatients,
    upsertDirectoryPatients,
} from '@/lib/local-demographics';
import { supabase } from '@/lib/supabase';

export const dynamic = 'force-dynamic';

function extractSummaryText(
    timeline: Awaited<ReturnType<typeof getPatientTimeline>>,
    priorNotes: ReturnType<typeof buildPriorNotesFromTimeline>
) {
    const latestNoteText = priorNotes[0]?.content?.trim() || '';
    const lines = latestNoteText.split(/\r?\n/);

    const extractSection = (headingRegex: RegExp): string => {
        const idx = lines.findIndex((l) => headingRegex.test(l.trim().replace(/^\*+|\*+$/g, '').replace(/^#+\s*/, '')));
        if (idx === -1) return '';
        const out: string[] = [];
        for (let i = idx + 1; i < lines.length; i++) {
            const raw = lines[i].trim();
            if (/^(#{1,4}\s+|\*\*[^*]+\*\*:?$)/.test(raw) && out.length > 0) break;
            if (/^(yours sincerely|kind regards|no action required|action required)/i.test(raw) && out.length > 0) break;
            if (raw) out.push(raw);
            if (out.length >= 10) break;
        }
        return out.join('\n');
    };

    const issues = extractSection(/^(issues|diagnoses|problems|active problems|medical history)\b/i);
    const medications = extractSection(/^(medications|current medications|meds)\b/i);
    const plan = extractSection(/^(impression and plan|impression|plan|assessment)\b/i);

    const lastDate = timeline[0]?.encounter_date || '';
    const compact = [
        issues ? `History/Issues:\n${issues}` : '',
        medications ? `Medications:\n${medications}` : '',
        plan ? `Recent Plan (${lastDate}):\n${plan}` : '',
    ]
        .filter(Boolean)
        .join('\n\n');

    return {
        lastEncounterDate: lastDate,
        clinicalSummary: compact || latestNoteText.slice(0, 1200),
        issues,
        medications,
        plan,
    };
}

export async function GET(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const q = searchParams.get('q') || '';
    const isDoctors = searchParams.get('doctors') === '1';
    const patientId = searchParams.get('patientId');
    const limit = Number(searchParams.get('limit') || '50');

    if (isDoctors) {
        return NextResponse.json({
            ok: true,
            doctors: listDirectoryDoctors(q, Number.isFinite(limit) ? limit : 50),
            totalDoctors: countDirectoryDoctors(),
        });
    }

    if (patientId) {
        const [patient, timeline] = await Promise.all([
            getPatientDetails(patientId),
            getPatientTimeline(patientId),
        ]);
        if (!patient) {
            return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
        }
        const local = getLocalPatientDemographics(patientId);
        const dirPatient = getDirectoryPatientByCanonicalId(patientId);
        const priorNotes = buildPriorNotesFromTimeline(timeline);
        const summary = extractSummaryText(timeline, priorNotes);

        const merged = {
            id: dirPatient?.id || null,
            canonical_patient_id: patient.id,
            name: dirPatient?.name || patient.display_name,
            firstname: dirPatient?.firstname || '',
            surname: dirPatient?.surname || '',
            dob: local?.date_of_birth || dirPatient?.dob || patient.date_of_birth || '',
            sex: local?.sex || dirPatient?.sex || '',
            urn: local?.urn || dirPatient?.urn || '',
            address: local?.address || dirPatient?.full_address || dirPatient?.address || patient.address || '',
            full_address: local?.address || dirPatient?.full_address || dirPatient?.address || patient.address || '',
            suburb: dirPatient?.suburb || '',
            mobile_phone: local?.mobile || dirPatient?.mobile_phone || patient.mobile || '',
            home_phone: local?.home_phone || dirPatient?.home_phone || '',
            phone: local?.mobile || dirPatient?.mobile_phone || local?.home_phone || dirPatient?.home_phone || dirPatient?.phone || patient.mobile || '',
            email: local?.email || dirPatient?.email || patient.email || '',
            medicare_number: local?.medicare_number || dirPatient?.medicare_number || patient.medicare_number || '',
            medicare_ref_number: local?.medicare_ref_number || dirPatient?.medicare_ref_number || '',
            medicare: local?.medicare_number || dirPatient?.medicare || dirPatient?.medicare_number || patient.medicare_number || '',
            private_health: local?.private_health_number || dirPatient?.private_health || patient.private_health_number || '',
            usual_gp: local?.usual_gp || dirPatient?.usual_gp || patient.referring_doctor || '',
            referring_doctor: patient.referring_doctor || dirPatient?.referring_doctor || dirPatient?.usual_gp || '',
            ref_clinic: dirPatient?.ref_clinic || '',
            source: local?.source || dirPatient?.source || 'supabase',
        };

        return NextResponse.json({
            ok: true,
            patient: merged,
            summary,
        });
    }

    const dirMatches = searchDirectoryPatients(q, Number.isFinite(limit) ? limit : 50);

    // Also include Supabase canonical patients matching query (in case they are not yet in directory_patients)
    const seenCanonicalIds = new Set(
        dirMatches.map((p) => p.canonical_patient_id).filter((id): id is string => Boolean(id))
    );
    const seenNames = new Set(dirMatches.map((p) => p.name.toLowerCase().trim()));

    const results = dirMatches.map((p) => ({
        ...p,
        sourceLabel: p.canonical_patient_id ? 'Linked' : p.source === 'genie_xml' ? 'Genie XML' : p.source === 'xml_seed' ? 'XML Dir' : 'Local',
    }));

    if (q.trim().length >= 2) {
        const { data: sbMatches } = await supabase
            .from('canonical_patient')
            .select('id, display_name, referring_doctor')
            .ilike('display_name', `%${q.trim()}%`)
            .limit(20);

        if (sbMatches) {
            for (const row of sbMatches) {
                if (seenCanonicalIds.has(row.id) || seenNames.has((row.display_name || '').toLowerCase().trim())) {
                    continue;
                }
                const local = getLocalPatientDemographics(row.id);
                results.push({
                    id: `sb:${row.id}`,
                    canonical_patient_id: row.id,
                    name: row.display_name,
                    firstname: null,
                    surname: null,
                    dob: local?.date_of_birth || null,
                    sex: local?.sex || null,
                    urn: local?.urn || null,
                    address: local?.address || null,
                    full_address: local?.address || null,
                    suburb: null,
                    mobile_phone: local?.mobile || null,
                    home_phone: local?.home_phone || null,
                    phone: local?.mobile || local?.home_phone || null,
                    email: local?.email || null,
                    medicare_number: local?.medicare_number || null,
                    medicare_ref_number: local?.medicare_ref_number || null,
                    medicare: local?.medicare_number || null,
                    private_health: local?.private_health_number || null,
                    usual_gp: local?.usual_gp || row.referring_doctor || null,
                    referring_doctor: row.referring_doctor || null,
                    ref_clinic: null,
                    ref_address: null,
                    ref_phone: null,
                    ref_email: null,
                    source: 'supabase',
                    updated_at: local?.updated_at || new Date().toISOString(),
                    sourceLabel: 'Patient Compiler',
                });
            }
        }
    }

    return NextResponse.json({
        ok: true,
        patients: results,
        totalDirectoryPatients: countDirectoryPatients(),
        totalDirectoryDoctors: countDirectoryDoctors(),
    });
}

export async function POST(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as { patient?: Record<string, unknown>; source?: string } | null;
    const p = body?.patient;
    if (!p || typeof p.name !== 'string' || !p.name.trim()) {
        return NextResponse.json({ error: 'Patient name is required.' }, { status: 400 });
    }

    const s = (k: string) => (typeof p[k] === 'string' && (p[k] as string).trim() ? (p[k] as string).trim() : null);
    const idVal = s('id');

    const res = upsertDirectoryPatients(
        [
            {
                id: idVal && !idVal.startsWith('sb:') ? idVal : undefined,
                canonical_patient_id: s('canonical_patient_id'),
                name: p.name.trim(),
                firstname: s('firstname'),
                surname: s('surname'),
                dob: s('dob'),
                sex: s('sex'),
                urn: s('urn'),
                address: s('full_address') || s('address'),
                full_address: s('full_address') || s('address'),
                suburb: s('suburb'),
                mobile_phone: s('mobile_phone') || s('phone'),
                home_phone: s('home_phone'),
                phone: s('phone') || s('mobile_phone') || s('home_phone'),
                email: s('email'),
                medicare_number: s('medicare_number') || s('medicare'),
                medicare_ref_number: s('medicare_ref_number'),
                medicare: s('medicare') || s('medicare_number'),
                private_health: s('private_health'),
                usual_gp: s('usual_gp') || s('referring_doctor'),
                referring_doctor: s('referring_doctor'),
                ref_clinic: s('ref_clinic'),
            },
        ],
        { overwriteNonEmpty: true, source: body?.source || 'manual' }
    );

    return NextResponse.json({ ok: true, ...res });
}
