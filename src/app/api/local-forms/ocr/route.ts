import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { isLocalFormsEnabled, runReferralFormsCli } from '@/lib/local-forms-runner';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const contentType = request.headers.get('content-type') || '';

    // Handle multipart file upload
    if (contentType.includes('multipart/form-data')) {
        const formData = await request.formData();
        const file = formData.get('image') as File | null;
        if (!file) {
            return NextResponse.json({ error: 'No image file provided.' }, { status: 400 });
        }
        const tempPath = path.join(os.tmpdir(), `pct-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
        try {
            const bytes = Buffer.from(await file.arrayBuffer());
            fs.writeFileSync(tempPath, bytes);
            const res = await runReferralFormsCli({ action: 'ocr-upload', imagePath: tempPath }, { timeoutMs: 30_000 });
            if (!res.ok) {
                return NextResponse.json({ error: res.error || 'OCR failed.', details: res.details }, { status: 400 });
            }
            return NextResponse.json(res);
        } catch (err) {
            return NextResponse.json(
                { error: err instanceof Error ? err.message : 'OCR upload failed.' },
                { status: 500 }
            );
        } finally {
            try {
                if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
            } catch {
                // ignore
            }
        }
    }

    // Handle JSON modes: capture, text, or base64 image
    const body = (await request.json().catch(() => ({}))) as {
        mode?: 'capture' | 'text' | 'base64';
        text?: string;
        imageBase64?: string;
    };

    try {
        if (body.mode === 'text') {
            const res = await runReferralFormsCli({ action: 'ocr-text', text: body.text || '' }, { timeoutMs: 30_000 });
            if (!res.ok) {
                return NextResponse.json({ error: res.error || 'Text extraction failed.' }, { status: 400 });
            }
            return NextResponse.json(res);
        }

        if (body.mode === 'base64' && body.imageBase64) {
            const cleaned = body.imageBase64.replace(/^data:image\/[^;]+;base64,/, '');
            const tempPath = path.join(os.tmpdir(), `pct-ocr-${Date.now()}-${Math.random().toString(36).slice(2)}.png`);
            try {
                fs.writeFileSync(tempPath, Buffer.from(cleaned, 'base64'));
                const res = await runReferralFormsCli({ action: 'ocr-upload', imagePath: tempPath }, { timeoutMs: 30_000 });
                if (!res.ok) {
                    return NextResponse.json({ error: res.error || 'OCR failed.' }, { status: 400 });
                }
                return NextResponse.json(res);
            } finally {
                try {
                    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
                } catch {
                    // ignore
                }
            }
        }

        // Default: interactive macOS screencapture
        const res = await runReferralFormsCli({ action: 'ocr-capture' }, { timeoutMs: 60_000 });
        if (!res.ok) {
            return NextResponse.json({ error: res.error || 'Screen capture failed.' }, { status: 400 });
        }
        return NextResponse.json(res);
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'OCR failed.' },
            { status: 500 }
        );
    }
}
