import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { getHealthlinkDir } from '@/lib/healthlink';

export const dynamic = 'force-dynamic';

export async function POST() {
    if (process.env.VERCEL === '1') {
        return NextResponse.json(
            { error: 'Direct launch is only available when running Patient Compiler locally.' },
            { status: 400 }
        );
    }

    const commandPath = path.join(getHealthlinkDir(), 'Run HealthLink Lookup.command');
    try {
        await fs.access(commandPath);
    } catch {
        return NextResponse.json(
            { error: `Launcher not found at ${commandPath}` },
            { status: 404 }
        );
    }

    try {
        const child = spawn('open', [commandPath], {
            detached: true,
            stdio: 'ignore',
        });
        child.unref();
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error('[api/healthlink/run] Failed to launch script:', err);
        return NextResponse.json(
            { error: 'Failed to launch HealthLink Lookup script' },
            { status: 500 }
        );
    }
}
