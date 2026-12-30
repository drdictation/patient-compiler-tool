import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { getHealthlinkReportPath } from '@/lib/healthlink';

export const dynamic = 'force-dynamic';

export async function GET() {
    const reportPath = getHealthlinkReportPath();
    try {
        const html = await fs.readFile(reportPath, 'utf-8');
        return new NextResponse(html, {
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
            },
        });
    } catch {
        return new NextResponse(
            'HealthLink report not found. Run HealthLink Lookup to generate healthlink_results.html.',
            {
                status: 404,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            }
        );
    }
}
