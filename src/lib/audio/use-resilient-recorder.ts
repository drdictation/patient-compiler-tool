'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { requestScreenWakeLock, releaseScreenWakeLock } from '@/lib/audio/wake-lock';
import { saveLocalAudioDraft, clearLocalAudioDraft, AudioDraft } from '@/lib/audio/local-cache';
import { getSupportedAudioMimeType, getAudioFileExtension, createMediaRecorder } from '@/lib/audio/format';

export type RecorderStatus = 'idle' | 'recording' | 'paused' | 'transcribing';

const SEGMENT_BYTE_LIMIT = 3.5 * 1024 * 1024;
const MAX_UPLOAD_MB = 4.5;
const INTERRUPTION_MESSAGE =
    'Recording paused (call or screen lock). Audio saved — tap Resume or Finish.';

/**
 * Sequentially uploads audio segments to /api/transcribe and joins transcripts.
 */
export async function transcribeAudioSegments(
    blobs: Blob[],
    mimeType: string,
    onProgress?: (current: number, total: number) => void
): Promise<string> {
    const validBlobs = blobs.filter((b) => b && b.size > 0);
    if (validBlobs.length === 0) {
        throw new Error('No audio recorded');
    }

    const transcripts: string[] = [];

    for (let i = 0; i < validBlobs.length; i++) {
        onProgress?.(i + 1, validBlobs.length);

        const segmentBlob = validBlobs[i];
        const sizeMB = segmentBlob.size / (1024 * 1024);
        if (sizeMB > MAX_UPLOAD_MB) {
            throw new Error(
                `Segment ${i + 1} is too large (${sizeMB.toFixed(1)} MB). Max upload is ${MAX_UPLOAD_MB} MB.`
            );
        }

        const ext = getAudioFileExtension(segmentBlob.type || mimeType);
        const formData = new FormData();
        formData.append('file', segmentBlob, `segment-${i + 1}.${ext}`);

        const response = await fetch('/api/transcribe', {
            method: 'POST',
            body: formData,
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw new Error(data.error || `Transcription failed (${response.status})`);
        }

        const text = typeof data.transcript === 'string' ? data.transcript.trim() : '';
        if (text) {
            transcripts.push(text);
        }
    }

    const combined = transcripts.join('\n\n').trim();
    if (!combined) {
        throw new Error('No speech detected in recording.');
    }

    return combined;
}

export interface UseResilientRecorderOptions {
    patientId: string;
    patientName: string;
    mode: 'consult' | 'dictation';
    noteType: string;
    enableVisualizer?: boolean;
}

type StopAction = 'rotate' | 'pause' | 'finish' | 'discard' | 'unexpected';

export function useResilientRecorder({
    patientId,
    patientName,
    mode,
    noteType,
    enableVisualizer = false,
}: UseResilientRecorderOptions) {
    const [status, setStatus] = useState<RecorderStatus>('idle');
    const [durationSeconds, setDurationSeconds] = useState(0);
    const [segmentCount, setSegmentCount] = useState(0);
    const [totalSizeMB, setTotalSizeMB] = useState(0);
    const [wakeLockActive, setWakeLockActive] = useState(false);
    const [interruptedReason, setInterruptedReason] = useState<string | null>(null);
    const [audioLevels, setAudioLevels] = useState<number[]>(() => Array(24).fill(8));
    const [transcribeProgress, setTranscribeProgress] = useState<{ current: number; total: number } | null>(null);

    const statusRef = useRef<RecorderStatus>('idle');
    const stopActionRef = useRef<StopAction>('unexpected');
    const durationRef = useRef(0);
    const mimeTypeRef = useRef('');
    const segmentsRef = useRef<Blob[]>([]);
    const chunksRef = useRef<Blob[]>([]);
    const currentSegmentBytesRef = useRef(0);

    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
    const muteTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stopResolverRef = useRef<(() => void) | null>(null);

    const audioContextRef = useRef<AudioContext | null>(null);
    const animFrameRef = useRef<number | null>(null);

    const metaRef = useRef({ patientId, patientName, mode, noteType, enableVisualizer });
    useEffect(() => {
        metaRef.current = { patientId, patientName, mode, noteType, enableVisualizer };
    }, [patientId, patientName, mode, noteType, enableVisualizer]);

    const setRecorderStatus = useCallback((next: RecorderStatus) => {
        statusRef.current = next;
        setStatus(next);
    }, []);

    const updateMetrics = useCallback(() => {
        const completedBytes = segmentsRef.current.reduce((sum, b) => sum + b.size, 0);
        const pendingBytes = chunksRef.current.reduce((sum, b) => sum + b.size, 0);
        const totalSegments = segmentsRef.current.length + (chunksRef.current.length > 0 ? 1 : 0);
        setSegmentCount(totalSegments);
        setTotalSizeMB((completedBytes + pendingBytes) / (1024 * 1024));
    }, []);

    const persistDraft = useCallback(() => {
        if (segmentsRef.current.length === 0 && chunksRef.current.length === 0) return;
        const { patientId: pid, patientName: pname, mode: m, noteType: nt } = metaRef.current;
        void saveLocalAudioDraft({
            patientId: pid,
            patientName: pname,
            mode: m,
            noteType: nt,
            segments: [...segmentsRef.current],
            chunks: [...chunksRef.current],
            mimeType: mimeTypeRef.current,
            durationSeconds: durationRef.current,
        });
    }, []);

    const finalizeCurrentSegment = useCallback(() => {
        if (chunksRef.current.length > 0) {
            const type = mimeTypeRef.current || chunksRef.current[0]?.type || 'audio/webm';
            const blob = new Blob(chunksRef.current, { type });
            if (blob.size > 0) {
                segmentsRef.current.push(blob);
            }
            chunksRef.current = [];
            currentSegmentBytesRef.current = 0;
        }
        updateMetrics();
        persistDraft();
    }, [persistDraft, updateMetrics]);

    const stopTimer = useCallback(() => {
        if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const startTimer = useCallback(() => {
        stopTimer();
        timerRef.current = setInterval(() => {
            durationRef.current += 1;
            setDurationSeconds(durationRef.current);
        }, 1000);
    }, [stopTimer]);

    const cleanupVisualizer = useCallback(() => {
        if (animFrameRef.current) {
            cancelAnimationFrame(animFrameRef.current);
            animFrameRef.current = null;
        }
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            try {
                void audioContextRef.current.close();
            } catch {
                // Ignore
            }
            audioContextRef.current = null;
        }
        setAudioLevels(Array(24).fill(8));
    }, []);

    const setupVisualizer = useCallback((stream: MediaStream) => {
        if (!metaRef.current.enableVisualizer) return;
        cleanupVisualizer();
        try {
            const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!AudioCtx) return;
            const audioCtx = new AudioCtx();
            const analyser = audioCtx.createAnalyser();
            analyser.fftSize = 64;
            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(analyser);

            audioContextRef.current = audioCtx;
            const dataArray = new Uint8Array(analyser.frequencyBinCount);

            const updateWaveform = () => {
                if (statusRef.current !== 'recording') return;
                analyser.getByteFrequencyData(dataArray);
                const bars: number[] = [];
                const step = Math.max(1, Math.floor(dataArray.length / 24));
                for (let i = 0; i < 24; i++) {
                    const val = dataArray[i * step] || 0;
                    bars.push(Math.max(8, Math.min(44, (val / 255) * 44)));
                }
                setAudioLevels(bars);
                animFrameRef.current = requestAnimationFrame(updateWaveform);
            };
            updateWaveform();
        } catch (err) {
            console.warn('[ResilientRecorder] Visualizer failed:', err);
        }
    }, [cleanupVisualizer]);

    const stopTracks = useCallback(() => {
        if (muteTimeoutRef.current) {
            clearTimeout(muteTimeoutRef.current);
            muteTimeoutRef.current = null;
        }
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => {
                t.onended = null;
                t.onmute = null;
                t.onunmute = null;
                try {
                    t.stop();
                } catch {
                    // Ignore
                }
            });
            streamRef.current = null;
        }
    }, []);

    const pauseInternal = useCallback((reason?: string) => {
        if (statusRef.current !== 'recording') return;

        stopTimer();
        cleanupVisualizer();

        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            stopActionRef.current = 'pause';
            try {
                recorder.stop();
            } catch {
                finalizeCurrentSegment();
            }
        } else {
            finalizeCurrentSegment();
        }

        stopTracks();
        void releaseScreenWakeLock();
        setWakeLockActive(false);
        setInterruptedReason(reason || null);
        setRecorderStatus('paused');
    }, [cleanupVisualizer, finalizeCurrentSegment, setRecorderStatus, stopTimer, stopTracks]);

    const attachRecorder = useCallback((stream: MediaStream, mimeType: string) => {
        const recorder = createMediaRecorder(stream, mimeType, 16000);
        if (!mimeTypeRef.current && recorder.mimeType) {
            mimeTypeRef.current = recorder.mimeType;
        }

        recorder.ondataavailable = (e: BlobEvent) => {
            if (e.data && e.data.size > 0) {
                chunksRef.current.push(e.data);
                currentSegmentBytesRef.current += e.data.size;
                updateMetrics();
                persistDraft();

                if (
                    currentSegmentBytesRef.current >= SEGMENT_BYTE_LIMIT &&
                    statusRef.current === 'recording' &&
                    recorder.state === 'recording'
                ) {
                    stopActionRef.current = 'rotate';
                    try {
                        recorder.stop();
                    } catch {
                        // Ignore
                    }
                }
            }
        };

        recorder.onerror = (event) => {
            console.error('[ResilientRecorder] MediaRecorder error:', event);
            if (statusRef.current === 'recording') {
                pauseInternal(INTERRUPTION_MESSAGE);
            }
        };

        recorder.onstop = () => {
            const action = stopActionRef.current;
            stopActionRef.current = 'unexpected';

            finalizeCurrentSegment();

            if (action === 'rotate') {
                if (streamRef.current && statusRef.current === 'recording') {
                    const track = streamRef.current.getAudioTracks()[0];
                    if (track && track.readyState === 'live') {
                        attachRecorder(streamRef.current, mimeTypeRef.current);
                    } else {
                        pauseInternal(INTERRUPTION_MESSAGE);
                    }
                }
                return;
            }

            if (action === 'finish') {
                if (stopResolverRef.current) {
                    const resolve = stopResolverRef.current;
                    stopResolverRef.current = null;
                    resolve();
                }
                return;
            }

            if (action === 'discard' || action === 'pause') {
                return;
            }

            // Unexpected stop (iOS killed mic due to call or screen lock)
            if (statusRef.current === 'recording') {
                stopTimer();
                cleanupVisualizer();
                stopTracks();
                void releaseScreenWakeLock();
                setWakeLockActive(false);
                setInterruptedReason(INTERRUPTION_MESSAGE);
                setRecorderStatus('paused');
            }
        };

        mediaRecorderRef.current = recorder;
        stopActionRef.current = 'unexpected';
        recorder.start(1000);
    }, [cleanupVisualizer, finalizeCurrentSegment, pauseInternal, persistDraft, setRecorderStatus, stopTimer, stopTracks, updateMetrics]);

    const beginStream = useCallback(async () => {
        if (!navigator.mediaDevices?.getUserMedia) {
            throw new Error('Microphone not available in this browser');
        }

        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamRef.current = stream;

        const audioTrack = stream.getAudioTracks()[0];
        if (audioTrack) {
            audioTrack.onended = () => {
                if (statusRef.current === 'recording') {
                    pauseInternal(INTERRUPTION_MESSAGE);
                }
            };
            audioTrack.onmute = () => {
                if (muteTimeoutRef.current) clearTimeout(muteTimeoutRef.current);
                muteTimeoutRef.current = setTimeout(() => {
                    if (statusRef.current === 'recording' && audioTrack.muted) {
                        pauseInternal(INTERRUPTION_MESSAGE);
                    }
                }, 400);
            };
            audioTrack.onunmute = () => {
                if (muteTimeoutRef.current) {
                    clearTimeout(muteTimeoutRef.current);
                    muteTimeoutRef.current = null;
                }
            };
        }

        const detectedMime = mimeTypeRef.current || getSupportedAudioMimeType();
        mimeTypeRef.current = detectedMime;

        const locked = await requestScreenWakeLock();
        setWakeLockActive(locked);

        setInterruptedReason(null);
        setRecorderStatus('recording');
        attachRecorder(stream, detectedMime);
        startTimer();
        setupVisualizer(stream);
    }, [attachRecorder, pauseInternal, setRecorderStatus, setupVisualizer, startTimer]);

    const start = useCallback(async () => {
        segmentsRef.current = [];
        chunksRef.current = [];
        currentSegmentBytesRef.current = 0;
        durationRef.current = 0;
        mimeTypeRef.current = getSupportedAudioMimeType();
        setDurationSeconds(0);
        setSegmentCount(0);
        setTotalSizeMB(0);
        setInterruptedReason(null);
        await beginStream();
    }, [beginStream]);

    const pause = useCallback((reason?: string) => {
        pauseInternal(reason);
    }, [pauseInternal]);

    const resume = useCallback(async () => {
        if (statusRef.current !== 'paused') return;
        await beginStream();
    }, [beginStream]);

    const finishAndTranscribe = useCallback(async (): Promise<string | null> => {
        stopTimer();
        cleanupVisualizer();

        const locked = await requestScreenWakeLock();
        setWakeLockActive(locked);

        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            stopActionRef.current = 'finish';
            await new Promise<void>((resolve) => {
                stopResolverRef.current = resolve;
                const fallbackTimer = setTimeout(() => {
                    if (stopResolverRef.current) {
                        stopResolverRef.current = null;
                        finalizeCurrentSegment();
                        resolve();
                    }
                }, 1000);
                try {
                    recorder.stop();
                } catch {
                    clearTimeout(fallbackTimer);
                    stopResolverRef.current = null;
                    finalizeCurrentSegment();
                    resolve();
                }
            });
        } else {
            finalizeCurrentSegment();
        }

        stopTracks();

        const allBlobs = [...segmentsRef.current];
        if (allBlobs.length === 0) {
            void releaseScreenWakeLock();
            setWakeLockActive(false);
            setRecorderStatus('idle');
            throw new Error('No audio recorded');
        }

        setInterruptedReason(null);
        setRecorderStatus('transcribing');
        setTranscribeProgress({ current: 0, total: allBlobs.length });

        try {
            const text = await transcribeAudioSegments(
                allBlobs,
                mimeTypeRef.current,
                (current, total) => setTranscribeProgress({ current, total })
            );

            await clearLocalAudioDraft();
            segmentsRef.current = [];
            chunksRef.current = [];
            currentSegmentBytesRef.current = 0;
            durationRef.current = 0;
            setDurationSeconds(0);
            setSegmentCount(0);
            setTotalSizeMB(0);
            setRecorderStatus('idle');
            return text;
        } catch (err) {
            // Keep draft in IndexedDB so audio is never lost
            persistDraft();
            setRecorderStatus('paused');
            throw err;
        } finally {
            setTranscribeProgress(null);
            void releaseScreenWakeLock();
            setWakeLockActive(false);
        }
    }, [cleanupVisualizer, finalizeCurrentSegment, persistDraft, setRecorderStatus, stopTimer, stopTracks]);

    const discard = useCallback(async () => {
        stopTimer();
        cleanupVisualizer();

        const recorder = mediaRecorderRef.current;
        if (recorder && recorder.state !== 'inactive') {
            stopActionRef.current = 'discard';
            try {
                recorder.stop();
            } catch {
                // Ignore
            }
        }

        stopTracks();
        void releaseScreenWakeLock();
        setWakeLockActive(false);

        segmentsRef.current = [];
        chunksRef.current = [];
        currentSegmentBytesRef.current = 0;
        durationRef.current = 0;
        setDurationSeconds(0);
        setSegmentCount(0);
        setTotalSizeMB(0);
        setInterruptedReason(null);
        setTranscribeProgress(null);
        setRecorderStatus('idle');
        await clearLocalAudioDraft();
    }, [cleanupVisualizer, setRecorderStatus, stopTimer, stopTracks]);

    const restoreFromDraft = useCallback((draft: AudioDraft) => {
        const restoredSegments = [...(draft.segments || [])];
        if (draft.chunks && draft.chunks.length > 0) {
            const type = draft.mimeType || draft.chunks[0]?.type || 'audio/webm';
            const trailingBlob = new Blob(draft.chunks, { type });
            if (trailingBlob.size > 0) {
                restoredSegments.push(trailingBlob);
            }
        }

        segmentsRef.current = restoredSegments;
        chunksRef.current = [];
        currentSegmentBytesRef.current = 0;
        mimeTypeRef.current = draft.mimeType || '';
        durationRef.current = draft.durationSeconds || 0;
        setDurationSeconds(durationRef.current);
        updateMetrics();
        setInterruptedReason('Restored unsaved recording. Tap Resume or Finish.');
        setRecorderStatus('paused');
    }, [setRecorderStatus, updateMetrics]);

    // Handle tab visibility changes (flush buffered audio when hidden, detect killed mic on return)
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (statusRef.current !== 'recording') return;

            if (document.visibilityState === 'hidden') {
                const recorder = mediaRecorderRef.current;
                if (recorder && recorder.state === 'recording') {
                    try {
                        recorder.requestData();
                    } catch {
                        // Ignore
                    }
                }
                persistDraft();
                return;
            }

            if (document.visibilityState === 'visible') {
                const recorder = mediaRecorderRef.current;
                const track = streamRef.current?.getAudioTracks()[0];
                if (
                    !recorder ||
                    recorder.state === 'inactive' ||
                    !track ||
                    track.readyState === 'ended'
                ) {
                    pauseInternal(INTERRUPTION_MESSAGE);
                }
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
    }, [pauseInternal, persistDraft]);

    // Unmount cleanup (preserves IndexedDB draft if audio exists)
    useEffect(() => {
        return () => {
            stopTimer();
            cleanupVisualizer();
            const recorder = mediaRecorderRef.current;
            if (recorder && recorder.state !== 'inactive') {
                stopActionRef.current = 'pause';
                try {
                    recorder.stop();
                } catch {
                    // Ignore
                }
            }
            stopTracks();
            void releaseScreenWakeLock();
        };
    }, [cleanupVisualizer, stopTimer, stopTracks]);

    return {
        status,
        durationSeconds,
        segmentCount,
        totalSizeMB,
        wakeLockActive,
        interruptedReason,
        audioLevels,
        transcribeProgress,
        start,
        pause,
        resume,
        finishAndTranscribe,
        discard,
        restoreFromDraft,
    };
}
