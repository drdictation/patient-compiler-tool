'use client';

import { useState, useMemo, useEffect } from 'react';
import Link from 'next/link';
import {
    Calendar as CalendarIcon,
    ChevronLeft,
    ChevronRight,
    Clock,
    UserPlus,
    Link2,
    Loader2,
    RefreshCw,
    AlertTriangle,
    Info,
    Plus,
    Check,
    ExternalLink,
    Search,
    EyeOff,
    Eye,
    Mail,
    Phone,
    Stethoscope,
    History,
    Brain,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Switch } from '@/components/ui/switch';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { useIsLocalMode } from '@/components/local-mode-ui';
import { PreConsultPrepCard } from '@/components/pre-consult-prep-card';
import type { PreConsultBatchStatus, PreConsultPrepRecord } from '@/lib/pre-consult-prep-types';
import { getMelbourneDate } from '@/lib/date-time';
import { formatTimeHHMM } from '@/lib/genie/quickreport-parser';
import {
    syncLocalGenieExportsAction,
    type GenieAppointment,
} from '@/app/actions/genie-schedule';

export interface CalendarPatientOption {
    id: string;
    display_name: string;
    normalized_name: string;
    date_of_birth?: string | null;
    medicare_number?: string | null;
}

interface GenieCalendarViewProps {
    appointments: GenieAppointment[];
    tableMissing: boolean;
    patients: CalendarPatientOption[];
    todayPatientIds: string[];
    onAddToTodayList: (patientId: string) => void;
    onCreateAndLink: (appointment: GenieAppointment, addToToday?: boolean) => Promise<void>;
    onLinkExisting: (appointment: GenieAppointment, patientId: string, addToToday?: boolean) => Promise<void>;
    onRefreshAppointments: () => Promise<void>;
    busyAppointmentId: string | null;
}

function shiftDate(isoDate: string, days: number): string {
    const d = new Date(`${isoDate}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
}

function formatDateHeading(isoDate: string): string {
    const d = new Date(`${isoDate}T00:00:00`);
    if (isNaN(d.getTime())) return isoDate;
    return d.toLocaleDateString('en-AU', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
    });
}

function formatPillDate(isoDate: string): { dow: string; label: string } {
    const d = new Date(`${isoDate}T00:00:00`);
    if (isNaN(d.getTime())) return { dow: '', label: isoDate };
    return {
        dow: d.toLocaleDateString('en-AU', { weekday: 'short' }),
        label: d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }),
    };
}

function formatDob(dob: string | null | undefined): string | null {
    if (!dob) return null;
    const match = dob.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return dob;
    return `${match[3]}/${match[2]}/${match[1]}`;
}

export function LinkPatientPopover({
    appointment,
    patients,
    disabled,
    label = 'Link Existing',
    onSelect,
}: {
    appointment: GenieAppointment;
    patients: CalendarPatientOption[];
    disabled?: boolean;
    label?: string;
    onSelect: (patientId: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');

    const defaultQuery = useMemo(() => {
        if (appointment.surname) return appointment.surname;
        return appointment.raw_name;
    }, [appointment.surname, appointment.raw_name]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
        const matches = patients.filter((p) => {
            if (tokens.length === 0) return true;
            const hay = `${p.display_name} ${p.normalized_name} ${p.date_of_birth || ''} ${p.medicare_number || ''}`.toLowerCase();
            return tokens.every((t) => hay.includes(t));
        });
        return matches.slice(0, 20);
    }, [patients, query]);

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (next && !query) {
                    setQuery(defaultQuery);
                }
            }}
        >
            <PopoverTrigger asChild>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled}
                    className="h-7 px-2.5 gap-1 text-xs font-medium border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                    <Link2 className="h-3 w-3" />
                    <span>{label}</span>
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 p-2" align="end">
                <div className="relative mb-2">
                    <Search className="absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
                    <Input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search existing patient..."
                        className="h-7 pl-7 text-xs"
                        autoFocus
                    />
                </div>
                <div className="max-h-56 overflow-y-auto space-y-0.5">
                    {filtered.length === 0 ? (
                        <p className="text-xs text-slate-400 text-center py-4">No matching patients</p>
                    ) : (
                        filtered.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                    setOpen(false);
                                    onSelect(p.id);
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-md hover:bg-indigo-50 transition-colors"
                            >
                                <div className="text-xs font-medium text-slate-900 truncate">{p.display_name}</div>
                                <div className="text-[10px] text-slate-500 flex items-center gap-2">
                                    {p.date_of_birth && <span>DOB: {formatDob(p.date_of_birth)}</span>}
                                    {p.medicare_number && <span>Med: {p.medicare_number}</span>}
                                </div>
                            </button>
                        ))
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}

export function GenieCalendarView({
    appointments,
    tableMissing,
    patients,
    todayPatientIds,
    onAddToTodayList,
    onCreateAndLink,
    onLinkExisting,
    onRefreshAppointments,
    busyAppointmentId,
}: GenieCalendarViewProps) {
    const isLocal = useIsLocalMode();
    const todayMelbourne = getMelbourneDate();
    const [selectedDate, setSelectedDate] = useState<string>(todayMelbourne);
    const [showCancelled, setShowCancelled] = useState(false);
    const [isSyncingGenie, setIsSyncingGenie] = useState(false);
    const [prepByPatient, setPrepByPatient] = useState<Record<string, PreConsultPrepRecord>>({});
    const [isPreppingDay, setIsPreppingDay] = useState(false);
    const [selectedMap, setSelectedMap] = useState<
        Record<string, { patientId: string; name: string; date: string; time: string }>
    >({});
    const [bulkDeep, setBulkDeep] = useState(false);
    const [bulkSendEmail, setBulkSendEmail] = useState(true);
    const [isStartingBulk, setIsStartingBulk] = useState(false);
    const [batchStatus, setBatchStatus] = useState<PreConsultBatchStatus | null>(null);
    const [pollActive, setPollActive] = useState(false);

    const patientById = useMemo(() => {
        const map = new Map<string, CalendarPatientOption>();
        for (const p of patients) map.set(p.id, p);
        return map;
    }, [patients]);

    // Group active patient counts by date for clickable date pill strip
    const upcomingDates = useMemo(() => {
        const map = new Map<string, { patientCount: number; blockCount: number; cancelledCount: number }>();
        for (const a of appointments) {
            if (!map.has(a.appointment_date)) {
                map.set(a.appointment_date, { patientCount: 0, blockCount: 0, cancelledCount: 0 });
            }
            const entry = map.get(a.appointment_date)!;
            if (a.status !== 'active') {
                entry.cancelledCount++;
            } else if (a.is_non_patient_block) {
                entry.blockCount++;
            } else {
                entry.patientCount++;
            }
        }
        return Array.from(map.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .filter(([, counts]) => counts.patientCount > 0 || (showCancelled && counts.cancelledCount > 0));
    }, [appointments, showCancelled]);

    const dayAppointments = useMemo(() => {
        return appointments
            .filter((a) => a.appointment_date === selectedDate)
            .filter((a) => showCancelled || a.status === 'active')
            .sort((a, b) => a.start_time.localeCompare(b.start_time));
    }, [appointments, selectedDate, showCancelled]);

    const blocks = useMemo(
        () => dayAppointments.filter((a) => a.is_non_patient_block && a.status === 'active'),
        [dayAppointments]
    );
    const patientRows = useMemo(
        () => dayAppointments.filter((a) => !a.is_non_patient_block),
        [dayAppointments]
    );

    const cancelledTotalOnDay = useMemo(
        () => appointments.filter((a) => a.appointment_date === selectedDate && a.status !== 'active' && !a.is_non_patient_block).length,
        [appointments, selectedDate]
    );

    const linkedActivePatientIdsKey = useMemo(() => {
        const ids = Array.from(
            new Set(
                patientRows
                    .filter((a) => a.status === 'active' && a.canonical_patient_id)
                    .map((a) => a.canonical_patient_id as string)
            )
        ).sort();
        return ids.join(',');
    }, [patientRows]);

    useEffect(() => {
        if (!linkedActivePatientIdsKey) return;
        let cancelled = false;
        fetch(`/api/pre-consult-prep?patientIds=${encodeURIComponent(linkedActivePatientIdsKey)}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (cancelled || !data?.records) return;
                setPrepByPatient((prev) => ({ ...prev, ...(data.records as Record<string, PreConsultPrepRecord>) }));
            })
            .catch(() => {
                // Non-fatal
            });
        return () => {
            cancelled = true;
        };
    }, [linkedActivePatientIdsKey]);

    // Check once on mount in local mode whether a batch run is already active
    useEffect(() => {
        if (!isLocal) return;
        let cancelled = false;
        fetch('/api/pre-consult-prep?status=1')
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (cancelled || !data?.status) return;
                const st = data.status as PreConsultBatchStatus;
                if (st.running) {
                    setBatchStatus(st);
                    setPollActive(true);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [isLocal]);

    // Poll batch status every 4s while running and light up newly completed rows live
    useEffect(() => {
        if (!isLocal || !pollActive) return;
        let cancelled = false;
        let prevCompletedCount = batchStatus?.completed_patient_ids?.length ?? 0;

        const tick = async () => {
            try {
                const res = await fetch('/api/pre-consult-prep?status=1');
                if (!res.ok || cancelled) return;
                const data = (await res.json()) as { status?: PreConsultBatchStatus | null };
                const st = data.status ?? null;
                if (!st || cancelled) return;
                setBatchStatus(st);

                const completedIds = st.completed_patient_ids || [];
                if (completedIds.length > prevCompletedCount || !st.running) {
                    prevCompletedCount = completedIds.length;
                    if (completedIds.length > 0) {
                        const recRes = await fetch(
                            `/api/pre-consult-prep?patientIds=${encodeURIComponent(completedIds.join(','))}`
                        );
                        if (recRes.ok && !cancelled) {
                            const recData = (await recRes.json()) as {
                                records?: Record<string, PreConsultPrepRecord>;
                            };
                            if (recData.records) {
                                setPrepByPatient((prev) => ({ ...prev, ...recData.records }));
                            }
                        }
                    }
                }

                if (!st.running) {
                    setPollActive(false);
                    if (st.error) {
                        toast.error(`Bulk prep stopped: ${st.error}`);
                    } else {
                        toast.success(
                            `Bulk prep finished: ${st.completed}/${st.total} ready` +
                                (st.skipped_new > 0 ? ` (${st.skipped_new} new skipped)` : '') +
                                (st.failed > 0 ? ` (${st.failed} failed)` : '')
                        );
                    }
                }
            } catch {
                // Keep polling silently
            }
        };

        void tick();
        const interval = setInterval(() => {
            void tick();
        }, 4000);
        return () => {
            cancelled = true;
            clearInterval(interval);
        };
    }, [isLocal, pollActive]); // eslint-disable-line react-hooks/exhaustive-deps

    const toggleSelectPatient = (appt: GenieAppointment, displayName: string, checked: boolean) => {
        if (!appt.canonical_patient_id) return;
        const pid = appt.canonical_patient_id;
        setSelectedMap((prev) => {
            if (!checked) {
                const next = { ...prev };
                delete next[pid];
                return next;
            }
            return {
                ...prev,
                [pid]: {
                    patientId: pid,
                    name: displayName,
                    date: appt.appointment_date,
                    time: formatTimeHHMM(appt.start_time),
                },
            };
        });
    };

    const handleSelectAllOnDay = () => {
        setSelectedMap((prev) => {
            const next = { ...prev };
            for (const appt of patientRows) {
                if (appt.status !== 'active' || !appt.canonical_patient_id) continue;
                const linkedPatient = patientById.get(appt.canonical_patient_id);
                const name =
                    linkedPatient?.display_name ||
                    [appt.first_name, appt.surname].filter(Boolean).join(' ').trim() ||
                    appt.raw_name;
                next[appt.canonical_patient_id] = {
                    patientId: appt.canonical_patient_id,
                    name,
                    date: appt.appointment_date,
                    time: formatTimeHHMM(appt.start_time),
                };
            }
            return next;
        });
    };

    const selectedEntries = useMemo(() => Object.values(selectedMap), [selectedMap]);

    const handleRunBulkPrep = async () => {
        if (selectedEntries.length === 0) return;
        setIsStartingBulk(true);
        try {
            const res = await fetch('/api/pre-consult-prep', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'bulk',
                    patientIds: selectedEntries.map((e) => e.patientId),
                    deep: bulkDeep,
                    sendEmail: bulkSendEmail,
                    label: `Selected Patients (${selectedEntries.length})`,
                }),
            });
            const data = (await res.json()) as { ok?: boolean; reason?: string; error?: string };
            if (!res.ok || !data.ok) {
                toast.error(data.error || data.reason || 'Could not start bulk prep');
            } else {
                toast.success(
                    `Started ${bulkDeep ? 'Deep' : 'Standard'} bulk prep for ${selectedEntries.length} patient(s)` +
                        (bulkSendEmail ? ' — will email digest when done.' : '.')
                );
                setSelectedMap({});
                setPollActive(true);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not start bulk prep');
        } finally {
            setIsStartingBulk(false);
        }
    };

    const handlePrepDay = async () => {
        setIsPreppingDay(true);
        try {
            const res = await fetch('/api/pre-consult-prep', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'day',
                    date: selectedDate,
                    sendEmail: false,
                }),
            });
            const data = (await res.json()) as { ok?: boolean; reason?: string; error?: string };
            if (!res.ok || !data.ok) {
                toast.error(data.error || data.reason || 'Could not start batch prep');
            } else {
                toast.success(`Background prep started for ${selectedDate}.`);
                setPollActive(true);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not start batch prep');
        } finally {
            setIsPreppingDay(false);
        }
    };

    // Deduplicate identical repeated block notes (e.g. multiple "DO NOT BOOK" slots)
    const collapsedBlocks = useMemo(() => {
        const seen = new Map<string, { label: string; firstTime: string; count: number }>();
        for (const b of blocks) {
            const key = b.raw_name.trim().toLowerCase();
            const existing = seen.get(key);
            if (existing) {
                existing.count++;
            } else {
                seen.set(key, {
                    label: b.raw_name.trim(),
                    firstTime: formatTimeHHMM(b.start_time),
                    count: 1,
                });
            }
        }
        return Array.from(seen.values());
    }, [blocks]);

    const handleSyncGenie = async () => {
        setIsSyncingGenie(true);
        try {
            const res = await syncLocalGenieExportsAction();
            if (res.tableMissing) {
                toast.error('Run supabase_migration_genie_appointments.sql in Supabase first.');
            } else if (res.error) {
                toast.error(`Genie sync failed: ${res.error}`);
            } else if (res.filesFound === 0) {
                toast.info('No new .txt or .csv exports in ~/GenieExports');
            } else {
                toast.success(
                    `Synced ${res.filesProcessed} file(s): ${res.totalUpserted} rows (${res.totalMatched} matched, ${res.totalUnmatched} unmatched, ${res.totalCancelled} cancelled)`
                );
                await onRefreshAppointments();
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Genie sync failed');
        } finally {
            setIsSyncingGenie(false);
        }
    };

    if (tableMissing) {
        return (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-amber-950 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-sm">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>Genie Calendar table not set up yet</span>
                </div>
                <p className="text-xs text-amber-900/90 leading-relaxed">
                    Run <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-[11px]">supabase_migration_genie_appointments.sql</code> in your Supabase SQL Editor, then run{' '}
                    <code className="bg-amber-100 px-1.5 py-0.5 rounded font-mono text-[11px]">bash scripts/install-genie-watcher.sh</code> or click <strong>Sync Genie</strong> in Local Mac mode.
                </p>
            </div>
        );
    }

    const activePatientCount = patientRows.filter((r) => r.status === 'active').length;

    return (
        <div className="space-y-4">
            {/* --- DATE NAVIGATION BAR --- */}
            <div className="bg-white border rounded-xl p-3 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedDate(shiftDate(selectedDate, -1))}
                            className="h-8 w-8 p-0"
                            title="Previous day"
                        >
                            <ChevronLeft className="h-4 w-4" />
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={selectedDate === todayMelbourne ? 'default' : 'outline'}
                            onClick={() => setSelectedDate(todayMelbourne)}
                            className="h-8 px-3 text-xs font-semibold"
                        >
                            Today
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedDate(shiftDate(selectedDate, 1))}
                            className="h-8 w-8 p-0"
                            title="Next day"
                        >
                            <ChevronRight className="h-4 w-4" />
                        </Button>
                        <Input
                            type="date"
                            value={selectedDate}
                            onChange={(e) => {
                                if (e.target.value) setSelectedDate(e.target.value);
                            }}
                            className="h-8 w-[150px] text-xs"
                        />
                        <span className="text-sm font-semibold text-slate-800 ml-1">
                            {formatDateHeading(selectedDate)}
                        </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            asChild
                            className="h-8 px-2.5 gap-1.5 text-xs font-medium border-violet-200 text-violet-800 hover:bg-violet-50"
                            title="Open mobile-friendly Pre-Consult Briefs reader"
                        >
                            <Link href="/prep">
                                <Brain className="h-3.5 w-3.5 text-violet-600" />
                                <span>Briefs</span>
                            </Link>
                        </Button>

                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setShowCancelled((v) => !v)}
                            className={`h-8 px-2.5 text-xs gap-1.5 ${showCancelled ? 'bg-slate-100 text-slate-900 font-semibold' : 'text-slate-600'}`}
                            title="Toggle cancelled appointments"
                        >
                            {showCancelled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                            <span>Cancelled{cancelledTotalOnDay > 0 ? ` (${cancelledTotalOnDay})` : ''}</span>
                        </Button>

                        {isLocal && (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={handlePrepDay}
                                    disabled={isPreppingDay || !linkedActivePatientIdsKey}
                                    className="h-8 px-2.5 gap-1.5 text-xs font-medium border-violet-200 text-violet-800 hover:bg-violet-50"
                                    title="Run background local Pre-Consult Prep for linked returning patients on this date"
                                >
                                    {isPreppingDay ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        <Brain className="h-3.5 w-3.5 text-violet-600" />
                                    )}
                                    <span>{isPreppingDay ? 'Starting...' : 'Prep Day'}</span>
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={handleSyncGenie}
                                    disabled={isSyncingGenie}
                                    className="h-8 px-3 gap-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                                    title="Scan ~/GenieExports for new QuickReport .txt/.csv files"
                                >
                                    <RefreshCw className={`h-3.5 w-3.5 ${isSyncingGenie ? 'animate-spin' : ''}`} />
                                    <span>{isSyncingGenie ? 'Syncing...' : 'Sync Genie'}</span>
                                </Button>
                            </>
                        )}
                    </div>
                </div>

                {/* Clickable upcoming dates pill strip */}
                {upcomingDates.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {upcomingDates.map(([isoDate, counts]) => {
                            const { dow, label } = formatPillDate(isoDate);
                            const isSelected = isoDate === selectedDate;
                            const isToday = isoDate === todayMelbourne;
                            return (
                                <button
                                    key={isoDate}
                                    type="button"
                                    onClick={() => setSelectedDate(isoDate)}
                                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs border whitespace-nowrap transition-all shrink-0 ${
                                        isSelected
                                            ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs font-semibold'
                                            : isToday
                                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200 hover:bg-indigo-100 font-medium'
                                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                                    }`}
                                >
                                    <span className={isSelected ? 'text-indigo-100' : 'text-slate-400'}>{dow}</span>
                                    <span>{label}</span>
                                    <span
                                        className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                                            isSelected ? 'bg-white/20 text-white' : 'bg-white text-slate-600 border border-slate-200'
                                        }`}
                                    >
                                        {counts.patientCount}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* --- NON-PATIENT BLOCK BANNERS (Calendar only) --- */}
            {collapsedBlocks.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {collapsedBlocks.map((b, idx) => (
                        <div
                            key={`${b.label}-${idx}`}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-[11px] text-slate-600"
                        >
                            <Info className="h-3 w-3 text-slate-400 shrink-0" />
                            <span className="font-mono text-[10px] text-slate-400">{b.firstTime}</span>
                            <span>{b.label}</span>
                            {b.count > 1 && (
                                <span className="text-[10px] text-slate-400 font-semibold">×{b.count}</span>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {/* --- LIVE BULK PREP PROGRESS BANNER --- */}
            {isLocal && batchStatus?.running && (
                <div className="rounded-xl border border-violet-200 bg-violet-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-violet-950">
                    <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="h-4 w-4 text-violet-600 animate-spin shrink-0" />
                        <span className="font-semibold">
                            Prepping {Math.min(batchStatus.completed + batchStatus.skipped_new + batchStatus.failed + 1, batchStatus.total)}/{batchStatus.total}
                        </span>
                        {batchStatus.current_patient_name && (
                            <span className="truncate text-violet-800">— {batchStatus.current_patient_name}</span>
                        )}
                        <Badge variant="outline" className="text-[10px] border-violet-300 bg-white text-violet-700">
                            {batchStatus.mode === 'deep' ? 'Deep' : 'Standard'}
                        </Badge>
                    </div>
                    <span className="text-[11px] text-violet-700 font-medium">
                        {batchStatus.completed} ready{batchStatus.skipped_new > 0 ? ` · ${batchStatus.skipped_new} new skipped` : ''}
                    </span>
                </div>
            )}

            {/* --- STICKY CROSS-DATE BULK PREP BAR --- */}
            {isLocal && selectedEntries.length > 0 && (
                <div className="sticky top-2 z-20 rounded-xl border border-violet-300 bg-white/95 backdrop-blur-xs shadow-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-wrap">
                        <Badge className="bg-violet-600 hover:bg-violet-600 text-white text-xs">
                            {selectedEntries.length} selected
                        </Badge>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={handleSelectAllOnDay}
                            className="h-7 px-2 text-xs text-violet-800 hover:bg-violet-50"
                        >
                            + Select all on day
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedMap({})}
                            className="h-7 px-2 text-xs text-slate-600 hover:bg-slate-100"
                        >
                            Clear
                        </Button>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap">
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                            <button
                                type="button"
                                onClick={() => setBulkDeep(false)}
                                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                                    !bulkDeep ? 'bg-white text-violet-800 shadow-2xs' : 'text-slate-600'
                                }`}
                                title="gemma-4-26b-a4b-qat (~35s/patient, reasoning off)"
                            >
                                Standard
                            </button>
                            <button
                                type="button"
                                onClick={() => setBulkDeep(true)}
                                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                                    bulkDeep ? 'bg-indigo-600 text-white shadow-2xs' : 'text-slate-600'
                                }`}
                                title="swift-1.5-qwen3.8-27b-splash (~3-4m/patient, reasoning on)"
                            >
                                Deep
                            </button>
                        </div>

                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                            <Switch checked={bulkSendEmail} onCheckedChange={setBulkSendEmail} />
                            <span>Email digest</span>
                        </label>

                        <Button
                            type="button"
                            size="sm"
                            disabled={isStartingBulk}
                            onClick={handleRunBulkPrep}
                            className="h-8 px-3 gap-1.5 text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white"
                        >
                            {isStartingBulk ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <Brain className="h-3.5 w-3.5" />
                            )}
                            <span>Run Bulk Prep ({selectedEntries.length})</span>
                        </Button>
                    </div>
                </div>
            )}

            {/* --- APPOINTMENT LIST --- */}
            {patientRows.length === 0 ? (
                <div className="py-12 px-6 text-center border-2 border-dashed border-slate-200 rounded-xl bg-slate-50/50 space-y-2">
                    <CalendarIcon className="h-7 w-7 text-slate-400 mx-auto" />
                    <p className="text-sm font-semibold text-slate-700">
                        No Genie patient appointments on {formatDateHeading(selectedDate)}
                    </p>
                    <p className="text-xs text-slate-500">
                        {upcomingDates.length > 0
                            ? 'Select one of the scheduled dates above or pick another date.'
                            : 'Drop a Genie QuickReport .txt file into ~/GenieExports to populate your calendar.'}
                    </p>
                </div>
            ) : (
                <div className="space-y-2">
                    <div className="flex items-center justify-between px-1 gap-2">
                        <span className="text-xs font-medium text-slate-500">
                            {activePatientCount} patient appointment{activePatientCount !== 1 ? 's' : ''}
                            {selectedDate === todayMelbourne ? ' today' : ''}
                        </span>
                        {isLocal && linkedActivePatientIdsKey && (
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={handleSelectAllOnDay}
                                className="h-6 px-2 text-[11px] text-violet-700 hover:bg-violet-50"
                            >
                                Select all linked on day
                            </Button>
                        )}
                    </div>

                    {patientRows.map((appt) => {
                        const isCancelled = appt.status !== 'active';
                        const linkedPatient = appt.canonical_patient_id
                            ? patientById.get(appt.canonical_patient_id)
                            : undefined;
                        const displayName =
                            linkedPatient?.display_name ||
                            [appt.first_name, appt.surname].filter(Boolean).join(' ').trim() ||
                            appt.raw_name;
                        const isBusy = busyAppointmentId === appt.id;
                        const isOnToday = Boolean(appt.canonical_patient_id && todayPatientIds.includes(appt.canonical_patient_id));
                        const isTodayDate = selectedDate === todayMelbourne;

                        const archiveMatch = !isCancelled && !appt.canonical_patient_id ? appt.genie_archive_match : null;

                        return (
                            <div
                                key={appt.id}
                                className={`bg-white border rounded-xl p-3.5 shadow-2xs transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                                    isCancelled
                                        ? 'opacity-60 border-dashed border-slate-300 bg-slate-50/60'
                                        : appt.canonical_patient_id
                                        ? 'border-slate-200 hover:border-indigo-200'
                                        : archiveMatch
                                        ? 'border-purple-200 bg-purple-50/40'
                                        : 'border-amber-200 bg-amber-50/30'
                                }`}
                            >
                                <div className="flex items-start gap-3 min-w-0">
                                    {isLocal && !isCancelled && appt.canonical_patient_id && (
                                        <div className="pt-1.5 shrink-0">
                                            <Checkbox
                                                checked={Boolean(selectedMap[appt.canonical_patient_id])}
                                                onCheckedChange={(checked) =>
                                                    toggleSelectPatient(appt, displayName, Boolean(checked))
                                                }
                                                aria-label={`Select ${displayName} for bulk prep`}
                                            />
                                        </div>
                                    )}
                                    <div className="flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 text-slate-700 font-mono text-xs font-semibold shrink-0 mt-0.5">
                                        <Clock className="h-3 w-3 text-slate-400" />
                                        <span>{formatTimeHHMM(appt.start_time)}</span>
                                    </div>

                                    <div className="min-w-0 space-y-1">
                                        <div className="flex flex-wrap items-center gap-2">
                                            {appt.canonical_patient_id ? (
                                                <Link
                                                    href={`/patient/${appt.canonical_patient_id}`}
                                                    className={`text-sm font-semibold text-slate-900 hover:text-indigo-700 hover:underline ${
                                                        isCancelled ? 'line-through' : ''
                                                    }`}
                                                >
                                                    {displayName}
                                                </Link>
                                            ) : (
                                                <span className={`text-sm font-semibold text-slate-900 ${isCancelled ? 'line-through' : ''}`}>
                                                    {displayName}
                                                </span>
                                            )}

                                            {isCancelled && (
                                                <Badge variant="outline" className="text-[10px] border-rose-200 text-rose-700 bg-rose-50">
                                                    Cancelled
                                                </Badge>
                                            )}
                                            {!isCancelled && !appt.canonical_patient_id && (
                                                <Badge variant="outline" className="text-[10px] border-amber-300 text-amber-800 bg-amber-100/70">
                                                    Unlinked
                                                </Badge>
                                            )}
                                            {archiveMatch && (
                                                <Badge
                                                    variant="outline"
                                                    className="text-[10px] gap-1 bg-purple-100 text-purple-800 border-purple-300"
                                                    title={`Matched Genie XML archive: ${archiveMatch.name}${archiveMatch.dob ? ` (DOB ${archiveMatch.dob})` : ''}${archiveMatch.autoLinkable ? ' — auto-links XML archive on Create' : ''}`}
                                                >
                                                    <History className="h-2.5 w-2.5" />
                                                    {archiveMatch.autoLinkable ? 'Past Patient (Genie XML)' : 'Possible Past Patient'}
                                                </Badge>
                                            )}
                                            {appt.reason && (
                                                <Badge variant="secondary" className="text-[10px] font-normal">
                                                    {appt.reason}
                                                </Badge>
                                            )}
                                        </div>

                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                                            {appt.dob && <span>DOB: {formatDob(appt.dob)}</span>}
                                            {appt.medicare_number && <span>Med: {appt.medicare_number}</span>}
                                            {appt.referring_doctor && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Stethoscope className="h-3 w-3 text-slate-400" />
                                                    Ref: {appt.referring_doctor}
                                                </span>
                                            )}
                                            {appt.usual_gp && appt.usual_gp !== appt.referring_doctor && (
                                                <span>GP: {appt.usual_gp}</span>
                                            )}
                                            {appt.mobile && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Phone className="h-3 w-3 text-slate-400" />
                                                    {appt.mobile}
                                                </span>
                                            )}
                                            {appt.email && (
                                                <span className="inline-flex items-center gap-1">
                                                    <Mail className="h-3 w-3 text-slate-400" />
                                                    {appt.email}
                                                </span>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 shrink-0 sm:justify-end">
                                    {appt.canonical_patient_id ? (
                                        <>
                                            {!isCancelled && (isLocal || Boolean(prepByPatient[appt.canonical_patient_id])) && (() => {
                                                const cachedPrep = prepByPatient[appt.canonical_patient_id];
                                                return (
                                                    <Popover>
                                                        <PopoverTrigger asChild>
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                className={`h-7 px-2 gap-1 text-[11px] font-medium ${
                                                                    cachedPrep
                                                                        ? 'border-violet-300 bg-violet-50 text-violet-800 hover:bg-violet-100'
                                                                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                                                                }`}
                                                                title={
                                                                    cachedPrep
                                                                        ? `View Pre-Consult Prep (${cachedPrep.mode})`
                                                                        : 'Open Pre-Consult Prep'
                                                                }
                                                            >
                                                                <Brain className={`h-3 w-3 ${cachedPrep ? 'text-violet-600' : 'text-slate-400'}`} />
                                                                <span>Prep</span>
                                                                {cachedPrep?.mode === 'deep' && (
                                                                    <span
                                                                        className="h-1.5 w-1.5 rounded-full bg-indigo-600"
                                                                        title="Deep Brief"
                                                                    />
                                                                )}
                                                            </Button>
                                                        </PopoverTrigger>
                                                        <PopoverContent
                                                            align="end"
                                                            className="w-[480px] max-w-[92vw] max-h-[75vh] overflow-y-auto p-0"
                                                        >
                                                            <PreConsultPrepCard
                                                                patientId={appt.canonical_patient_id}
                                                                mode="popover"
                                                                initialRecord={cachedPrep ?? null}
                                                                onRecordUpdated={(rec) =>
                                                                    setPrepByPatient((prev) => ({
                                                                        ...prev,
                                                                        [rec.patient_id]: rec,
                                                                    }))
                                                                }
                                                            />
                                                        </PopoverContent>
                                                    </Popover>
                                                );
                                            })()}
                                            {!isCancelled && (
                                                isOnToday ? (
                                                    <Badge variant="outline" className="h-7 px-2 gap-1 text-[11px] bg-indigo-50 text-indigo-700 border-indigo-200">
                                                        <Check className="h-3 w-3" />
                                                        On Today
                                                    </Badge>
                                                ) : (
                                                    <Button
                                                        type="button"
                                                        size="sm"
                                                        variant="outline"
                                                        onClick={() => onAddToTodayList(appt.canonical_patient_id!)}
                                                        className="h-7 px-2.5 gap-1 text-xs font-medium border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                                                    >
                                                        <Plus className="h-3 w-3" />
                                                        <span>Add to Today</span>
                                                    </Button>
                                                )
                                            )}
                                            <Link href={`/patient/${appt.canonical_patient_id}`}>
                                                <Button type="button" size="sm" variant="ghost" className="h-7 px-2 gap-1 text-xs text-slate-600 hover:text-indigo-700">
                                                    <ExternalLink className="h-3 w-3" />
                                                    <span>Open</span>
                                                </Button>
                                            </Link>
                                        </>
                                    ) : !isCancelled ? (
                                        <>
                                            <Button
                                                type="button"
                                                size="sm"
                                                disabled={isBusy}
                                                onClick={() => void onCreateAndLink(appt, isTodayDate)}
                                                className="h-7 px-2.5 gap-1 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white"
                                            >
                                                {isBusy ? (
                                                    <Loader2 className="h-3 w-3 animate-spin" />
                                                ) : (
                                                    <UserPlus className="h-3 w-3" />
                                                )}
                                                <span>{isTodayDate ? 'Create & Add' : 'Create Patient'}</span>
                                            </Button>
                                            <LinkPatientPopover
                                                appointment={appt}
                                                patients={patients}
                                                disabled={isBusy}
                                                onSelect={(pid) => void onLinkExisting(appt, pid, isTodayDate)}
                                            />
                                        </>
                                    ) : null}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
