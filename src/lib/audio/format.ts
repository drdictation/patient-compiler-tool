const PREFERRED_MIME_TYPES = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
];

/**
 * Probes MediaRecorder.isTypeSupported for an iOS-safe audio MIME type.
 * Returns '' if none explicitly matched (lets the browser pick its default).
 */
export function getSupportedAudioMimeType(): string {
    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
        return '';
    }
    if (typeof MediaRecorder.isTypeSupported !== 'function') {
        return '';
    }

    for (const mimeType of PREFERRED_MIME_TYPES) {
        try {
            if (MediaRecorder.isTypeSupported(mimeType)) {
                return mimeType;
            }
        } catch {
            // Continue probing
        }
    }

    return '';
}

/**
 * Maps an audio MIME type (including codec suffixes) to a file extension
 * suitable for Groq Whisper uploads.
 */
export function getAudioFileExtension(mimeType?: string): string {
    const normalized = (mimeType || '').split(';')[0].trim().toLowerCase();

    if (
        normalized === 'audio/mp4' ||
        normalized === 'audio/x-m4a' ||
        normalized === 'audio/m4a' ||
        normalized === 'audio/aac' ||
        normalized.includes('mp4') ||
        normalized.includes('m4a') ||
        normalized.includes('aac')
    ) {
        return 'm4a';
    }
    if (normalized.includes('ogg')) {
        return 'ogg';
    }
    if (normalized.includes('wav')) {
        return 'wav';
    }
    if (normalized.includes('webm')) {
        return 'webm';
    }
    return 'webm';
}

/**
 * Creates a MediaRecorder using the detected MIME type when non-empty,
 * with safe fallbacks for iOS Safari quirks.
 */
export function createMediaRecorder(
    stream: MediaStream,
    mimeType: string,
    audioBitsPerSecond = 16000
): MediaRecorder {
    const options: MediaRecorderOptions = mimeType
        ? { mimeType, audioBitsPerSecond }
        : { audioBitsPerSecond };

    try {
        return new MediaRecorder(stream, options);
    } catch {
        try {
            return mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        } catch {
            return new MediaRecorder(stream);
        }
    }
}
