import { NextResponse } from 'next/server';
import { isLocalFormsEnabled } from '@/lib/local-forms-runner';
import { listGeneratedForms } from '@/lib/local-demographics';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const patientId = searchParams.get('patientId') || undefined;
    const limit = Number(searchParams.get('limit') || '50');

    const forms = listGeneratedForms({
        canonicalPatientId: patientId,
        limit: Number.isFinite(limit) ? limit : 50,
    }).map((form) => ({
        ...form,
        downloadUrl: `/api/local-forms/files/${form.relative_path.split('/').map(encodeURIComponent).join('/')}`,
    }));

    return NextResponse.json({ ok: true, forms });
}
