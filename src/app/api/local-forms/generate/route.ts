import { NextResponse } from 'next/server';
import {
    getGeneratedFormsDir,
    isLocalFormsEnabled,
    REFERRAL_FORM_TYPES,
    runReferralFormsCli,
    type ReferralFormType,
} from '@/lib/local-forms-runner';
import { insertGeneratedForm, upsertDirectoryPatients } from '@/lib/local-demographics';

export const dynamic = 'force-dynamic';

function buildFormTitle(formType: ReferralFormType, payload: Record<string, unknown>): string {
    switch (formType) {
        case 'endoscopy': {
            const proc = String(payload.procedure || 'colonoscopy');
            const loc = String(payload.location || 'mains').toUpperCase();
            const cat = payload.category ? `, Cat ${payload.category}` : '';
            return `Endoscopy: ${proc} (${loc}${cat})`;
        }
        case 'pathology': {
            const tests = String(payload.tests_required || '').split(/\r?\n/)[0]?.slice(0, 60) || 'Pathology';
            return `Pathology: ${tests}`;
        }
        case 'radiology': {
            const req = String(payload.request_for || '').split(/\r?\n/)[0]?.slice(0, 60) || 'Imaging';
            return `Radiology: ${req}`;
        }
        case 'ius':
            return 'Intestinal Ultrasound (IUS) Referral';
        case 'manometry':
            return 'Manometry / pH Study Referral';
        case 'public-iron':
            return 'Public Iron Infusion Referral (SVHM)';
        case 'private-iron':
            return 'Private Iron Infusion Referral';
    }
}

export async function POST(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const body = (await request.json().catch(() => null)) as {
        formType?: string;
        payload?: Record<string, unknown>;
        saveDemographics?: boolean;
    } | null;

    const formType = body?.formType as ReferralFormType | undefined;
    if (!formType || !REFERRAL_FORM_TYPES.includes(formType)) {
        return NextResponse.json({ error: 'Invalid formType.' }, { status: 400 });
    }

    const payload = body?.payload || {};
    const patient = (payload.patient || {}) as Record<string, unknown>;
    const patientName = typeof patient.name === 'string' ? patient.name.trim() : '';
    if (!patientName) {
        return NextResponse.json({ error: 'Patient name is required.' }, { status: 400 });
    }

    try {
        const res = await runReferralFormsCli(
            {
                action: 'generate',
                formType,
                payload,
                outputDir: getGeneratedFormsDir(),
            },
            { timeoutMs: 45_000 }
        );

        if (!res.ok) {
            return NextResponse.json({ error: res.error || 'Failed to generate form.' }, { status: 400 });
        }

        const str = (k: string) => (typeof patient[k] === 'string' && (patient[k] as string).trim() ? (patient[k] as string).trim() : null);
        const rawDirId = str('id');
        const canonicalPatientId = str('canonical_patient_id');

        if (body?.saveDemographics !== false) {
            upsertDirectoryPatients(
                [
                    {
                        id: rawDirId && !rawDirId.startsWith('sb:') ? rawDirId : undefined,
                        canonical_patient_id: canonicalPatientId,
                        name: patientName,
                        firstname: str('firstname'),
                        surname: str('surname'),
                        dob: str('dob'),
                        sex: str('sex'),
                        urn: str('urn'),
                        address: str('full_address') || str('address'),
                        full_address: str('full_address') || str('address'),
                        suburb: str('suburb'),
                        mobile_phone: str('mobile_phone') || str('phone'),
                        home_phone: str('home_phone'),
                        phone: str('phone') || str('mobile_phone') || str('home_phone'),
                        email: str('email'),
                        medicare_number: str('medicare_number') || str('medicare'),
                        medicare_ref_number: str('medicare_ref_number'),
                        medicare: str('medicare') || str('medicare_number'),
                        private_health: str('private_health'),
                        usual_gp: str('usual_gp') || str('referring_doctor'),
                        referring_doctor: str('referring_doctor'),
                    },
                ],
                { overwriteNonEmpty: true, source: 'form_edit' }
            );
        }

        const relativePath = String(res.relativePath);
        const filename = String(res.filename);
        const mimeType = String(res.mimeType || 'application/pdf');

        // Strip large base64 signature before persisting payload metadata
        const sanitizedPayload = { ...payload };
        if ('signature_image' in sanitizedPayload) delete sanitizedPayload.signature_image;

        const saved = insertGeneratedForm({
            canonical_patient_id: canonicalPatientId,
            directory_patient_id: rawDirId && !rawDirId.startsWith('sb:') ? rawDirId : null,
            patient_name: patientName,
            form_type: formType,
            title: buildFormTitle(formType, payload),
            filename,
            relative_path: relativePath,
            mime_type: mimeType,
            payload_json: JSON.stringify(sanitizedPayload),
        });

        return NextResponse.json({
            ok: true,
            form: saved,
            filename,
            relativePath,
            downloadUrl: `/api/local-forms/files/${relativePath.split('/').map(encodeURIComponent).join('/')}`,
            mimeType,
            outlookOpened: Boolean(res.outlookOpened),
            outlookError: res.outlookError || null,
        });
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Form generation failed.' },
            { status: 500 }
        );
    }
}
