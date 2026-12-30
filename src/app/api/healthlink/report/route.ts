import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import {
    getHealthlinkReportPath,
    loadHealthlinkDirectory,
    renderHealthlinkReportHtml,
} from '@/lib/healthlink';

export const dynamic = 'force-dynamic';

export async function GET() {
    try {
        const payload = await loadHealthlinkDirectory();
        if (Object.keys(payload.entriesByKey).length > 0) {
            return new NextResponse(renderHealthlinkReportHtml(payload), {
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    'Cache-Control': 'no-store',
                },
            });
        }
    } catch (err) {
        console.warn('[api/healthlink/report] Failed rendering directory report:', err);
    }

    try {
        const html = await fs.readFile(getHealthlinkReportPath(), 'utf-8');
        return new NextResponse(html, {
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
            },
        });
    } catch {
        return new NextResponse(
            'HealthLink report not found. Run HealthLink Lookup to sync EDIs to Supabase or generate healthlink_results.html.',
            {
                status: 404,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }
        );
    }
}
