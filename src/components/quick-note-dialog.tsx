'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Scan, Mic, Square, Pause, Play, Trash2, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { createManualNote } from '@/app/actions';
import { getMelbourneDate } from '@/lib/date-time';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useResilientRecorder } from '@/lib/audio/use-resilient-recorder';

interface QuickNoteDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    patientId: string;
    patientName: string;
    hasExistingNoteToday?: boolean;
    autoStartDictation?: boolean;
    onSaved?: (patientId: string, saved: { content: string; date: string }) => void;
}

function formatDuration(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Minimal quick-note dialog for Today's List: auto-focused textarea, Whisper voice dictation,
 * Cmd/Ctrl+Enter save, and local OCR screenshot paste/upload. Appends to today's internal note when one exists.
 */
export function QuickNoteDialog({
    open,
    onOpenChange,
    patientId,
    patientName,
    hasExistingNoteToday = false,
    autoStartDictation = false,
    onSaved,
}: QuickNoteDialogProps) {
    const [content, setContent] = useState('');
    const [isOcrPending, setIsOcrPending] = useState(false);
    const [isPending, startTransition] = useTransition();
    const router = useRouter();
    const autoStartedRef = useRef(false);

    const recorder = useResilientRecorder({
        patientId,
        patientName,
        mode: 'dictation',
        noteType: 'INTERNAL_NOTE',
    });

    const isDictating = recorder.status === 'recording';
    const isPaused = recorder.status === 'paused';
    const isTranscribing = recorder.status === 'transcribing';
    const isBusy = isPending || isOcrPending || isTranscribing;

    useEffect(() => {
        if (!open) {
            setContent('');
            setIsOcrPending(false);
            autoStartedRef.current = false;
        }
    }, [open, patientId]);

    useEffect(() => {
        if (open && autoStartDictation && !autoStartedRef.current && recorder.status === 'idle') {
            autoStartedRef.current = true;
            const timer = setTimeout(() => {
                recorder.start().catch((err: unknown) => {
                    const msg = err instanceof Error ? err.message : 'Permission denied';
                    toast.error(`Microphone error: ${msg}`);
                });
            }, 150);
            return () => clearTimeout(timer);
        }
    }, [open, autoStartDictation, recorder]);

    const handleOpenChange = (nextOpen: boolean) => {
        if (!nextOpen && recorder.status === 'recording') {
            recorder.pause('Recording paused when dialog closed. Audio saved.');
        }
        onOpenChange(nextOpen);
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
                return;
            }

            toast.loading('Analyzing clinical details with Gemini...', { id: toastId });
            const response = await fetch('/api/clinical-brief', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: extractedText }),
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || 'Clinical brief failed');

            const ocrBlock = `Brief: ${data.brief}\n\n--- Local OCR Transcript ---\n${extractedText}`;
            setContent((prev) => (prev ? `${ocrBlock}\n\n${prev}` : ocrBlock));
            toast.success('Clinical note extracted from image', { id: toastId });
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : 'Unknown error';
            console.error('[QuickNoteDialog] OCR Error:', e);
            toast.error(`Local OCR Failed: ${msg}`, { id: toastId });
        } finally {
            setIsOcrPending(false);
        }
    };

    const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
        const items = e.clipboardData?.items;
        if (!items) return;

        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            if (item.type.includes('image')) {
                const file = item.getAsFile();
                if (file) {
                    e.preventDefault();
                    await processImage(file);
                    break;
                }
            }
        }
    };

    const handleSave = () => {
        const trimmed = content.trim();
        if (!trimmed || isBusy || isDictating) return;

        startTransition(async () => {
            try {
                const today = getMelbourneDate();
                const saved = await createManualNote(
                    patientId,
                    today,
                    'INTERNAL_NOTE',
                    trimmed,
                    { appendIfExists: true }
                );
                onSaved?.(patientId, saved);
                toast.success(hasExistingNoteToday ? "Appended to today's note" : 'Quick note saved');
                onOpenChange(false);
                router.refresh();
            } catch (e: unknown) {
                const msg = e instanceof Error ? e.message : 'Unknown error';
                toast.error(`Failed: ${msg}`);
            }
        });
    };

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent
                className="sm:max-w-[520px] max-h-[90vh] flex flex-col p-4 sm:p-6"
                onClick={(e) => e.stopPropagation()}
            >
                <DialogHeader>
                    <DialogTitle className="truncate pr-6">Quick Note — {patientName}</DialogTitle>
                    <DialogDescription>
                        {hasExistingNoteToday
                            ? "Appends to today's existing internal note."
                            : "Saves to today's internal note."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-3 py-1">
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
                                <span>Dictate</span>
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

                    <Textarea
                        autoFocus={!autoStartDictation}
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        onPaste={handlePaste}
                        onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                                e.preventDefault();
                                handleSave();
                            }
                        }}
                        disabled={isPending}
                        placeholder="Dictate or type a quick note..."
                        className="min-h-[160px] sm:min-h-[180px] resize-y text-base sm:text-sm"
                    />

                    <div className="hidden sm:flex items-center justify-between gap-2 text-xs text-slate-500">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-800 transition-colors">
                            <input
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                disabled={isBusy}
                                onChange={(e) => {
                                    const file = e.target.files?.[0];
                                    if (file) {
                                        processImage(file);
                                        e.target.value = '';
                                    }
                                }}
                            />
                            {isOcrPending ? (
                                <>
                                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                                    <span className="text-blue-600 font-medium">Running local OCR...</span>
                                </>
                            ) : (
                                <>
                                    <Scan className="h-3.5 w-3.5" />
                                    <span>Paste screenshot or attach image (OCR)</span>
                                </>
                            )}
                        </label>
                        <span className="text-[11px] text-slate-400">⌘↵ to save</span>
                    </div>
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleOpenChange(false)}
                        disabled={isBusy}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        onClick={handleSave}
                        disabled={isBusy || isDictating || !content.trim()}
                        className="bg-slate-950 hover:bg-slate-800 text-white"
                    >
                        {isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                        {isPending ? 'Saving...' : 'Save Note'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
