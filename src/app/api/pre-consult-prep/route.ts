import { NextRequest, NextResponse } from 'next/server';
import {
    isLocalPreConsultPrepAvailable,
    readLocalPreConsultPrep,
    readLocalPreConsultPreps,
    runSinglePatientPreConsultPrep,
    triggerTomorrowPreConsultPrepBackground,
} from '@/lib/pre-consult-prep';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
    if (!isLocalPreConsultPrepAvailable()) {
        return NextResponse.json({ available: false, record: null, records: {} });
    }

    const { searchParams } = new URL(req.url);
    const singleId = searchParams.get('patientId')?.trim();
    const batchIds = searchParams.get('patientIds')?.trim();

    if (singleId) {
        const record = await readLocalPreConsultPrep(singleId);
        return NextResponse.json({ available: true, record });
    }

    if (batchIds) {
        const ids = batchIds
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 100);
        const records = await readLocalPreConsultPreps(ids);
        return NextResponse.json({ available: true, records });
    }

    return NextResponse.json(
        { available: true, error: 'Provide patientId or patientIds query parameter.' },
        { status: 400 }
    );
}

export async function POST(req: NextRequest) {
    if (!isLocalPreConsultPrepAvailable()) {
        return NextResponse.json(
            { ok: false, error: 'Pre-consult prep is only available in local mode.' },
            { status: 403 }
        );
    }

    let body: Record<string, unknown>;
    try {
        body = (await req.json()) as Record<string, unknown>;
    } catch {
        return NextResponse.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
    }

    const action = typeof body.action === 'string' ? body.action : 'single';

    if (action === 'day') {
        const date = typeof body.date === 'string' ? body.date : undefined;
        const sendEmail = body.sendEmail === true;
        const force = body.force === true;
        const started = triggerTomorrowPreConsultPrepBackground({
            date,
            sendEmail,
            force,
        });
        return NextResponse.json({ ok: started.started, ...started });
    }

    if (action === 'single') {
        const patientId = typeof body.patientId === 'string' ? body.patientId.trim() : '';
        if (!patientId) {
            return NextResponse.json({ ok: false, error: 'Missing patientId.' }, { status: 400 });
        }
        const deep = body.deep === true;
        const force = body.force === true;
        const result = await runSinglePatientPreConsultPrep(patientId, { deep, force });
        if (!result.ok) {
            return NextResponse.json(result, { status: 500 });
        }
        return NextResponse.json(result);
    }

    return NextResponse.json({ ok: false, error: `Unknown action: ${action}` }, { status: 400 });
}
