import { NextResponse } from 'next/server';
import { isLocalFormsEnabled, runReferralFormsCli } from '@/lib/local-forms-runner';

export const dynamic = 'force-dynamic';

export async function GET() {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    try {
        const res = await runReferralFormsCli({ action: 'public-iron-fields' });
        if (!res.ok) {
            return NextResponse.json({ error: res.error || 'Failed to load Public Iron fields.' }, { status: 500 });
        }
        return NextResponse.json(res);
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Failed to load Public Iron fields.' },
            { status: 500 }
        );
    }
}
