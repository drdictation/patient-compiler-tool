import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getPatientDetails, getPatientTimeline, getPatientIssues, getPatientInvestigations, getPatientInterventions, getPatientTasks } from '@/lib/data';
import { fetchWithRetryAndTimeout } from '@/lib/llm-request';
import { estimateLLMCost, logLLMCall } from '@/lib/llm';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    if (!(await isAuthenticated())) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const { question } = await request.json().catch(() => ({}));

    if (!question || typeof question !== 'string' || !question.trim()) {
        return NextResponse.json({ error: 'Question is required' }, { status: 400 });
    }

    const openAiKey = process.env.OPENAI_API_KEY;
    const openRouterKey = process.env.OPENROUTER_API_KEY;
    if (!openAiKey && !openRouterKey) {
        return NextResponse.json({ error: 'Missing OPENAI_API_KEY and OPENROUTER_API_KEY' }, { status: 500 });
    }

    try {
        const [patient, timeline, issues, investigations, interventions, tasks] = await Promise.all([
            getPatientDetails(id),
            getPatientTimeline(id),
            getPatientIssues(id),
            getPatientInvestigations(id),
            getPatientInterventions(id),
            getPatientTasks(id),
        ]);

        if (!patient) {
            return NextResponse.json({ error: 'Patient not found' }, { status: 404 });
        }

        // Build lean clinical record context
        const contextBlocks: string[] = [];
        contextBlocks.push(`Patient: ${patient.display_name} (DOB: ${patient.date_of_birth || 'Unknown'})`);

        if (issues.length > 0) {
            contextBlocks.push('Issues / Diagnoses:\n' + issues.map(i => `- ${i.issue_name} (${i.status})`).join('\n'));
        }

        if (interventions.length > 0) {
            contextBlocks.push('Interventions / Medications:\n' + interventions.map(i => `- ${i.intervention_name}: ${i.response || 'Unknown status'}${i.response_notes ? ` (${i.response_notes})` : ''}`).join('\n'));
        }

        if (investigations.length > 0) {
            contextBlocks.push('Investigations / Recalls:\n' + investigations.map(i => `- ${i.test_name}: ${i.result_summary || 'No summary'}${i.next_due_date ? ` (Due: ${i.next_due_date})` : ''}`).join('\n'));
        }

        if (tasks.length > 0) {
            contextBlocks.push('Tasks:\n' + tasks.map(t => `- [${t.status}] ${t.task_description}`).join('\n'));
        }

        if (timeline.length > 0) {
            const encounterTexts = timeline.map(enc => {
                const parts: string[] = [`Date: ${enc.encounter_date}`];
                if (enc.notes) parts.push(`Notes: ${enc.notes}`);

                enc.artifacts.forEach(art => {
                    const latest = art.versions.find(v => v.version_number === art.current_version) || art.versions[0];
                    if (latest?.content?.trim()) {
                        parts.push(`${art.artifact_type}: ${latest.content.trim()}`);
                    }
                });

                enc.source_records.forEach(rec => {
                    const text = rec.ai_formatted_transcription || rec.transcription;
                    if (text?.trim()) parts.push(`Dictation: ${text.trim()}`);
                });

                return parts.join('\n');
            });
            contextBlocks.push('Timeline & Consult Encounters:\n' + encounterTexts.join('\n\n---\n\n'));
        }

        const systemInstructions =
            'You are an ultra-concise clinical assistant answering queries on a patient chart. ' +
            'Tone: short and sharp (caveman style). Max 1-3 sentences. ' +
            'Direct facts and dates only. Eliminate filler pleasantries. ' +
            'If information is not in the provided records, say "Not documented in records."';

        const inputPrompt = `Patient Record Context:\n${contextBlocks.join('\n\n')}\n\nQuestion: ${question.trim()}`;

        let answer = '';
        let openAiError: unknown = null;

        if (openAiKey) {
            try {
                const body = {
                    model: 'gpt-6-luna',
                    instructions: systemInstructions,
                    input: inputPrompt,
                    max_output_tokens: 500
                };

                const res = await fetchWithRetryAndTimeout({
                    operation: 'CLINICAL_GENERATION',
                    url: 'https://api.openai.com/v1/responses',
                    init: {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${openAiKey}`
                        },
                        body: JSON.stringify(body)
                    },
                    model: 'gpt-6-luna',
                    provider: 'openai'
                });

                const data = await res.json() as {
                    output_text?: string;
                    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
                    usage?: { input_tokens?: number; output_tokens?: number };
                };

                const tokensIn = data.usage?.input_tokens || 0;
                const tokensOut = data.usage?.output_tokens || 0;
                await logLLMCall({
                    provider: 'openai',
                    model: 'gpt-6-luna',
                    purpose: 'patient_chart_qa',
                    patient_id: id,
                    tokens_in: tokensIn,
                    tokens_out: tokensOut,
                    cost_usd: estimateLLMCost('gpt-6-luna', tokensIn, tokensOut) ?? 0,
                    latency_ms: 0,
                    success: true
                });

                answer = data.output_text || data.output
                    ?.flatMap(item => item.content || [])
                    .find(item => item.type === 'output_text')?.text || 'No response generated.';
            } catch (err) {
                openAiError = err;
                const message = err instanceof Error ? err.message : String(err);
                console.warn(`[Patient QA] OpenAI failed (${message})${openRouterKey ? ', falling back to OpenRouter' : ''}`);
                if (!openRouterKey) throw err;
            }
        }

        if (!answer && openRouterKey) {
            const openRouterBody = {
                model: 'openai/gpt-6-luna',
                messages: [
                    { role: 'system', content: systemInstructions },
                    { role: 'user', content: inputPrompt }
                ],
                max_tokens: 500,
                usage: { include: true }
            };

            const res = await fetchWithRetryAndTimeout({
                operation: 'CLINICAL_GENERATION',
                url: 'https://openrouter.ai/api/v1/chat/completions',
                init: {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${openRouterKey}`
                    },
                    body: JSON.stringify(openRouterBody)
                },
                model: 'openai/gpt-6-luna',
                provider: 'openrouter'
            });

            const data = await res.json() as {
                choices?: Array<{ message?: { content?: string } }>;
                usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number | string };
            };

            const tokensIn = data.usage?.prompt_tokens || 0;
            const tokensOut = data.usage?.completion_tokens || 0;
            const costUsd = Number.isFinite(Number(data.usage?.cost))
                ? Number(data.usage?.cost)
                : (estimateLLMCost('gpt-6-luna', tokensIn, tokensOut) ?? 0);
            await logLLMCall({
                provider: 'openrouter',
                model: 'openai/gpt-6-luna',
                purpose: 'patient_chart_qa_openrouter',
                patient_id: id,
                tokens_in: tokensIn,
                tokens_out: tokensOut,
                cost_usd: costUsd,
                latency_ms: 0,
                success: true
            });

            answer = data.choices?.[0]?.message?.content || 'No response generated.';
        } else if (!answer && openAiError) {
            throw openAiError;
        }

        return NextResponse.json({ answer: answer.trim() });
    } catch (error: any) {
        console.error('[Patient QA Error]', error);
        return NextResponse.json({ error: error.message || 'QA request failed' }, { status: 500 });
    }
}
