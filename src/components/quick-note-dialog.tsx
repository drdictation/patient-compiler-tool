'use client';

import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Scan } from 'lucide-react';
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

interface QuickNoteDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    patientId: string;
    patientName: string;
    hasExistingNoteToday?: boolean;
    onSaved?: (patientId: string, saved: { content: string; date: string }) => void;
}

/**
 * Minimal quick-note dialog for Today's List: auto-focused textarea, Cmd/Ctrl+Enter save,
 * and local OCR screenshot paste/upload. Appends to today's internal note when one exists.
 */
export function QuickNoteDialog({
    open,
    onOpenChange,
    patientId,
    patientName,
    hasExistingNoteToday = false,
    onSaved,
}: QuickNoteDialogProps) {
    const [content, setContent] = useState('');
    const [isOcrPending, setIsOcrPending] = useState(false);
    const [isPending, startTransition] = useTransition();
    const router = useRouter();

    useEffect(() => {
        if (!open) {
            setContent('');
            setIsOcrPending(false);
        }
    }, [open, patientId]);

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
        if (!trimmed || isPending || isOcrPending) return;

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
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                className="sm:max-w-[520px] max-h-[90vh] flex flex-col"
                onClick={(e) => e.stopPropagation()}
            >
                <DialogHeader>
                    <DialogTitle>Quick Note — {patientName}</DialogTitle>
                    <DialogDescription>
                        {hasExistingNoteToday
                            ? "Appends to today's existing internal note."
                            : "Saves to today's internal note."}
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-2 py-1">
                    <Textarea
                        autoFocus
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
                        placeholder="Type a quick note or paste a screenshot (⌘V)..."
                        className="min-h-[180px] resize-y text-sm"
                    />

                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer hover:text-slate-800 transition-colors">
                            <input
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                disabled={isOcrPending || isPending}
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
                        onClick={() => onOpenChange(false)}
                        disabled={isPending}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        onClick={handleSave}
                        disabled={isPending || isOcrPending || !content.trim()}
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
