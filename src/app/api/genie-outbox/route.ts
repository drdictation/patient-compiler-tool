import { NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { isAuthenticated } from '@/lib/auth';
import {
    getDirectoryPatientByCanonicalId,
    getLocalPatientDemographics,
} from '@/lib/local-demographics';
import { loadHealthlinkDirectory } from '@/lib/healthlink';
import { normalizeDoctorKey } from '@/lib/healthlink-shared';
import { markdownToGenieHtmlAndPlain } from '@/lib/genie/letter-format';
import {
    deleteGenieQueueItem,
    enqueueGenieLetter,
    listGenieQueue,
} from '@/lib/genie/outgoing-queue';
import { writeGenieTranscribedDocx } from '@/lib/genie/transcribed-docx';

export const dynamic = 'force-dynamic';

function localOnlyResponse() {
    return NextResponse.json({ error: 'Local Mac mode only' }, { status: 403 });
}

export async function GET() {
    if (process.env.VERCEL) return localOnlyResponse();
    if (!(await isAuthenticated())) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    try {
        const result = await listGenieQueue();
        return NextResponse.json(result, {
            headers: { 'Cache-Control': 'no-store' },
        });
    } catch (err) {
        console.error('[api/genie-outbox] GET failed:', err);
        return NextResponse.json({ error: 'Failed to read Genie outbox' }, { status: 500 });
    }
}

interface EnqueueBody {
    patientId?: string;
    patientName?: string;
    encounterId?: string;
    encounterDate?: string | null;
    artifactType?: string;
    markdown?: string;
}

export async function POST(request: Request) {
    if (process.env.VERCEL) return localOnlyResponse();
    if (!(await isAuthenticated())) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: EnqueueBody;
    try {
        body = (await request.json()) as EnqueueBody;
    } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const patientName = (body.patientName || '').trim();
    const markdown = (body.markdown || '').trim();
    const patientId = (body.patientId || '').trim();
    const encounterId = (body.encounterId || '').trim();
    const encounterDate = body.encounterDate ? String(body.encounterDate).trim() : null;
    const artifactType = (body.artifactType || 'REFERRER_LETTER').trim();

    if (!patientName || !markdown) {
        return NextResponse.json(
            { error: 'patientName and markdown are required' },
            { status: 400 }
        );
    }

    try {
        // Enrich demographics locally only (cloud DB is stripped of sensitive demographics)
        const localDemo = patientId ? getLocalPatientDemographics(patientId) : null;
        const dirPatient = patientId ? getDirectoryPatientByCanonicalId(patientId) : null;

        let cloudReferringDoctor: string | null = null;
        if (patientId) {
            const { data } = await supabase
                .from('canonical_patient')
                .select('referring_doctor')
                .eq('id', patientId)
                .maybeSingle();
            if (data && typeof data.referring_doctor === 'string' && data.referring_doctor.trim()) {
                cloudReferringDoctor = data.referring_doctor.trim();
            }
        }

        const referringDoctor =
            cloudReferringDoctor ||
            dirPatient?.referring_doctor?.trim() ||
            localDemo?.usual_gp?.trim() ||
            dirPatient?.usual_gp?.trim() ||
            null;

        const dob = localDemo?.date_of_birth || dirPatient?.dob || null;
        const urn = localDemo?.urn || dirPatient?.urn || null;
        const medicareNumber = localDemo?.medicare_number || dirPatient?.medicare_number || null;

        let gpEdi: string | null = null;
        let gpMatchedInfo: string | null = null;
        if (referringDoctor) {
            try {
                const directory = await loadHealthlinkDirectory();
                const key = normalizeDoctorKey(referringDoctor);
                const entry = key ? directory.entriesByKey[key] : undefined;
                if (entry?.edi && entry.status !== 'multiple') {
                    gpEdi = entry.edi.trim();
                    gpMatchedInfo = entry.matchedInfo || entry.practiceName || null;
                }
            } catch (hlErr) {
                console.warn('[api/genie-outbox] HealthLink lookup failed:', hlErr);
            }
        }

        const { html, plain } = markdownToGenieHtmlAndPlain(markdown);

        const typeLabel =
            artifactType === 'REFERRAL_LETTER'
                ? 'Referral Letter'
                : 'Referrer Letter';
        const title = encounterDate
            ? `${typeLabel} (${encounterDate})`
            : typeLabel;

        const docx = await writeGenieTranscribedDocx({
            patientName,
            firstName: dirPatient?.firstname?.trim() || null,
            surname: dirPatient?.surname?.trim() || null,
            dob,
            letterDate: encounterDate,
            markdown,
        });

        const item = await enqueueGenieLetter({
            patientId,
            patientName,
            surname: dirPatient?.surname?.trim() || undefined,
            dob,
            urn,
            medicareNumber,
            referringDoctor,
            gpEdi,
            gpMatchedInfo,
            encounterId,
            encounterDate,
            artifactType,
            title,
            html,
            plain,
        });

        return NextResponse.json({
            ok: true,
            item,
            docx: {
                filename: docx.filename,
                outputPath: docx.outputPath,
                hasDob: docx.hasDob,
            },
        });
    } catch (err) {
        console.error('[api/genie-outbox] POST failed:', err);
        return NextResponse.json({ error: 'Failed to queue letter for Genie' }, { status: 500 });
    }
}

export async function DELETE(request: Request) {
    if (process.env.VERCEL) return localOnlyResponse();
    if (!(await isAuthenticated())) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
        return NextResponse.json({ error: 'Missing id' }, { status: 400 });
    }

    try {
        const deleted = await deleteGenieQueueItem(id);
        return NextResponse.json({ ok: true, deleted });
    } catch (err) {
        console.error('[api/genie-outbox] DELETE failed:', err);
        return NextResponse.json({ error: 'Failed to delete queued letter' }, { status: 400 });
    }
}
