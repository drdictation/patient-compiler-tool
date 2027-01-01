import { NextRequest, NextResponse } from 'next/server';
import {
    getAllPreConsultPreps,
    getPreConsultPrep,
    getPreConsultPreps,
    isLocalPreConsultPrepAvailable,
    readBatchStatus,
    runSinglePatientPreConsultPrep,
    setPreConsultPrepReviewed,
    triggerBulkPreConsultPrepBackground,
    triggerTomorrowPreConsultPrepBackground,
} from '@/lib/pre-consult-prep';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(req: NextRequest) {
    const available = isLocalPreConsultPrepAvailable();
    const { searchParams } = new URL(req.url);

    if (searchParams.get('status') === '1') {
        const status = available ? await readBatchStatus() : null;
        return NextResponse.json({ available, status });
    }

    if (searchParams.get('all') === '1') {
        const { records, tableMissing } = await getAllPreConsultPreps();
        return NextResponse.json({ available, records, tableMissing });
    }

    const singleId = searchParams.get('patientId')?.trim();
    if (singleId) {
        const record = await getPreConsultPrep(singleId);
        return NextResponse.json({ available, record });
    }

    const batchIds = searchParams.get('patientIds')?.trim();
    if (batchIds) {
        const ids = batchIds
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 150);
        const records = await getPreConsultPreps(ids);
        return NextResponse.json({ available, records });
    }

    return NextResponse.json(
        { available, error: 'Provide patientId, patientIds, all=1, or status=1 query parameter.' },
        { status: 400 }
    );
}

export async function POST(req: NextRequest) {
    if (!isLocalPreConsultPrepAvailable()) {
        return NextResponse.json(
            { ok: false, error: 'Pre-consult prep generation is only available on Local Mac.' },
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
        const deep = body.deep === true;
        const started = triggerTomorrowPreConsultPrepBackground({
            date,
            sendEmail,
            force,
            deep,
        });
        return NextResponse.json({ ok: started.started, ...started });
    }

    if (action === 'bulk') {
        const rawIds = Array.isArray(body.patientIds) ? body.patientIds : [];
        const patientIds = rawIds.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
        if (patientIds.length === 0) {
            return NextResponse.json({ ok: false, error: 'Select at least one patient.' }, { status: 400 });
        }
        const deep = body.deep === true;
        const sendEmail = body.sendEmail === true;
        const force = body.force === true;
        const label = typeof body.label === 'string' ? body.label.slice(0, 80) : undefined;
        const started = triggerBulkPreConsultPrepBackground({
            patientIds,
            deep,
            sendEmail,
            force,
            label,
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

export async function PATCH(req: NextRequest) {
    let body: Record<string, unknown>;
    try {
        body = (await req.json()) as Record<string, unknown>;
    } catch {
        return NextResponse.json({ ok: false, error: 'Invalid JSON body.' }, { status: 400 });
    }

    const patientId = typeof body.patientId === 'string' ? body.patientId.trim() : '';
    const reviewed = body.reviewed === true;
    if (!patientId) {
        return NextResponse.json({ ok: false, error: 'Missing patientId.' }, { status: 400 });
    }

    const res = await setPreConsultPrepReviewed(patientId, reviewed);
    if (!res.ok) {
        return NextResponse.json(res, { status: 500 });
    }
    return NextResponse.json(res);
}
