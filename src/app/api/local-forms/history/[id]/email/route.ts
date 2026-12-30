import fs from 'node:fs';
import { NextResponse } from 'next/server';
import {
    isLocalFormsEnabled,
    resolveGeneratedFormPath,
    runReferralFormsCli,
} from '@/lib/local-forms-runner';
import { getGeneratedFormById } from '@/lib/local-demographics';

export const dynamic = 'force-dynamic';

export async function POST(
    request: Request,
    context: { params: Promise<{ id: string }> }
) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const { id } = await context.params;
    const record = getGeneratedFormById(id);
    if (!record) {
        return NextResponse.json({ error: 'Generated form not found.' }, { status: 404 });
    }

    const filePath = resolveGeneratedFormPath(record.relative_path);
    if (!filePath || !fs.existsSync(filePath)) {
        return NextResponse.json({ error: 'Generated file is missing on disk.' }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) as {
        subject?: string;
        recipient?: string;
    };

    try {
        const res = await runReferralFormsCli({
            action: 'open-outlook',
            filePath,
            formType: record.form_type,
            patientName: record.patient_name,
            subject: body?.subject,
            recipient: body?.recipient,
        });
        if (!res.ok) {
            return NextResponse.json({ error: res.error || 'Failed to open Outlook draft.' }, { status: 500 });
        }
        return NextResponse.json({ ok: true });
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Failed to open Outlook draft.' },
            { status: 500 }
        );
    }
}
