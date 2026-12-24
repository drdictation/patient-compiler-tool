export type AiConsentStatus = 'consented' | 'unclear' | 'missing';

export interface AiConsentResult {
    status: AiConsentStatus;
    snippet: string | null;
}

const MAX_SCAN_CHARS = 3000;
const REPLY_WINDOW_CHARS = 220;

// Fuzzy/STT-tolerant patterns for the doctor's AI consent script
const PROMPT_PATTERNS: RegExp[] = [
    /(?:i\s+use|i'm\s+using|i\s+am\s+using|are\s+you\s+using|use\s+like)\s+(?:an?\s+|like\s+an?\s+)?(?:ai|a\.i\.|artificial\s+intelligence)\s+(?:note[\s-]*tak(?:ing|er)?|note|scribe|transcrib\w*|tool|system)/i,
    /(?:ai|a\.i\.|artificial\s+intelligence)\s+note[\s-]*tak(?:ing|er)?\s+tool/i,
    /(?:ai|a\.i\.)\s+note[\s-]*(?:is\s+that|okay|ok|alright)/i,
    /(?:get\s+your\s+permission|permission\s+to\s+use).{0,60}(?:ai|a\.i\.|artificial\s+intelligence|note[\s-]*tak|scribe|transcrib)/i,
    /(?:record|transcrib)\w*\s+(?:this|our)\s+(?:consult|appointment|conversation|session).{0,40}(?:okay|ok|alright|fine|mind)/i,
    /(?:mind\s+if\s+i|okay\s+if\s+i|ok\s+if\s+i)\s+(?:use\s+)?(?:an?\s+)?(?:ai|a\.i\.|scribe|note[\s-]*tak|record)/i,
];

// Affirmative patient reply tokens (checked in the window after the prompt)
const AFFIRMATIVE_REPLY_RE =
    /\b(?:yes|yeah|yep|yup|sure|that'?s\s+fine|fine|all\s+good|alright|all\s+right|absolutely|of\s+course|no\s+problem|no\s+worries|go\s+ahead|great|sounds\s+good|happy\s+with\s+that|okay|ok)\b/i;

// Strong negative phrases (unless overridden by "but that's fine" / "that's okay")
const NEGATIVE_REPLY_RE =
    /\b(?:rather\s+not|prefer\s+not|don'?t\s+want|do\s+not\s+want|not\s+comfortable|not\s+okay|not\s+ok|please\s+don'?t|turn\s+it\s+off|stop\s+recording)\b/i;

// Normalized fuzzy fallback: check if "ai" + "note" appear close together in first 3000 chars
const FUZZY_NEAR_RE = /\b(?:ai|a\.i\.|artificial\s+intelligence)\b.{0,35}\b(?:note|notes|scribe|transcrib|tool|record)/i;

function normalizeText(raw: string): string {
    return raw.slice(0, MAX_SCAN_CHARS).replace(/\s+/g, ' ').trim();
}

function getLatestTranscriptText(encounter: {
    artifacts?: Array<{
        artifact_type: string;
        current_version: number;
        versions: Array<{ version_number: number; content: string }>;
    }>;
    source_records?: Array<{ transcription?: string }>;
}): string {
    const rawArt = encounter.artifacts?.find(a => a.artifact_type === 'RAW_TRANSCRIPT');
    const latestVer =
        rawArt?.versions.find(v => v.version_number === rawArt.current_version) ||
        rawArt?.versions[0];
    if (latestVer?.content) return latestVer.content;

    const firstDictation = encounter.source_records?.find(r => r.transcription && r.transcription.trim().length > 0);
    return firstDictation?.transcription || '';
}

export function detectAiConsent(transcript: string): AiConsentResult {
    if (!transcript || transcript.trim().length === 0) {
        return { status: 'missing', snippet: null };
    }

    const head = normalizeText(transcript);

    let match: RegExpMatchArray | null = null;
    for (const pattern of PROMPT_PATTERNS) {
        match = head.match(pattern);
        if (match) break;
    }

    if (!match) {
        match = head.match(FUZZY_NEAR_RE);
    }

    if (!match || match.index === undefined) {
        return { status: 'missing', snippet: null };
    }

    const matchStart = match.index;
    const matchEnd = matchStart + match[0].length;
    const afterText = head.slice(matchEnd, matchEnd + REPLY_WINDOW_CHARS);

    const snippetStart = Math.max(0, matchStart - 40);
    const snippetEnd = Math.min(head.length, matchEnd + 110);
    const snippet = head.slice(snippetStart, snippetEnd).trim();

    const hasNegative = NEGATIVE_REPLY_RE.test(afterText);
    const hasAffirmative = AFFIRMATIVE_REPLY_RE.test(afterText);

    if (hasNegative && !/but\s+(?:that'?s\s+)?(?:fine|okay|ok|alright|good)/i.test(afterText)) {
        return { status: 'unclear', snippet };
    }

    if (hasAffirmative) {
        return { status: 'consented', snippet };
    }

    return { status: 'unclear', snippet };
}

export function detectAiConsentForEncounter(encounter: {
    artifacts?: Array<{
        artifact_type: string;
        current_version: number;
        versions: Array<{ version_number: number; content: string }>;
    }>;
    source_records?: Array<{ transcription?: string }>;
}): AiConsentResult | null {
    const text = getLatestTranscriptText(encounter);
    if (!text) return null;
    return detectAiConsent(text);
}

export function detectAiConsentForTimeline(
    timeline: Array<{
        encounter_date: string;
        artifacts?: Array<{
            artifact_type: string;
            current_version: number;
            versions: Array<{ version_number: number; content: string }>;
        }>;
        source_records?: Array<{ transcription?: string }>;
    }>
): (AiConsentResult & { encounterDate: string }) | null {
    // Check earliest encounter with a transcript first (new consult),
    // falling back to any encounter with a transcript if needed.
    const sortedAsc = [...timeline].sort(
        (a, b) => new Date(a.encounter_date).getTime() - new Date(b.encounter_date).getTime()
    );
    for (const enc of sortedAsc) {
        const res = detectAiConsentForEncounter(enc);
        if (res) {
            return { ...res, encounterDate: enc.encounter_date };
        }
    }
    return null;
}
