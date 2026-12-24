'use client';

import React, { createContext, useCallback, useContext, useState } from 'react';
import Link from 'next/link';
import { Loader2, Check, AlertCircle, X, Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { PreparedSmartNoteContext, ClinicalGenerationResult } from '@/lib/generation/contracts';
import { copyMarkdownAsRichHtml } from '@/lib/clipboard';
import { Button } from '@/components/ui/button';

export type AiDocKey = 'note' | 'letter' | 'patientSummary';

export interface AiJob {
    id: string;
    patientId: string;
    patientName: string;
    status: 'running' | 'done' | 'error';
    results: Partial<ClinicalGenerationResult>;
    errorMessage?: string;
    startedAt: number;
    finishedAt?: number;
}

interface StartJobCallbacks {
    onPartial?: (key: AiDocKey, result: NonNullable<ClinicalGenerationResult[AiDocKey]>) => void;
    onDone?: (results: ClinicalGenerationResult) => void;
    onError?: (message: string) => void;
}

interface AiJobQueueContextValue {
    jobs: AiJob[];
    startSmartNoteStreamJob: (
        context: PreparedSmartNoteContext,
        callbacks?: StartJobCallbacks
    ) => Promise<ClinicalGenerationResult>;
    dismissJob: (jobId: string) => void;
}

const AiJobQueueContext = createContext<AiJobQueueContextValue | null>(null);

export function useAiJobQueue() {
    const ctx = useContext(AiJobQueueContext);
    if (!ctx) {
        throw new Error('useAiJobQueue must be used within AiJobQueueProvider');
    }
    return ctx;
}

function dispatchArtifactUpdate(
    patientId: string,
    patch: { note?: string; letter?: string; summary?: string }
) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(
        new CustomEvent('pct:ai-job-artifact', {
            detail: { patientId, ...patch },
        })
    );
}

export function AiJobQueueProvider({ children }: { children: React.ReactNode }) {
    const [jobs, setJobs] = useState<AiJob[]>([]);

    const dismissJob = useCallback((jobId: string) => {
        setJobs((prev) => prev.filter((j) => j.id !== jobId));
    }, []);

    const startSmartNoteStreamJob = useCallback(
        async (
            context: PreparedSmartNoteContext,
            callbacks?: StartJobCallbacks
        ): Promise<ClinicalGenerationResult> => {
            const jobId = context.requestId || crypto.randomUUID();
            const newJob: AiJob = {
                id: jobId,
                patientId: context.patientId,
                patientName: context.patientName,
                status: 'running',
                results: {},
                startedAt: Date.now(),
            };

            setJobs((prev) => [newJob, ...prev.slice(0, 4)]);

            const collected: ClinicalGenerationResult = {};

            try {
                const res = await fetch('/api/smart-note/stream', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(context),
                });

                if (!res.ok || !res.body) {
                    const errText = await res.text().catch(() => '');
                    throw new Error(errText || `Stream failed (${res.status})`);
                }

                const reader = res.body.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });

                    let newlineIdx: number;
                    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
                        const line = buffer.slice(0, newlineIdx).trim();
                        buffer = buffer.slice(newlineIdx + 1);
                        if (!line) continue;

                        const evt = JSON.parse(line) as
                            | { type: AiDocKey; result: NonNullable<ClinicalGenerationResult[AiDocKey]> }
                            | { type: 'done' }
                            | { type: 'error'; message: string };

                        if (evt.type === 'error') {
                            throw new Error(evt.message);
                        }

                        if (evt.type === 'done') {
                            continue;
                        }

                        collected[evt.type] = evt.result;
                        setJobs((prev) =>
                            prev.map((j) =>
                                j.id === jobId
                                    ? { ...j, results: { ...j.results, [evt.type]: evt.result } }
                                    : j
                            )
                        );

                        if (evt.result.status === 'success' && evt.result.content) {
                            const patch =
                                evt.type === 'note'
                                    ? { note: evt.result.content }
                                    : evt.type === 'letter'
                                        ? { letter: evt.result.content }
                                        : { summary: evt.result.content };
                            dispatchArtifactUpdate(context.patientId, patch);
                        }

                        callbacks?.onPartial?.(evt.type, evt.result);
                    }
                }

                const hasAnyFailure =
                    collected.note?.status === 'failed' ||
                    collected.letter?.status === 'failed' ||
                    collected.patientSummary?.status === 'failed';

                setJobs((prev) =>
                    prev.map((j) =>
                        j.id === jobId
                            ? {
                                ...j,
                                status: hasAnyFailure ? 'error' : 'done',
                                finishedAt: Date.now(),
                            }
                            : j
                    )
                );

                if (!hasAnyFailure) {
                    toast.success(`${context.patientName}: documents ready`, { duration: 4000 });
                } else {
                    toast.warning(`${context.patientName}: finished with partial error`, { duration: 5000 });
                }

                callbacks?.onDone?.(collected);
                return collected;
            } catch (err: any) {
                const msg = err?.message || 'Generation failed';
                setJobs((prev) =>
                    prev.map((j) =>
                        j.id === jobId
                            ? { ...j, status: 'error', errorMessage: msg, finishedAt: Date.now() }
                            : j
                    )
                );
                toast.error(`${context.patientName}: ${msg}`);
                callbacks?.onError?.(msg);
                throw err;
            }
        },
        []
    );

    const handleCopy = async (content: string, label: string) => {
        try {
            await copyMarkdownAsRichHtml(content);
            toast.success(`${label} copied`);
        } catch {
            toast.error(`Failed to copy ${label}`);
        }
    };

    return (
        <AiJobQueueContext.Provider value={{ jobs, startSmartNoteStreamJob, dismissJob }}>
            {children}
            {jobs.length > 0 && (
                <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none print:hidden">
                    {jobs.map((job) => {
                        const noteContent = job.results.note?.status === 'success' ? job.results.note.content : undefined;
                        const letterContent = job.results.letter?.status === 'success' ? job.results.letter.content : undefined;

                        return (
                            <div
                                key={job.id}
                                className="pointer-events-auto rounded-xl border border-slate-200 bg-white/95 backdrop-blur shadow-lg p-3 text-xs flex flex-col gap-2"
                            >
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        {job.status === 'running' ? (
                                            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600 shrink-0" />
                                        ) : job.status === 'done' ? (
                                            <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                        ) : (
                                            <AlertCircle className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                        )}
                                        <span className="font-semibold text-slate-900 truncate">
                                            {job.patientName}
                                        </span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => dismissJob(job.id)}
                                        className="text-slate-400 hover:text-slate-700"
                                        title="Dismiss"
                                    >
                                        <X className="h-3.5 w-3.5" />
                                    </button>
                                </div>

                                <div className="flex items-center gap-1.5 flex-wrap">
                                    {noteContent && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-6 px-2 text-[11px] gap-1"
                                            onClick={() => handleCopy(noteContent, 'Note')}
                                        >
                                            <Copy className="h-3 w-3" />
                                            Note
                                        </Button>
                                    )}
                                    {letterContent && (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-6 px-2 text-[11px] gap-1"
                                            onClick={() => handleCopy(letterContent, 'Letter')}
                                        >
                                            <Copy className="h-3 w-3" />
                                            Letter
                                        </Button>
                                    )}
                                    <Link href={`/patient/${job.patientId}`} className="ml-auto">
                                        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] gap-1 text-indigo-700">
                                            Open
                                            <ExternalLink className="h-3 w-3" />
                                        </Button>
                                    </Link>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </AiJobQueueContext.Provider>
    );
}
