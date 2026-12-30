'use client';

import { useState, useEffect, useRef, useTransition } from 'react';
import { useDebounce } from 'use-debounce';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import { Plus, Loader2, UserPlus, History, CalendarDays, X } from 'lucide-react';
import { createPatient } from '@/app/actions';
import {
    createAndLinkGeniePatientAction,
    searchCreatePatientSuggestionsAction,
    type CreatePatientCalendarSuggestion,
    type CreatePatientXmlSuggestion,
} from '@/app/actions/genie-schedule';
import { parseGenieDate } from '@/lib/genie/quickreport-parser';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';

function formatShortAuDate(isoOrRaw: string | null | undefined): string {
    if (!isoOrRaw) return '';
    const m = isoOrRaw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return isoOrRaw;
}

export function AddPatientDialog() {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [debouncedName] = useDebounce(name, 250);
    const [isPending, startTransition] = useTransition();
    const [isSearching, setIsSearching] = useState(false);
    const [xmlMatches, setXmlMatches] = useState<CreatePatientXmlSuggestion[]>([]);
    const [calendarMatches, setCalendarMatches] = useState<CreatePatientCalendarSuggestion[]>([]);
    const [selectedArchive, setSelectedArchive] = useState<CreatePatientXmlSuggestion | null>(null);
    const [creatingCalId, setCreatingCalId] = useState<string | null>(null);
    const reqCounterRef = useRef(0);
    const router = useRouter();

    const resetState = () => {
        setName('');
        setXmlMatches([]);
        setCalendarMatches([]);
        setSelectedArchive(null);
        setCreatingCalId(null);
        setIsSearching(false);
    };

    const handleOpenChange = (nextOpen: boolean) => {
        setOpen(nextOpen);
        if (!nextOpen) {
            resetState();
        }
    };

    useEffect(() => {
        if (!open) return;
        const query = debouncedName.trim();
        if (query.length < 2) {
            setXmlMatches([]);
            setCalendarMatches([]);
            setIsSearching(false);
            return;
        }

        const currentReq = ++reqCounterRef.current;
        setIsSearching(true);
        searchCreatePatientSuggestionsAction(query)
            .then((res) => {
                if (reqCounterRef.current !== currentReq) return;
                setXmlMatches(res.xmlMatches);
                setCalendarMatches(res.calendarMatches);
            })
            .catch(() => {
                if (reqCounterRef.current !== currentReq) return;
                setXmlMatches([]);
                setCalendarMatches([]);
            })
            .finally(() => {
                if (reqCounterRef.current === currentReq) {
                    setIsSearching(false);
                }
            });
    }, [open, debouncedName]);

    const handleCreate = () => {
        if (!name.trim()) {
            toast.error('Please enter a patient name');
            return;
        }

        startTransition(async () => {
            try {
                const metadata = selectedArchive
                    ? {
                        date_of_birth: parseGenieDate(selectedArchive.dob),
                        genie_file_id: selectedArchive.filePath,
                    }
                    : undefined;
                const result = await createPatient(name.trim(), metadata);
                const extras: string[] = [];
                if (result.linkedArchive) extras.push('linked Genie XML archive');
                if (result.linkedAppointmentsCount && result.linkedAppointmentsCount > 0) {
                    extras.push(
                        `linked ${result.linkedAppointmentsCount} Calendar appt${result.linkedAppointmentsCount !== 1 ? 's' : ''}`
                    );
                }
                toast.success(
                    `Patient "${name.trim()}" created` +
                    (extras.length > 0 ? ` (${extras.join(', ')})` : '')
                );
                handleOpenChange(false);
                router.push(`/patient/${result.id}`);
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : String(e);
                toast.error(`Failed: ${msg}`);
            }
        });
    };

    const handleCreateFromCalendar = async (item: CreatePatientCalendarSuggestion) => {
        setCreatingCalId(item.appointmentId);
        try {
            const res = await createAndLinkGeniePatientAction(item.appointmentId);
            if (!res.success || !res.patient) {
                toast.error(res.error || 'Failed to create patient');
                return;
            }
            const extras: string[] = [];
            if (res.linkedCount && res.linkedCount > 0) {
                extras.push(`${res.linkedCount} appt${res.linkedCount !== 1 ? 's' : ''}`);
            }
            if (res.linkedArchive) extras.push('Genie XML archive');
            toast.success(
                `Created & linked ${res.patient.display_name}` +
                (extras.length > 0 ? ` (${extras.join(' + ')})` : '')
            );
            handleOpenChange(false);
            router.push(`/patient/${res.patient.id}`);
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            toast.error(`Failed: ${msg}`);
        } finally {
            setCreatingCalId(null);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && !isPending && !creatingCalId && name.trim()) {
            handleCreate();
        }
    };

    const hasSuggestions = calendarMatches.length > 0 || xmlMatches.length > 0;

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                <Button size="icon" variant="outline" title="Add New Patient">
                    <Plus className="h-4 w-4" />
                </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[460px]">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        <UserPlus className="h-5 w-5 text-blue-500" />
                        Add New Patient
                    </DialogTitle>
                    <DialogDescription>
                        Create a new patient record. Matches against your Genie Calendar and XML archive appear as you type.
                    </DialogDescription>
                </DialogHeader>
                <div className="py-3 space-y-3">
                    <div>
                        <Label htmlFor="patientName">Patient Name</Label>
                        <div className="relative mt-2">
                            <Input
                                id="patientName"
                                value={name}
                                onChange={(e) => {
                                    setName(e.target.value);
                                    if (selectedArchive && e.target.value.trim() !== selectedArchive.name.trim()) {
                                        setSelectedArchive(null);
                                    }
                                }}
                                onKeyDown={handleKeyDown}
                                placeholder="e.g. John Smith"
                                className="pr-8"
                                autoFocus
                            />
                            {isSearching && (
                                <Loader2 className="h-3.5 w-3.5 animate-spin text-slate-400 absolute right-2.5 top-3" />
                            )}
                        </div>
                    </div>

                    {selectedArchive && (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-purple-300 bg-purple-50 px-2.5 py-1.5 text-xs text-purple-900">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <History className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                                <span className="truncate">
                                    Linking Genie XML: <strong>{selectedArchive.name}</strong>
                                    {selectedArchive.dob ? ` (DOB ${formatShortAuDate(selectedArchive.dob)})` : ''}
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedArchive(null)}
                                className="text-purple-600 hover:text-purple-900 shrink-0"
                                aria-label="Clear XML archive link"
                            >
                                <X className="h-3.5 w-3.5" />
                            </button>
                        </div>
                    )}

                    {hasSuggestions && (
                        <div className="space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
                            {calendarMatches.length > 0 && (
                                <div className="space-y-1">
                                    <div className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1">
                                        <CalendarDays className="h-3 w-3 text-emerald-600" />
                                        Upcoming Genie Calendar (unlinked)
                                    </div>
                                    <div className="space-y-1">
                                        {calendarMatches.map((item) => (
                                            <div
                                                key={item.appointmentId}
                                                className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 px-2.5 py-1.5"
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        <span className="text-xs font-semibold text-slate-900 truncate">
                                                            {item.displayName}
                                                        </span>
                                                        {item.hasArchiveMatch && (
                                                            <Badge variant="outline" className="text-[9px] h-4 px-1 bg-purple-100 text-purple-800 border-purple-300">
                                                                XML
                                                            </Badge>
                                                        )}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500 truncate">
                                                        {item.dob ? `DOB ${formatShortAuDate(item.dob)} · ` : ''}
                                                        Next: {formatShortAuDate(item.appointmentDate)}
                                                        {item.referringDoctor ? ` · Ref: ${item.referringDoctor}` : ''}
                                                    </div>
                                                </div>
                                                <Button
                                                    type="button"
                                                    size="sm"
                                                    disabled={creatingCalId !== null || isPending}
                                                    onClick={() => void handleCreateFromCalendar(item)}
                                                    className="h-7 px-2.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
                                                >
                                                    {creatingCalId === item.appointmentId ? (
                                                        <Loader2 className="h-3 w-3 animate-spin" />
                                                    ) : (
                                                        'Create & Link'
                                                    )}
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {xmlMatches.length > 0 && (
                                <div className="space-y-1">
                                    <div className="text-[11px] font-semibold text-purple-800 flex items-center gap-1">
                                        <History className="h-3 w-3 text-purple-600" />
                                        Past Genie XML Archive
                                    </div>
                                    <div className="space-y-1">
                                        {xmlMatches.map((item) => {
                                            const isSelected = selectedArchive?.filePath === item.filePath;
                                            return (
                                                <button
                                                    key={item.filePath}
                                                    type="button"
                                                    onClick={() => {
                                                        setSelectedArchive(item);
                                                        setName(item.name);
                                                    }}
                                                    className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors ${
                                                        isSelected
                                                            ? 'border-purple-400 bg-purple-100/80'
                                                            : 'border-purple-200 bg-purple-50/50 hover:bg-purple-100/60'
                                                    }`}
                                                >
                                                    <div className="text-xs font-semibold text-slate-900 truncate">
                                                        {item.name}
                                                    </div>
                                                    <div className="text-[10px] text-purple-800/80 flex items-center gap-2">
                                                        {item.dob && <span>DOB {formatShortAuDate(item.dob)}</span>}
                                                        {item.suburb && <span>{item.suburb}</span>}
                                                    </div>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
                <DialogFooter>
                    <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={isPending || creatingCalId !== null}>
                        Cancel
                    </Button>
                    <Button onClick={handleCreate} disabled={isPending || creatingCalId !== null || !name.trim()}>
                        {isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {isPending ? 'Creating...' : 'Create Patient'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
