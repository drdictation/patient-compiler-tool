import { revalidatePath } from 'next/cache';
import { isAuthenticated } from '@/lib/auth';
import { PreparedSmartNoteContext } from '@/lib/generation/contracts';
import { runClinicalDocumentsParallel, SmartNoteDocKey } from '@/lib/smart-note-runner';
import { ClinicalGenerationResult } from '@/lib/generation/contracts';

export const maxDuration = 120;
export const dynamic = 'force-dynamic';

export type SmartNoteStreamEvent =
    | {
        type: SmartNoteDocKey;
        result: NonNullable<ClinicalGenerationResult[SmartNoteDocKey]>;
    }
    | { type: 'done' }
    | { type: 'error'; message: string };

export async function POST(request: Request) {
    if (!(await isAuthenticated())) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    let context: PreparedSmartNoteContext;
    try {
        context = await request.json();
    } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    if (!context?.patientId || !context?.encounterId || !context?.normalisedTranscript) {
        return new Response(JSON.stringify({ error: 'Incomplete smart note context' }), {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
        async start(controller) {
            const send = (event: SmartNoteStreamEvent) => {
                try {
                    controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
                } catch {
                    // Client may have disconnected; generation still saves to Supabase
                }
            };

            try {
                await runClinicalDocumentsParallel(context, (key, value) => {
                    send({ type: key, result: value });
                });
                revalidatePath('/patient/[id]');
                revalidatePath('/');
                send({ type: 'done' });
            } catch (err: any) {
                send({ type: 'error', message: err?.message || 'Generation stream failed' });
            } finally {
                try {
                    controller.close();
                } catch {
                    // already closed
                }
            }
        },
    });

    return new Response(stream, {
        headers: {
            'Content-Type': 'application/x-ndjson; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'X-Accel-Buffering': 'no',
        },
    });
}
