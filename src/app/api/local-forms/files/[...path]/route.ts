import fs from 'node:fs';
import { NextResponse } from 'next/server';
import { isLocalFormsEnabled, resolveGeneratedFormPath } from '@/lib/local-forms-runner';

export const dynamic = 'force-dynamic';

export async function GET(
    _request: Request,
    context: { params: Promise<{ path: string[] }> }
) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const { path: segments } = await context.params;
    const relativePath = (segments || []).map((s) => decodeURIComponent(s)).join('/');
    const resolved = resolveGeneratedFormPath(relativePath);
    if (!resolved || !fs.existsSync(resolved)) {
        return NextResponse.json({ error: 'File not found.' }, { status: 404 });
    }

    const ext = resolved.toLowerCase();
    const mimeType = ext.endsWith('.docx')
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
    const filename = resolved.split('/').pop() || 'document';
    const buffer = fs.readFileSync(resolved);

    return new NextResponse(buffer, {
        status: 200,
        headers: {
            'Content-Type': mimeType,
            'Content-Disposition': `${ext.endsWith('.docx') ? 'attachment' : 'inline'}; filename="${filename.replace(/"/g, '')}"`,
            'Cache-Control': 'no-store',
        },
    });
}
