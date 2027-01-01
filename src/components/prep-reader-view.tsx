'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import ReactMarkdown from 'react-markdown';
import {
    ArrowLeft,
    Brain,
    CheckCircle2,
    Circle,
    ChevronDown,
    ChevronUp,
    Clock,
    ExternalLink,
    AlertTriangle,
    UserRound,
    Microscope,
    Calendar,
    RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { getMelbourneDate } from '@/lib/date-time';
import type { PreConsultPrepRecord } from '@/lib/pre-consult-prep-types';

export interface PrepReaderEntry {
    record: PreConsultPrepRecord;
    appointmentDate: string | null;
    startTime: string | null;
    reason: string | null;
}

interface PrepReaderViewProps {
    initialEntries: PrepReaderEntry[];
    tableMissing: boolean;
}

type FilterMode = 'upcoming' | 'unreviewed' | 'all';

function shiftDate(isoDate: string, days: number): string {
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

function formatGroupHeading(isoDate: string | null, today: string, tomorrow: string): string {
    if (!isoDate) return 'Other Prepped Briefs';
    const d = new Date(`${isoDate}T00:00:00`);
    const label = isNaN(d.getTime())
        ? isoDate
        : d.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
    if (isoDate === today) return `Today — ${label}`;
    if (isoDate === tomorrow) return `Tomorrow — ${label}`;
    return label;
}

function formatGeneratedTime(iso: string): string {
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

export function PrepReaderView({ initialEntries, tableMissing }: PrepReaderViewProps) {
    const today = getMelbourneDate();
    const tomorrow = shiftDate(today, 1);

    const [entries, setEntries] = useState<PrepReaderEntry[]>(initialEntries);
    const [filter, setFilter] = useState<FilterMode>(() =>
        initialEntries.some((e) => e.appointmentDate !== null) ? 'upcoming' : 'all'
    );
    const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
        const firstUnreviewed = initialEntries.find((e) => !e.record.reviewed_at);
        return firstUnreviewed ? new Set([firstUnreviewed.record.patient_id]) : new Set();
    });
    const [togglingIds, setTogglingIds] = useState<Set<string>>(new Set());
    const [isRefreshing, setIsRefreshing] = useState(false);

    const unreviewedCount = useMemo(
        () => entries.filter((e) => !e.record.reviewed_at).length,
        [entries]
    );

    const filteredEntries = useMemo(() => {
        if (filter === 'upcoming') return entries.filter((e) => e.appointmentDate !== null);
        if (filter === 'unreviewed') return entries.filter((e) => !e.record.reviewed_at);
        return entries;
    }, [entries, filter]);

    const grouped = useMemo(() => {
        const groups = new Map<string, PrepReaderEntry[]>();
        for (const entry of filteredEntries) {
            const key = entry.appointmentDate ?? '__other__';
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key)!.push(entry);
        }
        const keys = Array.from(groups.keys()).sort((a, b) => {
            if (a === '__other__') return 1;
            if (b === '__other__') return -1;
            return a.localeCompare(b);
        });
        return keys.map((key) => ({
            key,
            date: key === '__other__' ? null : key,
            items: (groups.get(key) || []).sort((a, b) => {
                if (a.startTime && b.startTime) return a.startTime.localeCompare(b.startTime);
                if (a.startTime) return -1;
                if (b.startTime) return 1;
                return (b.record.generated_at || '').localeCompare(a.record.generated_at || '');
            }),
        }));
    }, [filteredEntries]);

    const toggleExpand = (patientId: string) => {
        setExpandedIds((prev) => {
            const next = new Set(prev);
            if (next.has(patientId)) next.delete(patientId);
            else next.add(patientId);
            return next;
        });
    };

    const handleToggleReviewed = async (entry: PrepReaderEntry) => {
        const pid = entry.record.patient_id;
        const nextReviewed = !entry.record.reviewed_at;
        const optimisticAt = nextReviewed ? new Date().toISOString() : null;

        setTogglingIds((prev) => new Set(prev).add(pid));
        setEntries((prev) =>
            prev.map((item) =>
                item.record.patient_id === pid
                    ? { ...item, record: { ...item.record, reviewed_at: optimisticAt } }
                    : item
            )
        );
        if (nextReviewed) {
            setExpandedIds((prev) => {
                const next = new Set(prev);
                next.delete(pid);
                return next;
            });
        }

        try {
            const res = await fetch('/api/pre-consult-prep', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ patientId: pid, reviewed: nextReviewed }),
            });
            const data = (await res.json()) as { ok?: boolean; reviewed_at?: string | null; error?: string };
            if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Could not update reviewed status');
            }
            setEntries((prev) =>
                prev.map((item) =>
                    item.record.patient_id === pid
                        ? { ...item, record: { ...item.record, reviewed_at: data.reviewed_at ?? null } }
                        : item
                )
            );
        } catch (err) {
            setEntries((prev) =>
                prev.map((item) =>
                    item.record.patient_id === pid
                        ? { ...item, record: { ...item.record, reviewed_at: entry.record.reviewed_at ?? null } }
                        : item
                )
            );
            toast.error(err instanceof Error ? err.message : 'Failed to save reviewed status');
        } finally {
            setTogglingIds((prev) => {
                const next = new Set(prev);
                next.delete(pid);
                return next;
            });
        }
    };

    const handleRefresh = async () => {
        setIsRefreshing(true);
        try {
            const res = await fetch('/api/pre-consult-prep?all=1');
            if (!res.ok) throw new Error('Refresh failed');
            const data = (await res.json()) as { records?: PreConsultPrepRecord[] };
            if (Array.isArray(data.records)) {
                const byId = new Map(data.records.map((r) => [r.patient_id, r]));
                setEntries((prev) => {
                    const seen = new Set<string>();
                    const updated = prev
                        .map((item) => {
                            const fresh = byId.get(item.record.patient_id);
                            if (!fresh) return item;
                            seen.add(fresh.patient_id);
                            return { ...item, record: fresh };
                        });
                    for (const rec of data.records || []) {
                        if (!seen.has(rec.patient_id)) {
                            updated.push({
                                record: rec,
                                appointmentDate: null,
                                startTime: null,
                                reason: null,
                            });
                        }
                    }
                    return updated;
                });
                toast.success('Refreshed briefs');
            }
        } catch {
            toast.error('Could not refresh briefs');
        } finally {
            setIsRefreshing(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50">
            {/* Sticky Mobile-First Top Bar */}
            <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
                <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                            <Link href="/">
                                <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" title="Back">
                                    <ArrowLeft className="h-4 w-4" />
                                </Button>
                            </Link>
                            <div className="min-w-0">
                                <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-1.5 truncate">
                                    <Brain className="h-4 w-4 sm:h-5 sm:w-5 text-violet-600 shrink-0" />
                                    <span className="truncate">Pre-Consult Briefs</span>
                                </h1>
                                <p className="text-[11px] text-slate-500">
                                    {entries.length} prepped · {unreviewedCount} unreviewed
                                </p>
                            </div>
                        </div>

                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={handleRefresh}
                            disabled={isRefreshing}
                            className="h-9 px-2.5 gap-1.5 text-xs shrink-0"
                        >
                            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
                            <span className="hidden sm:inline">Refresh</span>
                        </Button>
                    </div>

                    {/* Filter Pills */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                        {([
                            { id: 'upcoming', label: 'Upcoming' },
                            { id: 'unreviewed', label: `Unreviewed (${unreviewedCount})` },
                            { id: 'all', label: `All (${entries.length})` },
                        ] as const).map((tab) => (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setFilter(tab.id)}
                                className={`px-3 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                                    filter === tab.id
                                        ? 'bg-violet-600 text-white shadow-2xs'
                                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                                }`}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            <main className="max-w-3xl mx-auto px-3.5 sm:px-6 py-4 space-y-6 pb-16">
                {tableMissing && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950 space-y-1.5">
                        <div className="flex items-center gap-2 font-semibold text-sm">
                            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                            <span>Supabase sync table not created yet</span>
                        </div>
                        <p className="text-xs leading-relaxed">
                            Run{' '}
                            <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-[11px]">
                                supabase_migration_pre_consult_prep.sql
                            </code>{' '}
                            once in your Supabase SQL Editor so briefs generated on your Mac appear live on your phone here.
                        </p>
                    </div>
                )}

                {grouped.length === 0 ? (
                    <div className="rounded-xl border-2 border-dashed border-slate-200 bg-white px-6 py-12 text-center space-y-2">
                        <Brain className="h-8 w-8 text-slate-300 mx-auto" />
                        <p className="text-sm font-semibold text-slate-700">
                            {filter === 'upcoming'
                                ? 'No upcoming appointments have briefs yet'
                                : filter === 'unreviewed'
                                ? 'All briefs reviewed'
                                : 'No pre-consult briefs yet'}
                        </p>
                        <p className="text-xs text-slate-500">
                            Select patients on the Genie Calendar on your Mac and click <strong>Run Bulk Prep</strong>.
                        </p>
                    </div>
                ) : (
                    grouped.map((group) => (
                        <section key={group.key} className="space-y-3">
                            <div className="flex items-center gap-2 px-1">
                                <Calendar className="h-4 w-4 text-violet-600 shrink-0" />
                                <h2 className="text-sm font-bold text-slate-800">
                                    {formatGroupHeading(group.date, today, tomorrow)}
                                </h2>
                                <span className="text-xs text-slate-400">({group.items.length})</span>
                            </div>

                            <div className="space-y-3">
                                {group.items.map((entry) => {
                                    const rec = entry.record;
                                    const isExpanded = expandedIds.has(rec.patient_id);
                                    const isReviewed = Boolean(rec.reviewed_at);
                                    const isToggling = togglingIds.has(rec.patient_id);

                                    return (
                                        <article
                                            key={rec.patient_id}
                                            className={`rounded-2xl border bg-white shadow-xs overflow-hidden transition-opacity ${
                                                isReviewed
                                                    ? 'border-emerald-200/90 opacity-75'
                                                    : 'border-slate-200'
                                            }`}
                                        >
                                            {/* Card Header (tap to expand/collapse) */}
                                            <div className="px-4 py-3.5 flex items-start justify-between gap-3">
                                                <button
                                                    type="button"
                                                    onClick={() => toggleExpand(rec.patient_id)}
                                                    className="flex-1 min-w-0 text-left space-y-1.5"
                                                >
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {entry.startTime && (
                                                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-700">
                                                                <Clock className="h-3 w-3 text-slate-400" />
                                                                {entry.startTime}
                                                            </span>
                                                        )}
                                                        <span className="text-base sm:text-lg font-bold text-slate-900">
                                                            {rec.patient_name}
                                                        </span>
                                                        <Badge
                                                            variant="outline"
                                                            className={`text-[10px] ${
                                                                rec.mode === 'deep'
                                                                    ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                                                                    : 'border-violet-200 bg-violet-50 text-violet-700'
                                                            }`}
                                                        >
                                                            {rec.mode === 'deep' ? 'Deep' : 'Standard'}
                                                        </Badge>
                                                    </div>
                                                    <p className="text-[14px] leading-snug text-slate-700">
                                                        {rec.sections.one_liner}
                                                    </p>
                                                </button>

                                                <div className="flex items-center gap-1 shrink-0 pt-0.5">
                                                    <button
                                                        type="button"
                                                        disabled={isToggling}
                                                        onClick={() => void handleToggleReviewed(entry)}
                                                        className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors ${
                                                            isReviewed
                                                                ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                                                                : 'bg-slate-100 text-slate-400 hover:bg-violet-100 hover:text-violet-700'
                                                        }`}
                                                        title={isReviewed ? 'Mark unreviewed' : 'Mark reviewed'}
                                                        aria-label={isReviewed ? 'Mark unreviewed' : 'Mark reviewed'}
                                                    >
                                                        {isReviewed ? (
                                                            <CheckCircle2 className="h-5 w-5" />
                                                        ) : (
                                                            <Circle className="h-5 w-5" />
                                                        )}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => toggleExpand(rec.patient_id)}
                                                        className="h-9 w-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100"
                                                        aria-label={isExpanded ? 'Collapse brief' : 'Expand brief'}
                                                    >
                                                        {isExpanded ? (
                                                            <ChevronUp className="h-5 w-5" />
                                                        ) : (
                                                            <ChevronDown className="h-5 w-5" />
                                                        )}
                                                    </button>
                                                </div>
                                            </div>

                                            {/* Expanded Walking-Readable Brief */}
                                            {isExpanded && (
                                                <div className="border-t border-slate-100 px-4 py-4 space-y-4 text-[15px] leading-relaxed text-slate-800">
                                                    <div className="rounded-xl border border-violet-100 bg-violet-50/40 p-3.5 space-y-1.5">
                                                        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-violet-800">
                                                            <UserRound className="h-4 w-4" />
                                                            <span>Patient Style &amp; Dynamics</span>
                                                        </div>
                                                        <div className="prose prose-sm sm:prose-base max-w-none text-[15px] leading-relaxed text-slate-800 prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-1">
                                                            <ReactMarkdown>{rec.sections.patient_dynamics}</ReactMarkdown>
                                                        </div>
                                                    </div>

                                                    <div className="rounded-xl border border-amber-100 bg-amber-50/40 p-3.5 space-y-1.5">
                                                        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-800">
                                                            <AlertTriangle className="h-4 w-4" />
                                                            <span>Loose Threads, Red Flags &amp; Contradictions</span>
                                                        </div>
                                                        <div className="prose prose-sm sm:prose-base max-w-none text-[15px] leading-relaxed text-slate-800 prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-1">
                                                            <ReactMarkdown>{rec.sections.loose_threads}</ReactMarkdown>
                                                        </div>
                                                    </div>

                                                    <div className="rounded-xl border border-teal-100 bg-teal-50/40 p-3.5 space-y-1.5">
                                                        <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-teal-800">
                                                            <Microscope className="h-4 w-4" />
                                                            <span>Trajectory, Meds &amp; Dated Ix</span>
                                                        </div>
                                                        <div className="prose prose-sm sm:prose-base max-w-none text-[15px] leading-relaxed text-slate-800 prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-1">
                                                            <ReactMarkdown>{rec.sections.trajectory_meds_ix}</ReactMarkdown>
                                                        </div>
                                                    </div>

                                                    <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                                                        <span>
                                                            Prepped {formatGeneratedTime(rec.generated_at)} · {rec.encounter_count} enc(s)
                                                        </span>
                                                        <div className="flex items-center gap-2">
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant={isReviewed ? 'outline' : 'default'}
                                                                disabled={isToggling}
                                                                onClick={() => void handleToggleReviewed(entry)}
                                                                className={`h-8 px-3 text-xs gap-1.5 ${
                                                                    isReviewed
                                                                        ? 'border-emerald-300 text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                                                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                                                }`}
                                                            >
                                                                <CheckCircle2 className="h-3.5 w-3.5" />
                                                                <span>{isReviewed ? 'Reviewed' : 'Mark Reviewed'}</span>
                                                            </Button>
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                asChild
                                                                className="h-8 px-3 text-xs gap-1.5"
                                                            >
                                                                <Link href={`/patient/${rec.patient_id}`}>
                                                                    <span>Chart</span>
                                                                    <ExternalLink className="h-3 w-3" />
                                                                </Link>
                                                            </Button>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </article>
                                    );
                                })}
                            </div>
                        </section>
                    ))
                )}
            </main>
        </div>
    );
}
