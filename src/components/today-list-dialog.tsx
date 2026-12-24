'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { 
    ClipboardList, Check, Search, Trash2, Sparkles,
    UploadCloud, Loader2, UserPlus, AlertCircle, AlertTriangle, CheckCircle2, Eye
} from 'lucide-react';
import { toast } from 'sonner';
import { createPatient } from '@/app/actions';
import {
    extractHtmlTableText,
    matchScheduleEntries,
    MatchResolution,
    parseScheduleText,
    PatientMatchOption,
    SchedulePatientEntry,
} from '@/lib/schedule-parser';

interface TodayListDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    patients: PatientMatchOption[];
    selectedIds: string[];
    initialScreenshot?: File | null;
    onSaveList: (ids: string[]) => void;
}

type ParseSource = 'regex' | 'local-ocr-regex' | 'gemini-vision' | null;

export function TodayListDialog({
    open,
    onOpenChange,
    patients,
    selectedIds,
    initialScreenshot,
    onSaveList
}: TodayListDialogProps) {
    const router = useRouter();
    const [currentIds, setCurrentIds] = useState<string[]>(selectedIds);
    const [pasteArea, setPasteArea] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    
    // Schedule parsing state
    const [isParsingImage, setIsParsingImage] = useState(false);
    const [parsingStatusText, setParsingStatusText] = useState('Scanning locally with OCR + Regex ($0)...');
    const [parsedSchedule, setParsedSchedule] = useState<MatchResolution[]>([]);
    const [parseSource, setParseSource] = useState<ParseSource>(null);
    const [unparsedLines, setUnparsedLines] = useState<string[]>([]);
    const [lastScreenshotFile, setLastScreenshotFile] = useState<File | null>(null);
    const [isCreatingPatientId, setIsCreatingPatientId] = useState<string | null>(null);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const pasteTextareaRef = useRef<HTMLTextAreaElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const processedInitialScreenshot = useRef<File | null>(null);

    // Synchronize currentIds with selectedIds on open
    useEffect(() => {
        if (open) {
            setCurrentIds(selectedIds);
            setPasteArea('');
            setSearchQuery('');
            setParsedSchedule([]);
            setIsParsingImage(false);
            setParsingStatusText('Scanning locally with OCR + Regex ($0)...');
            setParseSource(null);
            setUnparsedLines([]);
            setLastScreenshotFile(null);
        }
    }, [open, selectedIds]);

    const handleOpenChange = (isOpen: boolean) => {
        if (!isOpen) {
            setPasteArea('');
            setSearchQuery('');
            setParsedSchedule([]);
            setIsParsingImage(false);
            setParseSource(null);
            setUnparsedLines([]);
            setLastScreenshotFile(null);
        }
        onOpenChange(isOpen);
    };

    const togglePatient = (id: string) => {
        setCurrentIds(prev =>
            prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
        );
    };

    const appendResolutions = useCallback((
        rawPatients: SchedulePatientEntry[],
        source: Exclude<ParseSource, null>,
        nextUnparsed: string[] = []
    ) => {
        const resolutions = matchScheduleEntries(rawPatients, patients);

        setParsedSchedule(prev => {
            const existingTexts = new Set(prev.map(p => p.entry.rawText.toLowerCase().trim()));
            const incomingFiltered = resolutions.filter(r => !existingTexts.has(r.entry.rawText.toLowerCase().trim()));
            return [...prev, ...incomingFiltered];
        });

        const exactIds = resolutions
            .filter(r => r.status === 'exact' && r.selectedPatientId)
            .map(r => r.selectedPatientId as string);

        if (exactIds.length > 0) {
            setCurrentIds(prev => Array.from(new Set([...prev, ...exactIds])));
        }

        setParseSource(source);
        setUnparsedLines(nextUnparsed);

        const exactCount = resolutions.filter(r => r.status === 'exact').length;
        const ambiguousCount = resolutions.filter(r => r.status === 'ambiguous').length;
        const conflictCount = resolutions.filter(r => r.status === 'conflict').length;
        const newCount = resolutions.filter(r => r.status === 'new').length;

        const parts = [`${exactCount} matched`, `${ambiguousCount} similar`];
        if (conflictCount > 0) parts.push(`${conflictCount} conflict`);
        parts.push(`${newCount} new`);
        if (nextUnparsed.length > 0) parts.push(`${nextUnparsed.length} unparsed`);

        const sourceLabel =
            source === 'regex'
                ? 'Regex ($0)'
                : source === 'local-ocr-regex'
                ? 'Local OCR + Regex ($0)'
                : 'Gemini Vision';

        toast.success(`${sourceLabel}: ${rawPatients.length} patient(s) (${parts.join(', ')})`);
    }, [patients]);

    // Deterministic regex parsing for pasted text
    const parsePastedText = useCallback((textToParse: string): boolean => {
        if (!textToParse.trim()) {
            toast.error('Please paste some patient names or schedule rows');
            return false;
        }

        const parsed = parseScheduleText(textToParse);
        if (parsed.entries.length === 0) {
            setUnparsedLines(parsed.unparsedLines);
            toast.error('No structured patient names detected. Check formatting or upload a screenshot.');
            return false;
        }

        appendResolutions(parsed.entries, 'regex', parsed.unparsedLines);
        setPasteArea('');
        return true;
    }, [appendResolutions]);

    const handleAutoMatch = () => {
        parsePastedText(pasteArea);
    };

    // Fallback: Send image to Gemini Vision endpoint only when regex/local OCR cannot parse it
    const processScreenshotWithVision = useCallback(async (file: File) => {
        if (!file.type.startsWith('image/')) {
            toast.error('Please paste or upload an image file (PNG, JPG, WebP)');
            return;
        }

        setIsParsingImage(true);
        setParsingStatusText("Regex couldn't parse screenshot — falling back to Gemini Vision...");
        try {
            const formData = new FormData();
            formData.append('image', file);

            const res = await fetch('/api/schedule-intake', {
                method: 'POST',
                body: formData
            });

            if (!res.ok) {
                const err = await res.json().catch(() => ({ error: 'Failed to read image' }));
                throw new Error(err.error || `HTTP ${res.status}`);
            }

            const data = await res.json();
            const rawPatients: SchedulePatientEntry[] = data.patients || [];

            if (rawPatients.length === 0) {
                toast.warning('No patient appointments detected in this screenshot.');
                return;
            }

            appendResolutions(rawPatients, 'gemini-vision', []);
        } catch (err: unknown) {
            console.error('Schedule parse error:', err);
            const message = err instanceof Error ? err.message : 'Failed to parse screenshot';
            toast.error(message);
        } finally {
            setIsParsingImage(false);
        }
    }, [appendResolutions]);

    // Local OCR + Regex first, Gemini Vision fallback only when needed
    const processScreenshot = useCallback(async (file: File) => {
        if (!file.type.startsWith('image/')) {
            toast.error('Please paste or upload an image file (PNG, JPG, WebP)');
            return;
        }

        setLastScreenshotFile(file);
        setIsParsingImage(true);
        setParsingStatusText('Scanning locally with OCR + Regex ($0)...');

        try {
            const { createWorker } = await import('tesseract.js');
            const worker = await createWorker('eng');
            let ocrText = '';
            try {
                const ret = await worker.recognize(file);
                ocrText = ret.data?.text || '';
            } finally {
                await worker.terminate();
            }

            const parsed = parseScheduleText(ocrText);
            if (parsed.entries.length > 0 && parsed.confidence === 'high') {
                appendResolutions(parsed.entries, 'local-ocr-regex', parsed.unparsedLines);
                setIsParsingImage(false);
                return;
            }
        } catch (ocrError) {
            console.warn('Local OCR failed, falling back to Gemini Vision:', ocrError);
        }

        await processScreenshotWithVision(file);
    }, [appendResolutions, processScreenshotWithVision]);

    useEffect(() => {
        if (!open || !initialScreenshot || processedInitialScreenshot.current === initialScreenshot) return;
        processedInitialScreenshot.current = initialScreenshot;
        void processScreenshot(initialScreenshot);
    }, [open, initialScreenshot, processScreenshot]);

    // Smart clipboard paste: prefer structured text (regex $0) over image (Vision)
    useEffect(() => {
        const handlePaste = (e: ClipboardEvent) => {
            if (!open) return;

            const activeEl = document.activeElement;
            if (searchInputRef.current && activeEl === searchInputRef.current) {
                return;
            }

            const clipboardData = e.clipboardData;
            if (!clipboardData) return;

            const plainText = clipboardData.getData('text/plain') || '';
            const htmlText = clipboardData.getData('text/html') || '';
            const hasText = Boolean(plainText.trim() || htmlText.trim());

            const items = clipboardData.items;
            let imageFile: File | null = null;
            if (items) {
                for (let i = 0; i < items.length; i++) {
                    if (items[i].type.startsWith('image/')) {
                        const file = items[i].getAsFile();
                        if (file) {
                            imageFile = file;
                            break;
                        }
                    }
                }
            }

            // Inside textarea: let native paste insert text (ignore accompanying screenshot image)
            if (pasteTextareaRef.current && activeEl === pasteTextareaRef.current) {
                if (!hasText && imageFile) {
                    e.preventDefault();
                    processScreenshot(imageFile);
                }
                return;
            }

            // Outside text inputs: prefer plain/HTML text via regex ($0) before image OCR/Vision
            if (hasText) {
                const textResult = plainText.trim() ? parseScheduleText(plainText) : null;
                if (textResult && textResult.entries.length > 0) {
                    e.preventDefault();
                    appendResolutions(textResult.entries, 'regex', textResult.unparsedLines);
                    return;
                }

                if (htmlText.trim()) {
                    const extractedHtml = extractHtmlTableText(htmlText);
                    const htmlResult = extractedHtml ? parseScheduleText(extractedHtml) : null;
                    if (htmlResult && htmlResult.entries.length > 0) {
                        e.preventDefault();
                        appendResolutions(htmlResult.entries, 'regex', htmlResult.unparsedLines);
                        return;
                    }
                }

                if (imageFile) {
                    e.preventDefault();
                    processScreenshot(imageFile);
                    return;
                }

                e.preventDefault();
                setPasteArea(plainText || extractHtmlTableText(htmlText));
                toast.info('Pasted text into schedule box — click "Parse & Match Text List ($0)" to inspect.');
                return;
            }

            if (imageFile) {
                e.preventDefault();
                processScreenshot(imageFile);
            }
        };

        window.addEventListener('paste', handlePaste);
        return () => window.removeEventListener('paste', handlePaste);
    }, [open, appendResolutions, processScreenshot]);

    // Handle creating a new patient from schedule row
    const handleCreateNewPatient = async (index: number) => {
        const item = parsedSchedule[index];
        if (!item) return;

        const nameToCreate = item.entry.fullDisplayName || `${item.entry.firstName} ${item.entry.surname}`.trim();
        setIsCreatingPatientId(nameToCreate);

        try {
            const { id } = await createPatient(nameToCreate, {
                date_of_birth: item.entry.identifiers?.dob ?? null,
                medicare_number: item.entry.identifiers?.medicare ?? null,
            });
            toast.success(`Created patient "${nameToCreate}"`);

            // Add newly created patient to selected IDs
            setCurrentIds(prev => Array.from(new Set([...prev.filter(existingId => existingId !== item.selectedPatientId), id])));

            // Update row in parsedSchedule
            setParsedSchedule(prev => {
                const next = [...prev];
                next[index] = {
                    ...next[index],
                    status: 'exact',
                    candidates: [{
                        id,
                        display_name: nameToCreate,
                        normalized_name: nameToCreate,
                        date_of_birth: item.entry.identifiers?.dob ?? null,
                        medicare_number: item.entry.identifiers?.medicare ?? null,
                    }],
                    selectedPatientId: id,
                    conflictReason: undefined,
                };
                return next;
            });
            router.refresh();
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : 'Failed to create patient';
            toast.error(message);
        } finally {
            setIsCreatingPatientId(null);
        }
    };

    // Handle resolving an ambiguous or conflict candidate selection
    const handleSelectAmbiguousCandidate = (index: number, patientId: string) => {
        const prevSelected = parsedSchedule[index]?.selectedPatientId;

        if (prevSelected) {
            setCurrentIds(prev => prev.filter(id => id !== prevSelected));
        }

        if (patientId) {
            setCurrentIds(prev => Array.from(new Set([...prev, patientId])));
        }

        setParsedSchedule(prev => {
            const next = [...prev];
            next[index] = {
                ...next[index],
                selectedPatientId: patientId || null
            };
            return next;
        });
    };

    const handleSave = () => {
        onSaveList(currentIds);
        onOpenChange(false);
        toast.success(`Today's list updated with ${currentIds.length} patient(s)`);
    };

    const handleClear = () => {
        if (confirm("Clear all patients from today's list?")) {
            setCurrentIds([]);
            onSaveList([]);
            onOpenChange(false);
            toast.info("Today's list cleared");
        }
    };

    const filteredPatients = patients.filter(p => {
        if (!searchQuery) return true;
        const q = searchQuery.toLowerCase();
        return p.display_name.toLowerCase().includes(q) || p.normalized_name.toLowerCase().includes(q);
    });

    const parseSourceBadge =
        parseSource === 'regex'
            ? { label: 'Regex • $0', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
            : parseSource === 'local-ocr-regex'
            ? { label: 'Local OCR + Regex • $0', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' }
            : parseSource === 'gemini-vision'
            ? { label: 'Gemini Vision', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' }
            : null;

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent className="sm:max-w-2xl max-h-[90vh] flex flex-col p-6">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2 text-xl font-bold">
                        <ClipboardList className="h-5 w-5 text-indigo-600" />
                        Set Up Today&apos;s Scope &amp; Consulting List
                    </DialogTitle>
                    <DialogDescription>
                        Paste copied schedule text (instant Regex, $0), paste/upload a screenshot (Local OCR first, Vision fallback), or search patients.
                    </DialogDescription>
                </DialogHeader>

                <div className="flex-1 overflow-y-auto space-y-4 py-1">
                    {/* Method 1 (Primary $0): Paste Text Schedule */}
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                        <div className="flex items-center justify-between">
                            <Label className="text-xs font-bold text-slate-700 uppercase tracking-wide flex items-center gap-1.5">
                                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                                Paste Schedule Text (Instant Regex — $0)
                            </Label>
                            <span className="text-[11px] text-slate-500">Names, times, DOB, Medicare, UR, tables</span>
                        </div>
                        <Textarea
                            ref={pasteTextareaRef}
                            placeholder={"e.g.\n09:00 WHITE, Christopher DOB: 12/04/1965 $245 rv\nJennifer BROWN 2123 45678 1/2\nSmith, John"}
                            value={pasteArea}
                            onChange={(e) => setPasteArea(e.target.value)}
                            rows={3}
                            className="bg-white text-xs font-mono resize-none h-20"
                        />
                        <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={handleAutoMatch}
                            className="w-full text-xs font-semibold gap-1.5 h-7 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 border border-emerald-200"
                        >
                            <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                            Parse &amp; Match Text List ($0)
                        </Button>
                    </div>

                    {/* Method 2: Screenshot Dropzone / Paste (Local OCR + Regex first, Vision fallback) */}
                    <div 
                        onClick={() => fileInputRef.current?.click()}
                        className="relative p-3 border-2 border-dashed border-indigo-200 hover:border-indigo-400 bg-indigo-50/40 hover:bg-indigo-50/70 rounded-xl cursor-pointer transition-all text-center group"
                    >
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) processScreenshot(file);
                                e.target.value = '';
                            }}
                        />

                        {isParsingImage ? (
                            <div className="py-2 flex items-center justify-center gap-2 text-xs font-semibold text-indigo-700">
                                <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                                <span>{parsingStatusText}</span>
                            </div>
                        ) : (
                            <div className="flex items-center justify-center gap-3">
                                <div className="p-2 rounded-lg bg-indigo-100 text-indigo-700 group-hover:scale-105 transition-transform">
                                    <UploadCloud className="h-4 w-4" />
                                </div>
                                <div className="text-left">
                                    <p className="text-xs font-bold text-slate-800">
                                        Paste Schedule Screenshot (Cmd + V) or Click to Upload
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                        Local OCR + Regex first ($0) — Gemini Vision fallback only if unreadable
                                    </p>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Unparsed Lines Warning */}
                    {unparsedLines.length > 0 && (
                        <div className="border border-amber-300 bg-amber-50 rounded-xl p-2.5 text-xs text-amber-900 space-y-1">
                            <div className="flex items-center justify-between font-semibold">
                                <span className="flex items-center gap-1.5">
                                    <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                                    {unparsedLines.length} line(s) could not be parsed cleanly:
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setUnparsedLines([])}
                                    className="text-[11px] text-amber-700 hover:underline"
                                >
                                    Dismiss
                                </button>
                            </div>
                            <ul className="list-disc pl-5 font-mono text-[11px] text-amber-800 max-h-20 overflow-y-auto">
                                {unparsedLines.map((line, i) => (
                                    <li key={i} className="truncate">{line}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Parsed Schedule Review Table */}
                    {parsedSchedule.length > 0 && (
                        <div className="border border-indigo-200 rounded-xl p-3 bg-white space-y-2 shadow-2xs">
                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2">
                                    <Label className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                                        <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                                        <span>Parsed Schedule Review ({parsedSchedule.length} patients)</span>
                                    </Label>
                                    {parseSourceBadge && (
                                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${parseSourceBadge.cls}`}>
                                            {parseSourceBadge.label}
                                        </span>
                                    )}
                                </div>

                                <div className="flex items-center gap-2">
                                    {parseSource === 'local-ocr-regex' && lastScreenshotFile && (
                                        <button
                                            type="button"
                                            disabled={isParsingImage}
                                            onClick={() => processScreenshotWithVision(lastScreenshotFile)}
                                            className="text-[11px] font-medium text-indigo-600 hover:text-indigo-800 flex items-center gap-1 disabled:opacity-50"
                                        >
                                            <Eye className="h-3 w-3" />
                                            Re-scan with Gemini Vision
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setParsedSchedule([]);
                                            setParseSource(null);
                                        }}
                                        className="text-[11px] text-slate-400 hover:text-slate-600"
                                    >
                                        Dismiss
                                    </button>
                                </div>
                            </div>

                            <ScrollArea className="max-h-56">
                                <div className="space-y-1.5 pr-2">
                                    {parsedSchedule.map((item, idx) => {
                                        const isSelected = item.selectedPatientId ? currentIds.includes(item.selectedPatientId) : false;
                                        const ids = item.entry.identifiers;

                                        return (
                                            <div 
                                                key={idx}
                                                className={`p-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                                                    item.status === 'exact' 
                                                        ? 'bg-emerald-50/50 border-emerald-200'
                                                        : item.status === 'conflict'
                                                        ? 'bg-orange-50/70 border-orange-300'
                                                        : item.status === 'ambiguous'
                                                        ? 'bg-amber-50/50 border-amber-200'
                                                        : 'bg-rose-50/50 border-rose-200'
                                                }`}
                                            >
                                                {/* Patient info from schedule */}
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex items-center gap-1.5 flex-wrap">
                                                        {item.entry.appointmentTime && (
                                                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                                                {item.entry.appointmentTime}
                                                            </span>
                                                        )}
                                                        <span className="font-semibold text-slate-900 truncate">
                                                            {item.entry.fullDisplayName}
                                                        </span>
                                                        {ids?.dob && (
                                                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200">
                                                                DOB: {ids.dob}
                                                            </span>
                                                        )}
                                                        {ids?.medicare && (
                                                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200">
                                                                Med: {ids.medicare}
                                                            </span>
                                                        )}
                                                        {ids?.urn && (
                                                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white text-slate-600 border border-slate-200">
                                                                UR: {ids.urn}
                                                            </span>
                                                        )}
                                                        {item.entry.notes && (
                                                            <span className="text-[10px] text-slate-500 font-mono truncate">
                                                                [{item.entry.notes}]
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Status text */}
                                                    <div className="text-[11px] mt-0.5">
                                                        {item.status === 'exact' && (
                                                            <span className="text-emerald-700 flex items-center gap-1 font-medium">
                                                                <CheckCircle2 className="h-3 w-3" />
                                                                Matched to {item.candidates[0]?.display_name || 'record'}
                                                                {item.matchReason ? ` (${item.matchReason})` : ''}
                                                            </span>
                                                        )}
                                                        {item.status === 'conflict' && (
                                                            <span className="text-orange-800 flex items-center gap-1 font-semibold">
                                                                <AlertTriangle className="h-3 w-3 text-orange-600 flex-shrink-0" />
                                                                Identifier conflict — {item.conflictReason || 'verify before selecting'}
                                                            </span>
                                                        )}
                                                        {item.status === 'ambiguous' && (
                                                            <span className="text-amber-800 flex items-center gap-1 font-medium">
                                                                <AlertCircle className="h-3 w-3 text-amber-600" />
                                                                {item.candidates.length} similar patients found - choose one or create a new patient:
                                                            </span>
                                                        )}
                                                        {item.status === 'new' && (
                                                            <span className="text-rose-700 flex items-center gap-1 font-medium">
                                                                <UserPlus className="h-3 w-3 text-rose-600" />
                                                                New patient (not in database)
                                                            </span>
                                                        )}
                                                    </div>

                                                    {/* Ambiguous or Conflict Dropdown Picker */}
                                                    {(item.status === 'ambiguous' || item.status === 'conflict') && (
                                                        <div className="mt-1.5">
                                                            <select
                                                                value={item.selectedPatientId || ''}
                                                                onChange={(e) => handleSelectAmbiguousCandidate(idx, e.target.value)}
                                                                className={`w-full text-xs bg-white border rounded-md p-1 font-medium text-slate-800 focus:outline-hidden ${
                                                                    item.status === 'conflict' ? 'border-orange-300' : 'border-amber-300'
                                                                }`}
                                                            >
                                                                <option value="">-- Choose patient --</option>
                                                                {item.candidates.map(c => (
                                                                    <option key={c.id} value={c.id}>
                                                                        {c.display_name}
                                                                        {c.date_of_birth ? ` (DOB: ${c.date_of_birth})` : ''}
                                                                        {c.referring_doctor ? ` [Ref: ${c.referring_doctor}]` : ''}
                                                                    </option>
                                                                ))}
                                                            </select>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Action Column */}
                                                <div className="flex items-center gap-1.5 flex-shrink-0">
                                                    {(item.status === 'new' || item.status === 'ambiguous' || item.status === 'conflict') && (
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            disabled={isCreatingPatientId !== null}
                                                            onClick={() => handleCreateNewPatient(idx)}
                                                            className="h-7 px-2.5 text-[11px] font-semibold bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50 gap-1 rounded-md"
                                                        >
                                                            {isCreatingPatientId === item.entry.fullDisplayName ? (
                                                                <Loader2 className="h-3 w-3 animate-spin" />
                                                            ) : (
                                                                <UserPlus className="h-3 w-3" />
                                                            )}
                                                            <span>Create Patient</span>
                                                        </Button>
                                                    )}

                                                    {item.selectedPatientId && (
                                                        <Checkbox
                                                            checked={isSelected}
                                                            onCheckedChange={() => togglePatient(item.selectedPatientId!)}
                                                            className="data-[state=checked]:bg-indigo-600"
                                                        />
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </ScrollArea>
                        </div>
                    )}

                    {/* Method 3: Manual Search & Check */}
                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <Label className="text-xs font-bold text-slate-700 uppercase tracking-wide">
                                Patient Directory ({currentIds.length} Selected)
                            </Label>
                            {currentIds.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setCurrentIds([])}
                                    className="text-[11px] text-red-600 hover:underline font-medium"
                                >
                                    Deselect All
                                </button>
                            )}
                        </div>

                        <div className="relative">
                            <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                            <Input
                                ref={searchInputRef}
                                placeholder="Filter directory by name..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="pl-8 h-8 text-xs"
                            />
                        </div>

                        <ScrollArea className="h-44 border rounded-xl bg-white p-2">
                            <div className="space-y-1">
                                {filteredPatients.map(patient => {
                                    const isSelected = currentIds.includes(patient.id);
                                    return (
                                        <div
                                            key={patient.id}
                                            onClick={() => togglePatient(patient.id)}
                                            className={`flex items-center justify-between p-2 rounded-lg cursor-pointer transition-colors text-xs select-none ${
                                                isSelected ? 'bg-indigo-50/80 text-indigo-950 font-medium' : 'hover:bg-slate-50 text-slate-800'
                                            }`}
                                        >
                                            <div className="flex items-center gap-2 flex-1 min-w-0">
                                                <Checkbox
                                                    id={`today-p-${patient.id}`}
                                                    checked={isSelected}
                                                    onCheckedChange={() => togglePatient(patient.id)}
                                                    onClick={(e) => e.stopPropagation()}
                                                />
                                                <span className="truncate">{patient.display_name}</span>
                                                {patient.date_of_birth && (
                                                    <span className="text-[10px] text-slate-400 font-mono truncate">
                                                        {patient.date_of_birth}
                                                    </span>
                                                )}
                                                {patient.referring_doctor && (
                                                    <span className="text-[10px] text-slate-400 truncate">
                                                        (Ref: {patient.referring_doctor})
                                                    </span>
                                                )}
                                            </div>
                                            {isSelected && (
                                                <Check className="h-3.5 w-3.5 text-indigo-600 flex-shrink-0" />
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </ScrollArea>
                    </div>
                </div>

                <DialogFooter className="flex items-center justify-between border-t pt-3">
                    {selectedIds.length > 0 ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={handleClear}
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 text-xs gap-1.5"
                        >
                            <Trash2 className="h-4 w-4" />
                            Clear List
                        </Button>
                    ) : <div />}

                    <div className="flex items-center gap-2">
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenChange(false)}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            onClick={handleSave}
                            className="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs px-4"
                        >
                            Save List ({currentIds.length})
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
