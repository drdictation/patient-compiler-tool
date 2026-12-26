'use client';

import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import {
    Mic,
    Square,
    Loader2,
    ChevronDown,
    ChevronUp,
    FileText,
    ShieldCheck,
    Sparkles,
    UserCheck,
    PenLine,
    Pause,
    Play,
    Lock,
    Trash2,
    AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { getMelbourneDate } from '@/lib/date-time';
import { prepareSmartNoteGeneration, extractAndSaveTasks, SmartNoteOptions } from '@/app/actions';
import { useAiJobQueue } from '@/components/ai-job-queue-provider';
import { CONSULT_NOTE_MODEL } from '@/lib/model-config';
import { useResilientRecorder } from '@/lib/audio/use-resilient-recorder';
import { PocketLockOverlay } from '@/components/pocket-lock-overlay';
import { PatientQaWidget } from '@/components/patient-qa-widget';
import { Textarea } from '@/components/ui/textarea';
import ReactMarkdown from 'react-markdown';

interface PriorNote {
    id: string;
    encounterDate: string;
    label: string;
    content: string;
}

interface MobileConsultSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    patientId: string;
    patientName: string;
    priorNotes?: PriorNote[];
    onGenerated?: (patientId: string, artifacts: { note?: string; letter?: string; summary?: string }) => void;
}

export function MobileConsultSheet({
    open,
    onOpenChange,
    patientId,
    patientName,
    priorNotes = [],
    onGenerated
}: MobileConsultSheetProps) {
    const router = useRouter();
    const { startSmartNoteStreamJob } = useAiJobQueue();

    // Consult settings
    const [isNewConsult, setIsNewConsult] = useState(false);
    const [isComplex, setIsComplex] = useState(false);
    const [generatePatientSummary, setGeneratePatientSummary] = useState(false);
    const [encounterDate] = useState(getMelbourneDate);

    // Processing & UI state
    const [isGenerating, setIsGenerating] = useState(false);
    const [processStep, setProcessStep] = useState<string>('');
    const [showPriorNotes, setShowPriorNotes] = useState(false);
    const [showAskAi, setShowAskAi] = useState(false);
    const [typedNotes, setTypedNotes] = useState('');
    const [pocketLockOpen, setPocketLockOpen] = useState(false);

    const recorder = useResilientRecorder({
        patientId,
        patientName,
        mode: 'consult',
        noteType: isNewConsult ? 'new_consult' : 'review_consult',
        enableVisualizer: true,
    });

    const isRecording = recorder.status === 'recording';
    const isPaused = recorder.status === 'paused';
    const isTranscribing = recorder.status === 'transcribing';
    const isProcessing = isTranscribing || isGenerating;

    // Format duration mm:ss
    const formatDuration = (seconds: number) => {
        const mins = Math.floor(seconds / 60);
        const secs = seconds % 60;
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    useEffect(() => {
        if (!open) {
            setPocketLockOpen(false);
            if (recorder.status === 'recording') {
                recorder.pause('Recording paused when sheet closed. Audio saved.');
            }
            setIsGenerating(false);
            setProcessStep('');
        }
    }, [open, recorder]);

    // Auto-close Pocket Lock if recording stops/pauses (e.g. phone call interrupted)
    useEffect(() => {
        if (pocketLockOpen && !isRecording) {
            setPocketLockOpen(false);
        }
    }, [pocketLockOpen, isRecording]);

    const handleStart = async () => {
        try {
            await recorder.start();
            toast.info('Recording started');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Permission denied';
            console.error('[MobileConsult] Mic access failed:', err);
            toast.error(`Microphone error: ${msg}`);
        }
    };

    const handleResume = async () => {
        try {
            await recorder.resume();
            toast.info('Recording resumed');
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Permission denied';
            console.error('[MobileConsult] Mic resume failed:', err);
            toast.error(`Microphone error: ${msg}`);
        }
    };

    const handleDiscard = async () => {
        await recorder.discard();
        setPocketLockOpen(false);
        toast.info('Recording discarded');
    };

    const completeAndGenerate = async () => {
        if (!isRecording && !isPaused) return;
        setPocketLockOpen(false);

        try {
            setProcessStep('Transcribing consultation (Groq Whisper)...');
            const transcript = await recorder.finishAndTranscribe();
            if (!transcript || !transcript.trim()) {
                throw new Error('No speech detected in recording.');
            }

            setIsGenerating(true);
            setProcessStep('Generating specialist letter & consult note...');
            const noteTypeVal = isNewConsult ? 'new_consult' : 'review_consult';
            const letterTypeVal = isNewConsult ? 'new' : 'review';

            const options: SmartNoteOptions = {
                patientId,
                patientName,
                date: encounterDate,
                transcript: transcript.trim(),
                noteType: noteTypeVal,
                outputs: {
                    generateNote: true,
                    generateLetter: true,
                    generatePatientSummary,
                    letterType: letterTypeVal,
                    templateType: 'general',
                    isComplex,
                    pronouns: 'auto'
                },
                extractTasks: true,
                model: CONSULT_NOTE_MODEL,
                typedNotes: typedNotes.trim() || undefined
            };

            const context = await prepareSmartNoteGeneration(options);

            const clinicalPromise = startSmartNoteStreamJob(context, {
                onPartial: (key, res) => {
                    if (res.status === 'success') {
                        if (key === 'note') setProcessStep('Note ready — finishing letter...');
                        if (key === 'letter') setProcessStep('Letter ready — finalizing...');
                    }
                },
            });

            extractAndSaveTasks(context).catch(e => console.warn('[MobileConsult] Task extraction background error:', e));

            const clinicalResult = await clinicalPromise;
            const letterSuccess = clinicalResult.letter?.status === 'success';
            const noteSuccess = clinicalResult.note?.status === 'success';

            if (!letterSuccess && !noteSuccess) {
                const errMsg = clinicalResult.letter?.error?.message || clinicalResult.note?.error?.message || 'Generation failed';
                throw new Error(errMsg);
            }

            onGenerated?.(patientId, {
                note: clinicalResult.note?.content,
                letter: clinicalResult.letter?.content,
                summary: clinicalResult.patientSummary?.content
            });

            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                try {
                    navigator.vibrate([100, 50, 100]);
                } catch {}
            }

            setProcessStep('Done! Consult note and letter saved.');
            toast.success('Consult note and letter generated successfully!');

            setTimeout(() => {
                setIsGenerating(false);
                setProcessStep('');
                onOpenChange(false);
                router.refresh();
            }, 1200);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to complete consultation';
            console.error('[MobileConsult] Generation error:', err);
            toast.error(msg);
            setProcessStep('');
            setIsGenerating(false);
        }
    };

    const processingLabel = isTranscribing
        ? `Transcribing${recorder.transcribeProgress ? ` (${recorder.transcribeProgress.current}/${recorder.transcribeProgress.total})` : ''}...`
        : processStep || 'Processing...';

    return (
        <>
            <Sheet open={open} onOpenChange={onOpenChange}>
                <SheetContent
                    side="bottom"
                    className="p-0 rounded-t-3xl max-h-[92vh] flex flex-col border-t bg-white shadow-2xl safe-area-inset-bottom sm:max-w-xl sm:mx-auto sm:rounded-t-2xl sm:border-x sm:border-slate-200"
                >
                    {/* Drag / Pull Indicator */}
                    <div className="pt-3 pb-1 flex justify-center">
                        <div className="w-10 h-1 bg-slate-300 rounded-full" />
                    </div>

                    {/* Header */}
                    <div className="px-5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                            <SheetTitle className="text-lg font-bold text-slate-900 leading-snug truncate">
                                {patientName}
                            </SheetTitle>
                            <p className="text-xs text-slate-500 font-medium">
                                Consultation Recording
                            </p>
                        </div>
                        {recorder.wakeLockActive && (
                            <span className="shrink-0 flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                <ShieldCheck className="h-3.5 w-3.5" />
                                Awake
                            </span>
                        )}
                    </div>

                    {/* Main Body */}
                    <div className="flex-1 overflow-y-auto px-5 py-5 flex flex-col items-center space-y-5">
                        {/* Timer Display */}
                        <div className="text-center">
                            <div className="font-mono text-5xl font-extrabold tracking-tight text-slate-900">
                                {formatDuration(recorder.durationSeconds)}
                            </div>
                            <p className="text-xs font-semibold tracking-wide uppercase text-slate-400 mt-1">
                                {isRecording
                                    ? 'Live Dictation'
                                    : isPaused
                                        ? `Paused • ${recorder.segmentCount} segment${recorder.segmentCount === 1 ? '' : 's'} saved`
                                        : isProcessing
                                            ? 'Processing'
                                            : 'Ready to record'}
                            </p>
                        </div>

                        {/* Interruption Banner (Phone Call / Screen Lock) */}
                        {isPaused && recorder.interruptedReason && (
                            <div className="w-full max-w-sm flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-300 p-3 text-xs text-amber-950">
                                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                                <div className="space-y-0.5">
                                    <p className="font-semibold">{recorder.interruptedReason}</p>
                                    <p className="text-[11px] text-amber-800">
                                        {recorder.segmentCount} segment{recorder.segmentCount === 1 ? '' : 's'} ({recorder.totalSizeMB.toFixed(1)} MB) safely stored on phone.
                                    </p>
                                </div>
                            </div>
                        )}

                        {/* Audio Waveform Visualizer */}
                        <div className="w-full max-w-xs h-12 flex items-center justify-center gap-1.5 px-4 bg-slate-50/80 rounded-2xl border border-slate-100">
                            {recorder.audioLevels.map((lvl, idx) => (
                                <div
                                    key={idx}
                                    style={{ height: isRecording ? `${lvl}px` : '8px' }}
                                    className={`w-1.5 rounded-full transition-all duration-75 ${
                                        isRecording
                                            ? 'bg-rose-500 shadow-xs'
                                            : isPaused
                                                ? 'bg-amber-400'
                                                : 'bg-slate-300'
                                    }`}
                                />
                            ))}
                        </div>

                        {/* Main Action Buttons */}
                        <div className="w-full max-w-sm space-y-2.5 pt-1">
                            {recorder.status === 'idle' && !isProcessing && (
                                <Button
                                    size="lg"
                                    onClick={handleStart}
                                    className="w-full h-14 text-base font-bold gap-2.5 rounded-2xl bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-600 hover:to-red-700 text-white shadow-lg active:scale-[0.98] transition-all"
                                >
                                    <Mic className="h-6 w-6" />
                                    Start Recording
                                </Button>
                            )}

                            {isRecording && (
                                <>
                                    <Button
                                        size="lg"
                                        onClick={completeAndGenerate}
                                        className="w-full h-14 text-base font-bold gap-2.5 rounded-2xl border-2 border-red-500 bg-white text-red-600 hover:bg-red-50 active:scale-[0.98] shadow-lg ring-4 ring-red-100 transition-all"
                                    >
                                        <Square className="h-5 w-5 fill-red-600" />
                                        Complete &amp; Generate
                                    </Button>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => recorder.pause()}
                                            className="h-11 rounded-xl gap-2 text-xs font-semibold border-slate-200 bg-white"
                                        >
                                            <Pause className="h-4 w-4" />
                                            <span>Pause</span>
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => setPocketLockOpen(true)}
                                            className="h-11 rounded-xl gap-2 text-xs font-semibold border-slate-200 bg-slate-900 text-white hover:bg-slate-800 hover:text-white"
                                        >
                                            <Lock className="h-4 w-4" />
                                            <span>Pocket Lock</span>
                                        </Button>
                                    </div>
                                </>
                            )}

                            {isPaused && !isProcessing && (
                                <>
                                    <Button
                                        size="lg"
                                        onClick={handleResume}
                                        className="w-full h-14 text-base font-bold gap-2.5 rounded-2xl bg-gradient-to-r from-rose-500 to-red-600 hover:from-rose-600 hover:to-red-700 text-white shadow-lg active:scale-[0.98] transition-all"
                                    >
                                        <Play className="h-5 w-5 fill-white" />
                                        Resume Recording
                                    </Button>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button
                                            type="button"
                                            onClick={completeAndGenerate}
                                            className="h-11 rounded-xl gap-1.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white"
                                        >
                                            <Square className="h-3.5 w-3.5 fill-white" />
                                            <span>Complete &amp; Generate</span>
                                        </Button>
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={handleDiscard}
                                            className="h-11 rounded-xl gap-1.5 text-xs font-semibold border-rose-200 text-rose-600 hover:bg-rose-50"
                                        >
                                            <Trash2 className="h-4 w-4" />
                                            <span>Discard</span>
                                        </Button>
                                    </div>
                                </>
                            )}

                            {isProcessing && (
                                <Button
                                    size="lg"
                                    disabled
                                    className="w-full h-14 text-sm font-semibold gap-2.5 rounded-2xl bg-slate-900 text-white shadow-md cursor-not-allowed"
                                >
                                    <Loader2 className="h-5 w-5 animate-spin text-rose-400 shrink-0" />
                                    <span className="truncate">{processingLabel}</span>
                                </Button>
                            )}
                        </div>

                        {/* Consult Type Segmented Toggle */}
                        {!isProcessing && (
                            <div className="flex items-center justify-between w-full max-w-sm bg-slate-100/90 p-1.5 rounded-xl border border-slate-200/80">
                                <button
                                    type="button"
                                    onClick={() => setIsNewConsult(false)}
                                    disabled={isRecording}
                                    className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${
                                        !isNewConsult
                                            ? 'bg-white text-slate-900 shadow-sm'
                                            : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                >
                                    Review Consult
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsNewConsult(true)}
                                    disabled={isRecording}
                                    className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all ${
                                        isNewConsult
                                            ? 'bg-white text-slate-900 shadow-sm'
                                            : 'text-slate-500 hover:text-slate-800'
                                    }`}
                                >
                                    New Consult
                                </button>
                            </div>
                        )}

                        {/* Extended Options: Detailed & Patient Summary */}
                        {!isProcessing && (
                            <div className="grid grid-cols-2 gap-2 w-full max-w-sm">
                                <button
                                    type="button"
                                    onClick={() => setIsComplex(!isComplex)}
                                    className={`py-2 px-2.5 text-xs font-semibold rounded-xl border transition-all flex items-center justify-center gap-1.5 ${
                                        isComplex
                                            ? 'bg-purple-50 border-purple-300 text-purple-700 shadow-xs ring-1 ring-purple-200'
                                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                    }`}
                                >
                                    <Sparkles className="h-3.5 w-3.5 text-purple-600 shrink-0" />
                                    <span className="truncate">{isComplex ? 'Detailed (On)' : 'Standard'}</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setGeneratePatientSummary(!generatePatientSummary)}
                                    className={`py-2 px-2.5 text-xs font-semibold rounded-xl border transition-all flex items-center justify-center gap-1.5 ${
                                        generatePatientSummary
                                            ? 'bg-emerald-50 border-emerald-300 text-emerald-700 shadow-xs ring-1 ring-emerald-200'
                                            : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                                    }`}
                                >
                                    <UserCheck className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                    <span className="truncate">{generatePatientSummary ? '+ Summary' : 'Summary'}</span>
                                </button>
                            </div>
                        )}

                        {/* Typed Notes Box (Appended to consult note) */}
                        <div className="w-full max-w-sm">
                            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                                <PenLine className="h-3.5 w-3.5 text-indigo-600" />
                                <span>Additional Typed Notes</span>
                            </label>
                            <Textarea
                                value={typedNotes}
                                onChange={(e) => setTypedNotes(e.target.value)}
                                placeholder="Quick observations to append to consult note..."
                                disabled={isProcessing}
                                rows={3}
                                className="text-base sm:text-xs bg-slate-50/70 border-slate-200 focus:bg-white resize-none rounded-xl"
                            />
                        </div>

                        {/* Ask Patient History Widget Accordion */}
                        <div className="w-full max-w-sm">
                            <Button
                                variant="outline"
                                size="sm"
                                type="button"
                                onClick={() => setShowAskAi(!showAskAi)}
                                className="w-full justify-between text-xs font-medium border-violet-200 text-violet-700 hover:bg-violet-50 rounded-xl h-10 bg-violet-50/30"
                            >
                                <span className="flex items-center gap-1.5">
                                    <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                                    Ask AI About Patient
                                </span>
                                {showAskAi ? <ChevronUp className="h-4 w-4 text-violet-500" /> : <ChevronDown className="h-4 w-4 text-violet-500" />}
                            </Button>

                            {showAskAi && (
                                <div className="mt-2">
                                    <PatientQaWidget patientId={patientId} patientName={patientName} embedded />
                                </div>
                            )}
                        </div>

                        {/* View Prior Notes Accordion */}
                        <div className="w-full max-w-sm">
                            <Button
                                variant="outline"
                                size="sm"
                                type="button"
                                onClick={() => setShowPriorNotes(!showPriorNotes)}
                                className="w-full justify-between text-xs font-medium border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl h-10"
                            >
                                <span className="flex items-center gap-1.5">
                                    <FileText className="h-3.5 w-3.5 text-slate-400" />
                                    View Prior Notes ({priorNotes.length})
                                </span>
                                {showPriorNotes ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                            </Button>

                            {showPriorNotes && (
                                <div className="mt-2 p-3 bg-slate-50 rounded-xl border border-slate-200 max-h-48 overflow-y-auto space-y-3 text-xs">
                                    {priorNotes.length === 0 ? (
                                        <p className="text-slate-400 text-center py-2">No prior notes for this patient.</p>
                                    ) : (
                                        priorNotes.map(note => (
                                            <div key={note.id} className="bg-white p-2.5 rounded-lg border border-slate-100 shadow-xs">
                                                <div className="flex justify-between text-[11px] font-semibold text-indigo-600 mb-1">
                                                    <span>{note.encounterDate}</span>
                                                    <span className="text-slate-400 uppercase">{note.label}</span>
                                                </div>
                                                <div className="prose prose-xs max-w-none text-slate-600 line-clamp-4">
                                                    <ReactMarkdown>{note.content}</ReactMarkdown>
                                                </div>
                                            </div>
                                        ))
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Screen Wake Lock Status Confirmation */}
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400 pb-2">
                            <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                            <span>Screen kept awake • Auto-saved to phone</span>
                        </div>
                    </div>
                </SheetContent>
            </Sheet>

            <PocketLockOverlay
                open={pocketLockOpen}
                durationFormatted={formatDuration(recorder.durationSeconds)}
                onUnlock={() => setPocketLockOpen(false)}
            />
        </>
    );
}
