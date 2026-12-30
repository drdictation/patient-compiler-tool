import { NextRequest, NextResponse } from 'next/server';
import { saveHealthlinkSelection } from '@/lib/healthlink';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
    try {
        const body = (await request.json()) as {
            key?: unknown;
            edi?: unknown;
            matchedInfo?: unknown;
            doctorName?: unknown;
        };
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        const edi = typeof body.edi === 'string' ? body.edi.trim() : '';
        const matchedInfo = typeof body.matchedInfo === 'string' ? body.matchedInfo.trim() : '';
        const doctorName = typeof body.doctorName === 'string' ? body.doctorName.trim() : '';

        if (!key || !edi) {
            return NextResponse.json(
                { error: 'Both key and edi are required' },
                { status: 400 }
            );
        }

        await saveHealthlinkSelection(key, edi, matchedInfo, doctorName);
        return NextResponse.json({ ok: true, key, edi });
    } catch (err) {
        console.error('[api/healthlink/select] Failed to save selection:', err);
        return NextResponse.json(
            { error: 'Failed to save HealthLink selection' },
            { status: 500 }
        );
    }
}
