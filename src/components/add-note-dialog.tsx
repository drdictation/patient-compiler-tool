'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    DialogTrigger,
} from "@/components/ui/dialog";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Plus, FileText, Mail, Loader2, Scan, Mic, Square, Pause, Play, Trash2, AlertTriangle } from 'lucide-react';
import { createManualNote } from '@/app/actions';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { getMelbourneDate } from '@/lib/date-time';
import { useResilientRecorder } from '@/lib/audio/use-resilient-recorder';

interface AddNoteDialogProps {
    patientId: string;
    asMobileButton?: boolean;
}

function formatDuration(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function AddNoteDialog({ patientId, asMobileButton = false }: AddNoteDialogProps) {
    const [open, setOpen] = useState(false);
    const [noteType, setNoteType] = useState<'INTERNAL_NOTE' | 'REFERRER_LETTER'>('INTERNAL_NOTE');
    const [date, setDate] = useState(getMelbourneDate);
    const [content, setContent] = useState('');
    const [isPending, startTransition] = useTransition();
    const router = useRouter();

    const [isOcrPending, setIsOcrPending] = useState(false);

    const recorder = useResilientRecorder({
        patientId,
        patientName: '',
        mode: 'dictation',
        noteType,
    });

    const isDictating = recorder.status === 'recording';
    const isPaused = recorder.status === 'paused';
    const isTranscribing = recorder.status === 'transcribing';
    const isBusy = isPending || isOcrPending || isTranscribing;

    const handleOpenChange = (nextOpen: boolean) => {
        if (!nextOpen && recorder.status === 'recording') {
            recorder.pause('Recording paused when dialog closed. Audio saved.');
        }
        setOpen(nextOpen);
    };

    const handleStartDictation = async () => {
        try {
            await recorder.start();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Permission denied';
            toast.error(`Microphone error: ${msg}`);
        }
    };

    const handleResumeDictation = async () => {
        try {
            await recorder.resume();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Permission denied';
            toast.error(`Microphone error: ${msg}`);
        }
    };

    const handleStopAndInsert = async () => {
        try {
            const text = await recorder.finishAndTranscribe();
            if (text) {
                setContent((prev) => (prev.trimEnd() ? `${prev.trimEnd()}\n\n${text}` : text));
                toast.success('Dictation inserted');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Transcription failed';
            toast.error(msg);
        }
    };

    const processImage = async (file: File) => {
        setIsOcrPending(true);
        const toastId = toast.loading('Extracting text locally on your Mac...');
        try {
            const { createWorker } = await import('tesseract.js');
            const worker = await createWorker('eng');
            const ret = await worker.recognize(file);
            const extractedText = ret.data.text;
            await worker.terminate();

            if (!extractedText || !extractedText.trim()) {
                toast.error('No text found in image', { id: toastId });
                setIsOcrPending(false);
                return;
            }

            toast.loading('Analyzing clinical details with Gemini...', { id: toastId });

            // Call our clinical-brief API
            const response = await fetch('/api/clinical-brief', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: extractedText }),
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Clinical brief failed');

            const clinicalBrief = data.brief;

            // Auto populate text area
            setContent(prev => {
                const briefHeader = `Brief: ${clinicalBrief}\n\n`;
                const divider = `--- Local OCR Transcript ---\n`;
                const existing = prev ? `\n\n${prev}` : '';
                return `${briefHeader}${divider}${extractedText}${existing}`;
            });

            toast.success('Clinical note generated successfully!', { id: toastId });
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : 'Unknown error';
            console.error('OCR Error:', e);
            toast.error(`Local OCR Failed: ${msg}`, { id: toastId });
        } finally {
            setIsOcrPending(false);
        }
    };

    const handlePaste = async (e: React.ClipboardEvent) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type.indexOf('image') !== -1) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    await processImage(file);
                }
            }
        }
    };

    const handleSave = () => {
        if (!content.trim()) {
            toast.error('Please enter some content');
            return;
        }

        startTransition(async () => {
            try {
                await createManualNote(patientId, date, noteType, content.trim());
                toast.success('Note created successfully');
                setOpen(false);
                setContent('');
                setNoteType('INTERNAL_NOTE');
                setDate(getMelbourneDate());
                router.refresh();
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : 'Unknown error';
                toast.error(`Failed: ${msg}`);
            }
        });
    };

    const triggerButton = asMobileButton ? (
        <Button variant="ghost" size="sm" className="flex-col h-auto py-2 px-3 gap-1">
            <div className="relative">
                <Mic className="h-5 w-5 text-slate-800" />
            </div>
            <span className="text-[10px] font-medium">Dictate / Note</span>
        </Button>
    ) : (
        <Button size="sm" className="gap-2">
            <Plus className="h-4 w-4" />
            Add Note
        </Button>
    );

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogTrigger asChild>
                {triggerButton}
            </DialogTrigger>
            <DialogContent className="sm:max-w-[600px] max-h-[90vh] flex flex-col p-4 sm:p-6">
                <DialogHeader>
                    <DialogTitle>Create New Note</DialogTitle>
                    <DialogDescription>
                        Dictate or type a note to add to the patient&apos;s timeline.
                    </DialogDescription>
                </DialogHeader>
                <div className="flex-1 overflow-y-auto px-0.5 py-2 space-y-4" onPaste={handlePaste}>
                    {/* Visual Screenshot OCR paste area (desktop only) */}
                    <div className="hidden sm:flex border-2 border-dashed border-slate-200 hover:border-blue-400 rounded-lg p-4 bg-slate-50/50 hover:bg-slate-50 transition-all flex-col items-center justify-center text-center cursor-pointer group relative overflow-hidden">
                        <input
                            type="file"
                            accept="image/*"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) processImage(file);
                            }}
                            className="absolute inset-0 opacity-0 cursor-pointer"
                            disabled={isBusy}
                        />
                        {isOcrPending ? (
                            <div className="flex flex-col items-center gap-2 py-2">
                                <Loader2 className="h-6 w-6 text-blue-500 animate-spin" />
                                <p className="text-sm font-semibold text-blue-600 animate-pulse">Running local Mac OCR...</p>
                                <p className="text-xs text-muted-foreground">Extracting document text completely locally</p>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center gap-1.5 py-1">
                                <div className="p-2 bg-white rounded-full shadow-sm text-slate-400 group-hover:text-blue-500 group-hover:scale-110 transition-all">
                                    <Scan className="h-5 w-5" />
                                </div>
                                <p className="text-sm font-medium text-slate-700">
                                    <span className="text-blue-600 font-semibold">Paste screenshot</span> or drag &amp; drop here
                                </p>
                                <p className="text-xs text-slate-400">Zero API-cost local OCR • JPEG, PNG</p>
                            </div>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                        <div className="space-y-1.5">
                            <Label htmlFor="noteType">Note Type</Label>
                            <Select value={noteType} onValueChange={(v) => setNoteType(v as 'INTERNAL_NOTE' | 'REFERRER_LETTER')}>
                                <SelectTrigger className="w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="INTERNAL_NOTE">
                                        <div className="flex items-center gap-2">
                                            <FileText className="h-4 w-4" />
                                            Internal Note
                                        </div>
                                    </SelectItem>
                                    <SelectItem value="REFERRER_LETTER">
                                        <div className="flex items-center gap-2">
                                            <Mail className="h-4 w-4" />
                                            Referrer Letter
                                        </div>
                                    </SelectItem>
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="date">Date</Label>
                            <Input
                                id="date"
                                type="date"
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                                className="text-base sm:text-sm"
                            />
                        </div>
                    </div>

                    {/* Voice Dictation Bar (Whisper) */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
                        {recorder.status === 'idle' && (
                            <Button
                                type="button"
                                onClick={handleStartDictation}
                                disabled={isBusy}
                                className="w-full h-11 sm:h-9 gap-2 bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm sm:text-xs rounded-lg"
                            >
                                <Mic className="h-4 w-4" />
                                <span>Dictate Note</span>
                            </Button>
                        )}

                        {isDictating && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 px-1">
                                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-pulse" />
                                    <span className="font-mono text-sm font-bold text-rose-700">
                                        {formatDuration(recorder.durationSeconds)}
                                    </span>
                                    <span className="text-[11px] text-slate-500">Recording</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={() => recorder.pause()}
                                        className="h-9 px-3 gap-1.5 text-xs bg-white"
                                    >
                                        <Pause className="h-3.5 w-3.5" />
                                        <span>Pause</span>
                                    </Button>
                                    <Button
                                        type="button"
                                        size="sm"
                                        onClick={handleStopAndInsert}
                                        className="h-9 px-3 gap-1.5 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white"
                                    >
                                        <Square className="h-3 w-3 fill-white" />
                                        <span>Stop &amp; Insert</span>
                                    </Button>
                                </div>
                            </div>
                        )}

                        {isPaused && (
                            <div className="space-y-2">
                                {recorder.interruptedReason && (
                                    <div className="flex items-start gap-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-900">
                                        <AlertTriangle className="h-3.5 w-3.5 text-amber-600 shrink-0 mt-0.5" />
                                        <span>{recorder.interruptedReason}</span>
                                    </div>
                                )}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono text-xs font-semibold text-slate-600 px-1">
                                        Paused • {formatDuration(recorder.durationSeconds)}
                                    </span>
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={handleResumeDictation}
                                            className="h-9 px-2.5 gap-1 text-xs bg-white"
                                        >
                                            <Play className="h-3.5 w-3.5" />
                                            <span>Resume</span>
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={handleStopAndInsert}
                                            className="h-9 px-3 gap-1 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white"
                                        >
                                            <span>Insert Saved</span>
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            onClick={() => void recorder.discard()}
                                            className="h-9 px-2 text-xs text-rose-600 hover:bg-rose-50"
                                            title="Discard recording"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                            <span className="sr-only sm:not-sr-only sm:ml-1">Discard</span>
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        )}

                        {isTranscribing && (
                            <div className="flex items-center justify-center gap-2 py-2 text-xs font-medium text-indigo-700">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                <span>
                                    Transcribing with Whisper
                                    {recorder.transcribeProgress
                                        ? ` (${recorder.transcribeProgress.current}/${recorder.transcribeProgress.total})`
                                        : ''}
                                    ...
                                </span>
                            </div>
                        )}
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="content">Content</Label>
                        <Textarea
                            id="content"
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            placeholder={noteType === 'INTERNAL_NOTE'
                                ? "Dictate or enter your clinical notes..."
                                : "Dictate or enter your referrer letter content..."
                            }
                            className="min-h-[180px] sm:min-h-[280px] resize-y text-base sm:text-sm"
                        />
                    </div>
                </div>
                <DialogFooter className="mt-2">
                    <Button variant="outline" onClick={() => handleOpenChange(false)} disabled={isBusy}>
                        Cancel
                    </Button>
                    <Button onClick={handleSave} disabled={isBusy || isDictating}>
                        {isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {isPending ? 'Creating...' : 'Create Note'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
