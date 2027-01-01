'use client';

import { useState, useEffect, useCallback } from 'react';
import ReactMarkdown from 'react-markdown';
import {
    Brain,
    Sparkles,
    RefreshCw,
    Loader2,
    ChevronDown,
    ChevronUp,
    AlertTriangle,
    UserRound,
    Microscope,
    Layers,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useIsLocalMode } from '@/components/local-mode-ui';
import type { PreConsultPrepRecord } from '@/lib/pre-consult-prep-types';

interface PreConsultPrepCardProps {
    patientId: string;
    latestEncounterId?: string | null;
    mode: 'page' | 'cockpit' | 'popover';
    initialRecord?: PreConsultPrepRecord | null;
    onRecordUpdated?: (record: PreConsultPrepRecord) => void;
}

function formatGeneratedAt(iso: string): string {
    const dt = new Date(iso);
    if (isNaN(dt.getTime())) return iso;
    return dt.toLocaleString('en-AU', {
        timeZone: 'Australia/Melbourne',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function PreConsultPrepCard({
    patientId,
    latestEncounterId,
    mode,
    initialRecord,
    onRecordUpdated,
}: PreConsultPrepCardProps) {
    const isLocal = useIsLocalMode();
    const [record, setRecord] = useState<PreConsultPrepRecord | null>(initialRecord ?? null);
    const [isLoading, setIsLoading] = useState<boolean>(initialRecord === undefined);
    const [runningMode, setRunningMode] = useState<'standard' | 'deep' | null>(null);
    const [isExpanded, setIsExpanded] = useState<boolean>(
        mode !== 'page' ? true : Boolean(initialRecord)
    );

    useEffect(() => {
        if (initialRecord !== undefined) {
            setRecord(initialRecord);
            setIsLoading(false);
            if (initialRecord && mode === 'page') {
                setIsExpanded(true);
            }
            return;
        }
        if (!patientId) return;

        let cancelled = false;
        setIsLoading(true);
        fetch(`/api/pre-consult-prep?patientId=${encodeURIComponent(patientId)}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (cancelled || !data) return;
                const rec = (data.record as PreConsultPrepRecord | null) ?? null;
                setRecord(rec);
                if (rec && mode === 'page') {
                    setIsExpanded(true);
                }
            })
            .catch(() => {
                // Non-fatal: card simply shows empty state
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [patientId, initialRecord, mode]);

    const handleRunPrep = useCallback(
        async (deep: boolean) => {
            const targetMode: 'standard' | 'deep' = deep ? 'deep' : 'standard';
            setRunningMode(targetMode);
            try {
                const res = await fetch('/api/pre-consult-prep', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        action: 'single',
                        patientId,
                        deep,
                        force: true,
                    }),
                });
                const data = (await res.json()) as {
                    ok?: boolean;
                    record?: PreConsultPrepRecord | null;
                    output?: string;
                    error?: string;
                };
                if (!res.ok || !data.ok) {
                    toast.error(data.error || 'Pre-consult prep failed');
                    return;
                }
                if (!data.record) {
                    const lastLine = (data.output || '')
                        .split(/\r?\n/)
                        .map((l) => l.replace(/^\[pre-consult-prep\]\s*/, '').trim())
                        .filter(Boolean)
                        .pop();
                    toast.info(
                        lastLine ||
                            'LM Studio / LM Link peer offline or no prior consults — prep skipped.'
                    );
                    return;
                }
                setRecord(data.record);
                setIsExpanded(true);
                onRecordUpdated?.(data.record);
                toast.success(
                    `${deep ? 'Deep Brief' : 'Pre-Consult Prep'} ready (${data.record.timings_sec.total}s)`
                );
            } catch (err) {
                toast.error(err instanceof Error ? err.message : 'Pre-consult prep failed');
            } finally {
                setRunningMode(null);
            }
        },
        [patientId, onRecordUpdated]
    );

    // Hide empty card on remote/mobile devices where local generation isn't available
    if (!isLocal && !record && !isLoading) return null;

    const isStale = Boolean(
        record && latestEncounterId && record.latest_encounter_id !== latestEncounterId
    );
    const isBusy = runningMode !== null;

    const containerClass =
        mode === 'popover'
            ? 'bg-white'
            : mode === 'cockpit'
            ? 'rounded-xl border border-violet-200/80 bg-white shadow-2xs overflow-hidden'
            : 'rounded-xl border border-violet-200/80 bg-white shadow-xs overflow-hidden print:hidden';

    // Compact banner when no cached prep exists yet on Patient page (Local Mac only)
    if (mode === 'page' && !record && !isLoading && isLocal) {
        return (
            <div className="rounded-xl border border-dashed border-violet-200 bg-violet-50/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="flex items-center gap-2 min-w-0">
                    <Brain className="h-4 w-4 text-violet-600 shrink-0" />
                    <span className="text-xs font-semibold text-violet-950">Pre-Consult Prep</span>
                    <Badge variant="outline" className="text-[10px] border-emerald-200 bg-emerald-50 text-emerald-700">
                        Local
                    </Badge>
                    <span className="text-xs text-slate-500 truncate">
                        No local brief cached yet.
                    </span>
                </div>
                <div className="flex items-center gap-1.5">
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={() => void handleRunPrep(false)}
                        className="h-7 px-2.5 text-xs gap-1.5 border-violet-200 text-violet-800 hover:bg-violet-100/70"
                    >
                        {runningMode === 'standard' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                            <Sparkles className="h-3 w-3" />
                        )}
                        <span>{runningMode === 'standard' ? 'Prepping...' : 'Generate Prep'}</span>
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={isBusy}
                        onClick={() => void handleRunPrep(true)}
                        className="h-7 px-2 text-[11px] gap-1 text-slate-600 hover:text-violet-900 hover:bg-violet-100/50"
                        title="Run slower deep brief via swift-1.5-qwen3.8-27b-splash"
                    >
                        {runningMode === 'deep' ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                            <Layers className="h-3 w-3" />
                        )}
                        <span>Deep Brief</span>
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <section className={containerClass}>
            {/* Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-violet-100 bg-violet-50/70 px-3.5 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                    <Brain className="h-4 w-4 text-violet-600 shrink-0" />
                    <span className="text-xs font-semibold text-violet-950 uppercase tracking-wide">
                        Pre-Consult Prep
                    </span>
                    <Badge
                        variant="outline"
                        className="text-[10px] border-emerald-200 bg-emerald-50 text-emerald-700"
                    >
                        Local
                    </Badge>
                    {record && (
                        <Badge
                            variant="outline"
                            className={`text-[10px] ${
                                record.mode === 'deep'
                                    ? 'border-indigo-300 bg-indigo-100 text-indigo-800'
                                    : 'border-violet-200 bg-white text-violet-700'
                            }`}
                        >
                            {record.mode === 'deep' ? 'Deep' : 'Standard'}
                        </Badge>
                    )}
                    {isStale && (
                        <Badge
                            variant="outline"
                            className="text-[10px] gap-1 border-amber-300 bg-amber-50 text-amber-800"
                        >
                            <AlertTriangle className="h-2.5 w-2.5" />
                            New consult since prep
                        </Badge>
                    )}
                </div>

                <div className="flex items-center gap-1">
                    {isLocal && (
                        <>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={isBusy}
                                onClick={() => void handleRunPrep(false)}
                                className="h-7 px-2 text-[11px] gap-1 border-violet-200 bg-white text-violet-800 hover:bg-violet-50"
                                title="Refresh using google/gemma-4-26b-a4b-qat (~35s)"
                            >
                                {runningMode === 'standard' ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                    <RefreshCw className="h-3 w-3" />
                                )}
                                <span>{record ? 'Refresh' : 'Generate'}</span>
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() => void handleRunPrep(true)}
                                className="h-7 px-2 text-[11px] gap-1 text-slate-600 hover:text-indigo-800 hover:bg-indigo-50"
                                title="Run deep brief via swift-1.5-qwen3.8-27b-splash (reasoning ON, ~3-4 min)"
                            >
                                {runningMode === 'deep' ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                    <Layers className="h-3 w-3" />
                                )}
                                <span>Deep Brief</span>
                            </Button>
                        </>
                    )}
                    {mode === 'page' && (
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setIsExpanded((v) => !v)}
                            className="h-7 w-7 p-0 text-slate-500 hover:text-slate-800"
                            title={isExpanded ? 'Collapse' : 'Expand'}
                        >
                            {isExpanded ? (
                                <ChevronUp className="h-4 w-4" />
                            ) : (
                                <ChevronDown className="h-4 w-4" />
                            )}
                        </Button>
                    )}
                </div>
            </div>

            {/* Body */}
            {isExpanded && (
                <div className="p-3.5 space-y-3 text-xs text-slate-800">
                    {isLoading ? (
                        <div className="flex items-center gap-2 py-4 text-slate-500 justify-center">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Checking local prep cache...</span>
                        </div>
                    ) : !record ? (
                        <div className="py-5 px-3 text-center text-slate-500 space-y-1">
                            <p className="font-medium text-slate-700">No local prep brief yet</p>
                            <p className="text-[11px]">
                                Requires LM Studio / LM Link peer online with{' '}
                                <code className="bg-slate-100 px-1 py-0.5 rounded font-mono text-[10px]">
                                    google/gemma-4-26b-a4b-qat
                                </code>
                                .
                            </p>
                        </div>
                    ) : (
                        <>
                            {/* 1. One-Liner */}
                            <div className="rounded-lg border-l-4 border-slate-400 bg-slate-50 px-3 py-2 text-[12.5px] leading-snug text-slate-900">
                                <span className="font-semibold text-slate-600 uppercase text-[10px] tracking-wide mr-1.5">
                                    One-Liner
                                </span>
                                {record.sections.one_liner}
                            </div>

                            {/* 2. Patient Style & Dynamics */}
                            <div className="rounded-lg border border-violet-100 bg-violet-50/30 p-3 space-y-1.5">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-violet-800">
                                    <UserRound className="h-3.5 w-3.5" />
                                    <span>Patient Style &amp; Dynamics</span>
                                </div>
                                <div className="prose prose-sm max-w-none text-xs leading-relaxed text-slate-800 prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
                                    <ReactMarkdown>{record.sections.patient_dynamics}</ReactMarkdown>
                                </div>
                            </div>

                            {/* 3. Loose Threads, Red Flags & Contradictions */}
                            <div className="rounded-lg border border-amber-100 bg-amber-50/30 p-3 space-y-1.5">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    <span>Loose Threads, Red Flags &amp; Contradictions</span>
                                </div>
                                <div className="prose prose-sm max-w-none text-xs leading-relaxed text-slate-800 prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
                                    <ReactMarkdown>{record.sections.loose_threads}</ReactMarkdown>
                                </div>
                            </div>

                            {/* 4. Trajectory, Meds & Dated Ix */}
                            <div className="rounded-lg border border-teal-100 bg-teal-50/30 p-3 space-y-1.5">
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-teal-800">
                                    <Microscope className="h-3.5 w-3.5" />
                                    <span>Trajectory, Meds &amp; Dated Ix</span>
                                </div>
                                <div className="prose prose-sm max-w-none text-xs leading-relaxed text-slate-800 prose-p:my-1 prose-ul:my-1 prose-li:my-0.5">
                                    <ReactMarkdown>{record.sections.trajectory_meds_ix}</ReactMarkdown>
                                </div>
                            </div>

                            {/* Metadata footer */}
                            <div className="pt-1 border-t border-slate-100 text-[10px] text-slate-400 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                                <span>
                                    Generated {formatGeneratedAt(record.generated_at)} ·{' '}
                                    {record.encounter_count} enc(s) (last{' '}
                                    {record.latest_encounter_date})
                                </span>
                                <span className="font-mono">
                                    {record.model} · {record.timings_sec.total}s
                                </span>
                            </div>
                        </>
                    )}
                </div>
            )}
        </section>
    );
}
