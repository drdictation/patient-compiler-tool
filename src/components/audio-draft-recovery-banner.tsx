'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { AudioDraft, getLocalAudioDraft, clearLocalAudioDraft } from '@/lib/audio/local-cache';
import { transcribeAudioSegments } from '@/lib/audio/use-resilient-recorder';
import { createManualNote } from '@/app/actions';
import { getMelbourneDate } from '@/lib/date-time';

interface AudioDraftRecoveryBannerProps {
    patientId?: string;
}

function formatDuration(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatTime(timestamp: number): string {
    try {
        return new Date(timestamp).toLocaleTimeString('en-AU', {
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '';
    }
}

export function AudioDraftRecoveryBanner({ patientId }: AudioDraftRecoveryBannerProps) {
    const router = useRouter();
    const [draft, setDraft] = useState<AudioDraft | null>(null);
    const [isRecovering, setIsRecovering] = useState(false);
    const [progressText, setProgressText] = useState('');

    useEffect(() => {
        let cancelled = false;
        getLocalAudioDraft()
            .then((found) => {
                if (cancelled || !found) return;
                const hasAudio = (found.segments?.length || 0) > 0 || (found.chunks?.length || 0) > 0;
                if (!hasAudio) return;
                if (patientId && found.patientId !== patientId) return;
                setDraft(found);
            })
            .catch(() => {
                // Ignore
            });
        return () => {
            cancelled = true;
        };
    }, [patientId]);

    if (!draft) return null;

    const handleRecover = async () => {
        if (isRecovering) return;
        setIsRecovering(true);
        try {
            const blobs: Blob[] = [...(draft.segments || [])];
            if (draft.chunks && draft.chunks.length > 0) {
                const type = draft.mimeType || draft.chunks[0]?.type || 'audio/webm';
                const trailing = new Blob(draft.chunks, { type });
                if (trailing.size > 0) blobs.push(trailing);
            }

            const transcript = await transcribeAudioSegments(
                blobs,
                draft.mimeType,
                (cur, total) => setProgressText(`Transcribing ${cur}/${total}...`)
            );

            setProgressText('Saving note...');
            await createManualNote(
                draft.patientId,
                getMelbourneDate(),
                'INTERNAL_NOTE',
                transcript,
                { appendIfExists: true }
            );

            await clearLocalAudioDraft();
            setDraft(null);
            toast.success('Recovered recording saved to internal note');
            router.refresh();
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Recovery failed';
            toast.error(`Could not recover audio: ${msg}`);
        } finally {
            setIsRecovering(false);
            setProgressText('');
        }
    };

    const handleDiscard = async () => {
        if (isRecovering) return;
        await clearLocalAudioDraft();
        setDraft(null);
        toast.info('Saved audio draft discarded');
    };

    return (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950 shadow-xs">
            <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                    <p className="font-semibold truncate">
                        Unsaved recording found{draft.patientName ? ` — ${draft.patientName}` : ''}
                    </p>
                    <p className="text-[11px] text-amber-800">
                        {draft.durationSeconds > 0 ? `${formatDuration(draft.durationSeconds)} saved` : 'Audio saved'}
                        {draft.updatedAt ? ` at ${formatTime(draft.updatedAt)}` : ''}
                    </p>
                </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
                <Button
                    type="button"
                    size="sm"
                    onClick={handleRecover}
                    disabled={isRecovering}
                    className="h-8 px-3 text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white gap-1.5"
                >
                    {isRecovering ? (
                        <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>{progressText || 'Recovering...'}</span>
                        </>
                    ) : (
                        <>
                            <Upload className="h-3.5 w-3.5" />
                            <span>Transcribe &amp; Save Note</span>
                        </>
                    )}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={handleDiscard}
                    disabled={isRecovering}
                    className="h-8 px-2.5 text-xs border-amber-300 text-amber-900 hover:bg-amber-100 gap-1"
                >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Discard</span>
                </Button>
            </div>
        </div>
    );
}
