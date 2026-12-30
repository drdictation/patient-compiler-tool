import { NextResponse } from 'next/server';
import { loadHealthlinkDirectory } from '@/lib/healthlink';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const payload = await loadHealthlinkDirectory();
        return NextResponse.json(payload, {
            headers: { 'Cache-Control': 'no-store' },
        });
    } catch (err) {
        console.error('[api/healthlink] Failed to load directory:', err);
        return NextResponse.json(
            { error: 'Failed to load HealthLink directory' },
            { status: 500 }
        );
    }
}
