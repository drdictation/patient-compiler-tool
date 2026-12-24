import { cleanPatientDisplayName, normalizePatientName } from './patient-name';

export interface PatientMatchOption {
    id: string;
    display_name: string;
    normalized_name: string;
    referring_doctor?: string | null;
    date_of_birth?: string | null;
    medicare_number?: string | null;
}

export interface ScheduleIdentifiers {
    dob?: string | null;
    rawDob?: string | null;
    medicare?: string | null;
    urn?: string | null;
    phone?: string | null;
}

export interface SchedulePatientEntry {
    rawText: string;
    surname: string;
    firstName: string;
    fullDisplayName: string;
    notes?: string | null;
    appointmentTime?: string | null;
    identifiers?: ScheduleIdentifiers;
}

export interface ParseScheduleTextResult {
    entries: SchedulePatientEntry[];
    unparsedLines: string[];
    skippedHeaderLines: string[];
    confidence: 'high' | 'low';
}

export type MatchStatus = 'exact' | 'ambiguous' | 'conflict' | 'new';

export interface MatchResolution {
    entry: SchedulePatientEntry;
    status: MatchStatus;
    candidates: PatientMatchOption[];
    selectedPatientId: string | null;
    matchReason?: string;
    conflictReason?: string;
    isCreatingNew?: boolean;
}

const MONTH_MAP: Record<string, number> = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12,
};

const TABLE_HEADER_WORDS = new Set([
    'time', 'appt', 'appointment', 'appointments', 'patient', 'patients',
    'patient name', 'name', 'surname', 'firstname', 'first name', 'given name',
    'dob', 'date of birth', 'birth', 'born', 'medicare', 'medicare no',
    'medicare number', 'irn', 'ur', 'urn', 'mrn', 'id', 'patient id',
    'notes', 'note', 'comment', 'comments', 'type', 'status', 'doctor',
    'dr', 'clinician', 'provider', 'location', 'site', 'room', 'phone',
    'mobile', 'age', 'sex', 'gender', 'fee', 'billing', 'procedure',
    'indication', 'referral', 'referrer', 'referring doctor', 'duration',
]);

const CLINIC_HEADER_PATTERNS: RegExp[] = [
    /\b(?:dr\s+)?chamara(?:\s+basnayake)?\b/i,
    /\bbasnayake\b/i,
    /\beast\s+melb(?:ourne)?\b/i,
    /\bepworth\b/i,
    /\bst\.?\s*vincent(?:'?s)?\b/i,
    /\bcabrini\b/i,
    /\bmonash\b/i,
    /\b(?:endoscopy|consulting|morning|afternoon|daily|theatre|procedure|scope|appointment)\s+(?:list|schedule|roster|session)\b/i,
    /^(?:telehealth(?:\s+video)?|phone(?:\s+consult)?|video(?:\s+consult)?|consulting|lunch|break|admin|blocked|unavailable|meeting|theatre|closed|available|reserved|unbooked|no\s+appointments?)$/i,
];

const NOISE_NAME_PHRASES = new Set([
    'telehealth video',
    'phone consult',
    'video consult',
    'east melbourne',
    'east melb',
    'endoscopy list',
    'morning list',
    'afternoon list',
    'daily schedule',
    'appointment list',
    'patient name',
    'date of birth',
    'new consult',
    'follow up',
    'aged pensioner',
    'bulk bill',
    'no gap',
    'lunch break',
    'chamara basnayake',
    'dr chamara',
]);

const NON_NAME_CELL_WORDS = new Set([
    'telehealth', 'video', 'phone', 'review', 'new', 'consult', 'consultation',
    'colonoscopy', 'gastroscopy', 'endoscopy', 'scope', 'ercp', 'capsule',
    'ibd', 'infusion', 'booked', 'arrived', 'confirmed', 'completed', 'cancelled',
    'pending', 'dna', 'room', 'theatre', 'morning', 'afternoon', 'f/u',
]);

const CLINICAL_NOTE_SPLIT_RE = /\s+(?=(?:rv\s+in\b|review\b|new\s+consult\b|new\s+pt\b|new\s+patient\b|f\/u\b|follow[\s-]+up\b|aged\s+pensioner\b|pensioner\b|bulk\s+bill\b|telehealth\b|phone\b|video\b|colonoscopy\b|gastroscopy\b|scope\b|endoscopy\b|ercp\b|capsule\b|ibd\b|infusion\b|ref\s*:))/i;

function isValidCalendarDate(year: number, month: number, day: number, allowRecentYear: boolean): boolean {
    const currentYear = new Date().getFullYear();
    if (year < 1900 || year > currentYear) return false;
    if (!allowRecentYear && year >= currentYear - 1) return false;
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;

    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    );
}

function formatIsoDate(year: number, month: number, day: number): string {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Normalizes a date string to ISO YYYY-MM-DD after validating the calendar date.
 * When `allowRecentYear` is false, rejects years within the current/prior year to avoid mistaking appointment dates for DOB.
 */
export function normalizeScheduleDob(
    raw: string | null | undefined,
    options?: { allowRecentYear?: boolean }
): string | null {
    if (!raw) return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('0000-00-00')) return null;

    const allowRecentYear = options?.allowRecentYear ?? true;

    const isoMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/);
    if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        return isValidCalendarDate(year, month, day, allowRecentYear)
            ? formatIsoDate(year, month, day)
            : null;
    }

    const dmyFullMatch = trimmed.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (dmyFullMatch) {
        const day = Number(dmyFullMatch[1]);
        const month = Number(dmyFullMatch[2]);
        const year = Number(dmyFullMatch[3]);
        return isValidCalendarDate(year, month, day, allowRecentYear)
            ? formatIsoDate(year, month, day)
            : null;
    }

    const dmyShortMatch = trimmed.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2})$/);
    if (dmyShortMatch) {
        const day = Number(dmyShortMatch[1]);
        const month = Number(dmyShortMatch[2]);
        const yy = Number(dmyShortMatch[3]);
        const currentTwoDigit = new Date().getFullYear() % 100;
        const year = yy > currentTwoDigit ? 1900 + yy : 2000 + yy;
        return isValidCalendarDate(year, month, day, allowRecentYear)
            ? formatIsoDate(year, month, day)
            : null;
    }

    const namedMonthMatch = trimmed.match(/^(\d{1,2})[\s\-]+([A-Za-z]+),?[\s\-]+(\d{4})$/);
    if (namedMonthMatch) {
        const day = Number(namedMonthMatch[1]);
        const month = MONTH_MAP[namedMonthMatch[2].toLowerCase()];
        const year = Number(namedMonthMatch[3]);
        if (!month) return null;
        return isValidCalendarDate(year, month, day, allowRecentYear)
            ? formatIsoDate(year, month, day)
            : null;
    }

    return null;
}

/**
 * Normalizes an Australian Medicare number (10-digit card number or 11-digit card + IRN).
 */
export function normalizeMedicareNumber(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = raw.replace(/[\s\-\/]+/g, '');
    if (!/^[2-6]\d{9,10}$/.test(digits)) return null;
    return digits;
}

/**
 * Compares two Medicare numbers, enforcing strict IRN matching when both carry the 11th digit.
 */
export function compareMedicareNumbers(
    a: string | null | undefined,
    b: string | null | undefined
): 'match' | 'compatible' | 'mismatch' | 'unknown' {
    const normA = normalizeMedicareNumber(a);
    const normB = normalizeMedicareNumber(b);
    if (!normA || !normB) return 'unknown';

    if (normA.slice(0, 10) !== normB.slice(0, 10)) {
        return 'mismatch';
    }

    if (normA.length === 11 && normB.length === 11) {
        return normA === normB ? 'match' : 'mismatch';
    }

    return 'compatible';
}

function titleCaseSegment(seg: string): string {
    if (!seg) return seg;
    if (/^MC[A-Z]{2,}$/.test(seg)) {
        return 'Mc' + seg.charAt(2).toUpperCase() + seg.slice(3).toLowerCase();
    }
    return seg.charAt(0).toUpperCase() + seg.slice(1).toLowerCase();
}

/**
 * Converts ALL-CAPS surname/name tokens to clean title case while preserving mixed-case names.
 */
export function formatNamePartCasing(token: string): string {
    const trimmed = token.trim();
    if (!trimmed) return '';
    // Preserve tokens that already contain lowercase letters (e.g. McCarthy, de Silva)
    if (/[a-z]/.test(trimmed)) return trimmed;
    if (!/[A-Z]/.test(trimmed)) return trimmed;

    return trimmed
        .split(/([-'])/)
        .map((part) => (part === '-' || part === "'" ? part : titleCaseSegment(part)))
        .join('');
}

function formatNamePhrase(phrase: string): string {
    return phrase
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(formatNamePartCasing)
        .join(' ');
}

function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'");
}

/**
 * Extracts tabular rows from HTML clipboard payloads into tab-delimited plain text lines.
 */
export function extractHtmlTableText(html: string): string {
    if (!html || !html.trim()) return '';

    if (typeof DOMParser !== 'undefined') {
        try {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const rows = Array.from(doc.querySelectorAll('tr'));
            if (rows.length > 0) {
                const lines = rows
                    .map((row) => {
                        const cells = Array.from(row.querySelectorAll('th, td'))
                            .map((cell) => (cell.textContent || '').replace(/\s+/g, ' ').trim())
                            .filter(Boolean);
                        return cells.join('\t');
                    })
                    .filter(Boolean);
                if (lines.length > 0) return lines.join('\n');
            }
            return (doc.body?.textContent || '').trim();
        } catch {
            // Fall through to regex fallback
        }
    }

    const rowMatches = Array.from(html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi));
    if (rowMatches.length > 0) {
        const lines = rowMatches
            .map((rowMatch) => {
                const cellMatches = Array.from(rowMatch[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi));
                const cells = cellMatches
                    .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim())
                    .filter(Boolean);
                return cells.join('\t');
            })
            .filter(Boolean);
        if (lines.length > 0) return lines.join('\n');
    }

    return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
}

function isAllCapsWord(word: string): boolean {
    const letters = word.replace(/[^A-Za-z]/g, '');
    return letters.length >= 2 && letters === letters.toUpperCase() && /[A-Z]/.test(letters);
}

function isTableHeaderLine(line: string): boolean {
    const tokens = line
        .split(/[\t|,/]+|\s{2,}/)
        .map((t) => t.trim().toLowerCase().replace(/[:#]/g, ''))
        .filter(Boolean);

    if (tokens.length >= 2 && tokens.every((t) => TABLE_HEADER_WORDS.has(t))) {
        return true;
    }

    const spaceTokens = line
        .trim()
        .toLowerCase()
        .replace(/[:#]/g, '')
        .split(/\s+/)
        .filter(Boolean);
    return spaceTokens.length >= 2 && spaceTokens.length <= 6 && spaceTokens.every((t) => TABLE_HEADER_WORDS.has(t));
}

function isStandaloneDateHeader(line: string): boolean {
    const cleaned = line
        .trim()
        .replace(/^(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)[,\s]+/i, '');

    if (normalizeScheduleDob(cleaned, { allowRecentYear: true })) return true;
    if (/^\d{1,2}\s+[A-Za-z]{3,9}(?:\s+\d{2,4})?$/.test(cleaned)) return true;
    if (/^[A-Za-z]{3,9}\s+\d{1,2}(?:,?\s+\d{4})?$/.test(cleaned)) return true;
    return false;
}

function isStandaloneTimeSlot(line: string): boolean {
    return /^\d{1,2}[:.]\d{2}\s*(?:am|pm)?(?:\s*[-–—]\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?)?$/i.test(line.trim());
}

function isHeaderOrNoiseLine(line: string): boolean {
    const trimmed = line.trim();
    if (!trimmed) return true;

    const alphaNumeric = trimmed.replace(/[^\p{L}\p{N}]/gu, '');
    if (alphaNumeric.length <= 1 || !/\p{L}/u.test(trimmed)) return true;

    if (isTableHeaderLine(trimmed)) return true;
    if (isStandaloneDateHeader(trimmed)) return true;
    if (isStandaloneTimeSlot(trimmed)) return true;

    let strippedClinic = trimmed;
    let matchedClinicPattern = false;
    for (const pattern of CLINIC_HEADER_PATTERNS) {
        const globalPattern = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
        if (globalPattern.test(strippedClinic)) {
            matchedClinicPattern = true;
            strippedClinic = strippedClinic.replace(globalPattern, ' ');
        }
    }
    if (matchedClinicPattern) {
        const remaining = strippedClinic
            .replace(/\b(?:clinic|consulting|list|schedule|roster|session|morning|afternoon|today|freemasons|hospital|suite|rooms|centre|center)\b/gi, ' ')
            .replace(/\b\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}\b/g, ' ')
            .replace(/[-–—|,:.\s\d/]+/g, '')
            .trim();
        if (!remaining) return true;
    }

    return false;
}

interface ExtractedFields {
    cleanedText: string;
    appointmentTime: string | null;
    identifiers: ScheduleIdentifiers;
    extractedNotes: string[];
}

function extractIdentifiersAndMeta(input: string): ExtractedFields {
    let working = input;
    let appointmentTime: string | null = null;
    let dob: string | null = null;
    let rawDob: string | null = null;
    let medicare: string | null = null;
    let urn: string | null = null;
    let phone: string | null = null;
    const extractedNotes: string[] = [];

    // Strip leading bullets/numbering
    working = working.replace(/^\s*(?:#?\d+[.)]\s+|[-•*▪◦]\s+)/, '');

    // Extract appointment time (e.g. 09:00, 9:30 am, 10:00 - 10:30)
    const timeMatch = working.match(/(?:^|\s)(\d{1,2}[:.]\d{2}\s*(?:am|pm)?(?:\s*[-–—]\s*\d{1,2}[:.]\d{2}\s*(?:am|pm)?)?)(?=\s|$|[|,;])/i);
    if (timeMatch) {
        appointmentTime = timeMatch[1].trim();
        working = working.replace(timeMatch[0], ' ');
    }

    // Labeled DOB (allows recent year, e.g. pediatric/recent DOB check)
    const labeledDobRe = /\b(?:DOB|D\.O\.B\.?|Born)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{1,2}[\s\-]+[A-Za-z]+,?[\s\-]+\d{4})\b/i;
    const labeledDobMatch = working.match(labeledDobRe);
    if (labeledDobMatch) {
        const candidateDob = normalizeScheduleDob(labeledDobMatch[1], { allowRecentYear: true });
        if (candidateDob) {
            dob = candidateDob;
            rawDob = labeledDobMatch[1].trim();
        }
        working = working.replace(labeledDobMatch[0], ' ');
    }

    // Labeled Medicare
    const labeledMedRe = /\b(?:Medicare(?:\s*(?:No\.?|Number|#))?|Med)\s*[:#\-]?\s*([2-6]\d{3}[\s\-\/]?\d{5}[\s\-\/]?\d(?:[\s\-\/]?\d)?)\b/i;
    const labeledMedMatch = working.match(labeledMedRe);
    if (labeledMedMatch) {
        const normalized = normalizeMedicareNumber(labeledMedMatch[1]);
        if (normalized) medicare = normalized;
        working = working.replace(labeledMedMatch[0], ' ');
    }

    // Formatted unlabeled Australian Medicare (e.g. 2123 45678 1 or 2123 45678 1/2)
    if (!medicare) {
        const unlabeledMedRe = /\b([2-6]\d{3}\s+\d{5}\s+\d(?:\s*[\/ ]\s*\d)?)\b/;
        const unlabeledMedMatch = working.match(unlabeledMedRe);
        if (unlabeledMedMatch) {
            const normalized = normalizeMedicareNumber(unlabeledMedMatch[1]);
            if (normalized) medicare = normalized;
            working = working.replace(unlabeledMedMatch[0], ' ');
        }
    }

    // Labeled UR / URN / MRN / Patient ID
    const urnRe = /\b(?:UR|URN|MRN|Pat(?:ient)?\s*ID)\s*[:#\-]?\s*([A-Z0-9]{4,12})\b/i;
    const urnMatch = working.match(urnRe);
    if (urnMatch) {
        urn = urnMatch[1].trim().toUpperCase();
        working = working.replace(urnMatch[0], ' ');
    }

    // Unlabeled DOB (rejects current/prior year to avoid treating today's list date as DOB)
    if (!dob) {
        const unlabeledDobRe = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}[\/\-.]\d{1,2}[\/\-.](?:19|20)\d{2}|\d{1,2}[\s\-]+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*[\s\-]+(?:19|20)\d{2})\b/i;
        const unlabeledDobMatch = working.match(unlabeledDobRe);
        if (unlabeledDobMatch) {
            const candidateDob = normalizeScheduleDob(unlabeledDobMatch[1], { allowRecentYear: false });
            if (candidateDob) {
                dob = candidateDob;
                rawDob = unlabeledDobMatch[1].trim();
                working = working.replace(unlabeledDobMatch[0], ' ');
            } else {
                // Remove recent appointment date so it doesn't pollute the name
                working = working.replace(unlabeledDobMatch[0], ' ');
            }
        }
    }

    // Australian mobile/landline phone numbers
    const phoneRe = /(?:\b04\d{2}[\s\-]?\d{3}[\s\-]?\d{3}\b|\(0[2378]\)\s*\d{4}[\s\-]?\d{4}\b|\b0[2378][\s\-]\d{4}[\s\-]\d{4}\b)/;
    const phoneMatch = working.match(phoneRe);
    if (phoneMatch) {
        phone = phoneMatch[0].trim();
        working = working.replace(phoneMatch[0], ' ');
    }

    // Age / sex tags such as (65F), (52M), 65yo F, 52 y/o M, (M), (F)
    const ageSexRe = /(?:\(\s*\d{1,3}\s*(?:yo|y\/o|yrs?)?\s*[MFX]?\s*\)|\(\s*[MF]\s*\)|\b\d{1,3}\s*(?:yo|y\/o|yrs?)\s*[MF]?\b)/gi;
    const ageSexMatches = working.match(ageSexRe);
    if (ageSexMatches) {
        for (const tag of ageSexMatches) {
            extractedNotes.push(tag.replace(/[()]/g, '').trim());
            working = working.replace(tag, ' ');
        }
    }

    return {
        cleanedText: working.replace(/\s+/g, ' ').trim(),
        appointmentTime,
        identifiers: {
            dob,
            rawDob,
            medicare,
            urn,
            phone,
        },
        extractedNotes,
    };
}

interface ParsedNameResult {
    firstName: string;
    surname: string;
    fullDisplayName: string;
}

function parseNameCandidate(rawName: string): ParsedNameResult | null {
    let candidate = rawName.trim().replace(/^[,;:\-–—|]+|[,;:\-–—|]+$/g, '').trim();
    if (!candidate) return null;

    // 1. Comma-separated: "SURNAME, Firstname [Middle]"
    if (candidate.includes(',')) {
        const parts = candidate.split(',').map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            const surname = formatNamePhrase(parts[0]);
            const firstPart = cleanPatientDisplayName(formatNamePhrase(parts.slice(1).join(' ')));
            const fullDisplayName = cleanPatientDisplayName(`${firstPart} ${surname}`);
            return buildValidatedName(firstPart, surname, fullDisplayName);
        }
    }

    // Strip leading honorifics before analyzing token casing
    candidate = cleanPatientDisplayName(candidate);
    const words = candidate.split(/\s+/).filter(Boolean);
    if (words.length < 2) return null;

    // 2. Leading ALL-CAPS surname(s) followed by Title-Case given name(s), e.g. "WHITE Christopher", "VAN DER BERG Anna"
    let leadingCapsCount = 0;
    while (leadingCapsCount < words.length && isAllCapsWord(words[leadingCapsCount])) {
        leadingCapsCount += 1;
    }
    if (leadingCapsCount >= 1 && leadingCapsCount < words.length) {
        const restHasLower = words.slice(leadingCapsCount).some((w) => /[a-z]/.test(w));
        if (restHasLower) {
            const surname = formatNamePhrase(words.slice(0, leadingCapsCount).join(' '));
            const firstName = formatNamePhrase(words.slice(leadingCapsCount).join(' '));
            const fullDisplayName = cleanPatientDisplayName(`${firstName} ${surname}`);
            return buildValidatedName(firstName, surname, fullDisplayName);
        }
    }

    // 3. Leading Title-Case given name(s) followed by trailing ALL-CAPS surname(s), e.g. "Jennifer BROWN"
    let trailingCapsCount = 0;
    while (
        trailingCapsCount < words.length &&
        isAllCapsWord(words[words.length - 1 - trailingCapsCount])
    ) {
        trailingCapsCount += 1;
    }
    if (trailingCapsCount >= 1 && trailingCapsCount < words.length) {
        const prefixHasLower = words.slice(0, words.length - trailingCapsCount).some((w) => /[a-z]/.test(w));
        if (prefixHasLower) {
            const firstName = formatNamePhrase(words.slice(0, words.length - trailingCapsCount).join(' '));
            const surname = formatNamePhrase(words.slice(words.length - trailingCapsCount).join(' '));
            const fullDisplayName = cleanPatientDisplayName(`${firstName} ${surname}`);
            return buildValidatedName(firstName, surname, fullDisplayName);
        }
    }

    // 4. Standard "Firstname [Middle] Lastname" (or ALL CAPS "JOHN SMITH")
    const formattedWords = words.map(formatNamePartCasing);
    const surname = formattedWords[formattedWords.length - 1];
    const firstName = formattedWords.slice(0, -1).join(' ');
    const fullDisplayName = cleanPatientDisplayName(formattedWords.join(' '));
    return buildValidatedName(firstName, surname, fullDisplayName);
}

function buildValidatedName(firstName: string, surname: string, fullDisplayName: string): ParsedNameResult | null {
    const cleanFull = cleanPatientDisplayName(fullDisplayName).replace(/\s+/g, ' ').trim();
    const tokens = cleanFull.split(/\s+/).filter(Boolean);
    if (tokens.length < 2) return null;

    // Reject if any token contains digits or lacks letters
    for (const token of tokens) {
        if (/\d/.test(token)) return null;
        if (!/^[\p{L}'’.\-]+$/u.test(token)) return null;
    }

    const alphaTokens = tokens.filter((t) => /\p{L}/u.test(t));
    if (alphaTokens.length < 2) return null;

    const normalizedLower = normalizePatientName(cleanFull).toLowerCase();
    if (NOISE_NAME_PHRASES.has(normalizedLower)) return null;

    return {
        firstName: firstName.trim(),
        surname: surname.trim(),
        fullDisplayName: cleanFull,
    };
}

function isPureNameCell(cell: string): boolean {
    const cleaned = cleanPatientDisplayName(cell).trim();
    if (!cleaned || /\d/.test(cleaned)) return false;
    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length === 0 || words.length > 4) return false;
    const lower = cleaned.toLowerCase();
    if (TABLE_HEADER_WORDS.has(lower) || NOISE_NAME_PHRASES.has(lower)) return false;
    if (words.some((w) => NON_NAME_CELL_WORDS.has(w.toLowerCase()))) return false;
    return words.every((w) => /^[\p{L}'’.\-,]+$/u.test(w));
}

function parseTabularLine(rawText: string, meta: ExtractedFields): SchedulePatientEntry | null {
    const rawCells = rawText
        .split(/\t|\||(?:\s{2,})/)
        .map((c) => c.trim())
        .filter(Boolean);

    if (rawCells.length < 2) return null;

    // Extract meta across cells while preserving cell boundaries
    const cellMetas = rawCells.map((c) => extractIdentifiersAndMeta(c));
    const combinedIdentifiers: ScheduleIdentifiers = { ...meta.identifiers };
    let appointmentTime = meta.appointmentTime;
    const notesParts: string[] = [];

    const cleanedCells: string[] = [];
    for (const cm of cellMetas) {
        if (!appointmentTime && cm.appointmentTime) appointmentTime = cm.appointmentTime;
        if (!combinedIdentifiers.dob && cm.identifiers.dob) {
            combinedIdentifiers.dob = cm.identifiers.dob;
            combinedIdentifiers.rawDob = cm.identifiers.rawDob;
        }
        if (!combinedIdentifiers.medicare && cm.identifiers.medicare) {
            combinedIdentifiers.medicare = cm.identifiers.medicare;
        }
        if (!combinedIdentifiers.urn && cm.identifiers.urn) {
            combinedIdentifiers.urn = cm.identifiers.urn;
        }
        if (!combinedIdentifiers.phone && cm.identifiers.phone) {
            combinedIdentifiers.phone = cm.identifiers.phone;
        }
        if (cm.extractedNotes.length > 0) {
            notesParts.push(...cm.extractedNotes);
        }
        cleanedCells.push(cm.cleanedText);
    }

    let parsedName: ParsedNameResult | null = null;
    const usedCellIndices = new Set<number>();

    // First look for a single cell that already contains a complete name (2+ words or comma-separated)
    for (let i = 0; i < cleanedCells.length; i += 1) {
        const cell = cleanedCells[i];
        if (!cell || !isPureNameCell(cell)) continue;
        if (cell.includes(',') || cell.split(/\s+/).length >= 2) {
            const attempt = parseNameCandidate(cell);
            if (attempt) {
                parsedName = attempt;
                usedCellIndices.add(i);
                break;
            }
        }
    }

    // Next check adjacent single/short name cells (e.g. "SMITH \t John")
    if (!parsedName) {
        for (let i = 0; i < cleanedCells.length - 1; i += 1) {
            const c1 = cleanedCells[i];
            const c2 = cleanedCells[i + 1];
            if (!c1 || !c2 || !isPureNameCell(c1) || !isPureNameCell(c2)) continue;
            const combined = isAllCapsWord(c1.split(/\s+/)[0] || '') ? `${c1}, ${c2}` : `${c1} ${c2}`;
            const attempt = parseNameCandidate(combined);
            if (attempt) {
                parsedName = attempt;
                usedCellIndices.add(i);
                usedCellIndices.add(i + 1);
                break;
            }
        }
    }

    if (!parsedName) return null;

    for (let i = 0; i < cleanedCells.length; i += 1) {
        if (usedCellIndices.has(i)) continue;
        const leftover = cleanedCells[i].replace(/^[,;:\-–—]+|[,;:\-–—]+$/g, '').trim();
        if (leftover) notesParts.push(leftover);
    }

    const hasIdentifier = Boolean(
        combinedIdentifiers.dob ||
        combinedIdentifiers.medicare ||
        combinedIdentifiers.urn ||
        combinedIdentifiers.phone
    );

    return {
        rawText,
        surname: parsedName.surname,
        firstName: parsedName.firstName,
        fullDisplayName: parsedName.fullDisplayName,
        notes: notesParts.length > 0 ? notesParts.join(' • ') : null,
        appointmentTime,
        identifiers: hasIdentifier ? combinedIdentifiers : undefined,
    };
}

function splitInlineNameAndNotes(text: string): { namePart: string; notes: string[] } {
    let working = text.trim();
    const notes: string[] = [];

    // Extract bracketed/parenthesized annotations
    const bracketRe = /(?:\[([^\]]+)\]|\(([^)]+)\))/g;
    working = working.replace(bracketRe, (_, sq, paren) => {
        const inner = (sq || paren || '').trim();
        if (inner) notes.push(inner);
        return ' ';
    }).replace(/\s+/g, ' ').trim();

    // Split off fee annotations like "$245 rv in 3.5 months"
    const feeIdx = working.search(/\$\d+/);
    if (feeIdx > 0) {
        notes.push(working.slice(feeIdx).trim());
        working = working.slice(0, feeIdx).trim();
    }

    // Split off semicolon, pipe, or spaced dash delimiters (" - ", " – ", " — ")
    const delimMatch = working.match(/\s*(?:[;|]|(?:\s+[-–—]\s+))\s*/);
    if (delimMatch && delimMatch.index !== undefined && delimMatch.index > 0) {
        const after = working.slice(delimMatch.index + delimMatch[0].length).trim();
        if (after) notes.push(after);
        working = working.slice(0, delimMatch.index).trim();
    }

    // Split off trailing clinical note keywords after at least two name words
    const clinicalMatch = working.match(CLINICAL_NOTE_SPLIT_RE);
    if (clinicalMatch && clinicalMatch.index !== undefined && clinicalMatch.index > 0) {
        const candidatePrefix = working.slice(0, clinicalMatch.index).trim();
        if (candidatePrefix.split(/\s+/).length >= 2) {
            const after = working.slice(clinicalMatch.index).trim();
            if (after) notes.push(after);
            working = candidatePrefix;
        }
    }

    return { namePart: working, notes };
}

function parseSingleScheduleLine(rawText: string): SchedulePatientEntry | null {
    const meta = extractIdentifiersAndMeta(rawText);

    // Prefer tabular extraction when the line has tab, pipe, or wide multi-space columns
    if (/\t|\||\s{2,}/.test(rawText)) {
        const tabEntry = parseTabularLine(rawText, meta);
        if (tabEntry) return tabEntry;
    }

    const { namePart, notes } = splitInlineNameAndNotes(meta.cleanedText);
    const parsedName = parseNameCandidate(namePart);
    if (!parsedName) return null;

    const allNotes = [...notes, ...meta.extractedNotes].filter(Boolean);
    const hasIdentifier = Boolean(
        meta.identifiers.dob ||
        meta.identifiers.medicare ||
        meta.identifiers.urn ||
        meta.identifiers.phone
    );

    return {
        rawText,
        surname: parsedName.surname,
        firstName: parsedName.firstName,
        fullDisplayName: parsedName.fullDisplayName,
        notes: allNotes.length > 0 ? allNotes.join(' • ') : null,
        appointmentTime: meta.appointmentTime,
        identifiers: hasIdentifier ? meta.identifiers : undefined,
    };
}

/**
 * Deterministically parses pasted clinic/endoscopy schedules using regex rules ($0).
 */
export function parseScheduleText(rawText: string): ParseScheduleTextResult {
    const normalizedText = (rawText || '').replace(/\r\n?/g, '\n');
    const lines = normalizedText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

    const entries: SchedulePatientEntry[] = [];
    const unparsedLines: string[] = [];
    const skippedHeaderLines: string[] = [];
    const seenKeys = new Set<string>();

    for (const line of lines) {
        if (isHeaderOrNoiseLine(line)) {
            skippedHeaderLines.push(line);
            continue;
        }

        const entry = parseSingleScheduleLine(line);
        if (!entry) {
            unparsedLines.push(line);
            continue;
        }

        const dedupKey = `${normalizePatientName(entry.fullDisplayName)}|${entry.identifiers?.dob || ''}`;
        if (!seenKeys.has(dedupKey)) {
            seenKeys.add(dedupKey);
            entries.push(entry);
        }
    }

    const confidence: 'high' | 'low' =
        entries.length > 0 && (unparsedLines.length === 0 || entries.length >= unparsedLines.length)
            ? 'high'
            : 'low';

    return {
        entries,
        unparsedLines,
        skippedHeaderLines,
        confidence,
    };
}

function normalizeForMatch(name: string): string {
    return normalizePatientName(name)
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

function levenshtein(a: string, b: string): number {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;

    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    const curr = new Array<number>(b.length + 1);

    for (let i = 1; i <= a.length; i += 1) {
        curr[0] = i;
        for (let j = 1; j <= b.length; j += 1) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
        }
        for (let j = 0; j <= b.length; j += 1) {
            prev[j] = curr[j];
        }
    }

    return prev[b.length];
}

interface CandidateEval {
    patient: PatientMatchOption;
    dobStatus: 'match' | 'mismatch' | 'unknown';
    medicareStatus: 'match' | 'compatible' | 'mismatch' | 'unknown';
    hasConflict: boolean;
    isVerified: boolean;
    conflictReason: string | null;
    matchReason: string | null;
}

function evaluateCandidate(
    entryDob: string | null,
    entryMedicare: string | null,
    patient: PatientMatchOption
): CandidateEval {
    const patientDob = normalizeScheduleDob(patient.date_of_birth, { allowRecentYear: true });
    let dobStatus: 'match' | 'mismatch' | 'unknown' = 'unknown';
    if (entryDob && patientDob) {
        dobStatus = entryDob === patientDob ? 'match' : 'mismatch';
    }

    const medicareStatus = compareMedicareNumbers(entryMedicare, patient.medicare_number);
    const hasConflict = dobStatus === 'mismatch' || medicareStatus === 'mismatch';
    const isVerified = !hasConflict && (dobStatus === 'match' || medicareStatus === 'match');

    const conflictReasons: string[] = [];
    if (dobStatus === 'mismatch') {
        conflictReasons.push(`DOB mismatch (list: ${entryDob} vs record: ${patientDob})`);
    }
    if (medicareStatus === 'mismatch') {
        const normEntry = normalizeMedicareNumber(entryMedicare);
        const normPatient = normalizeMedicareNumber(patient.medicare_number);
        conflictReasons.push(`Medicare mismatch (list: ${normEntry} vs record: ${normPatient})`);
    }

    const verifyReasons: string[] = [];
    if (dobStatus === 'match') verifyReasons.push('DOB');
    if (medicareStatus === 'match') verifyReasons.push('Medicare');

    return {
        patient,
        dobStatus,
        medicareStatus,
        hasConflict,
        isVerified,
        conflictReason: conflictReasons.length > 0 ? conflictReasons.join('; ') : null,
        matchReason: verifyReasons.length > 0 ? `Verified by name + ${verifyReasons.join(' + ')}` : null,
    };
}

function isFirstNameSimilar(entryFirst: string, patientFirst: string): boolean {
    if (!entryFirst || !patientFirst) return false;
    if (entryFirst === patientFirst) return true;
    // Initial or prefix match (e.g. C -> Christopher, Chris -> Christopher, Liz -> Elizabeth)
    if (entryFirst.length === 1 && patientFirst.startsWith(entryFirst)) return true;
    if (patientFirst.length === 1 && entryFirst.startsWith(patientFirst)) return true;
    if (
        (entryFirst.length >= 3 && patientFirst.startsWith(entryFirst)) ||
        (patientFirst.length >= 3 && entryFirst.startsWith(patientFirst))
    ) {
        return true;
    }
    if (entryFirst.length >= 4 && patientFirst.length >= 4 && levenshtein(entryFirst, patientFirst) <= 1) {
        return true;
    }
    return false;
}

/**
 * Matches parsed schedule entries against the patient directory with strict identifier validation.
 * Only auto-selects unambiguous full-name matches without identifier conflicts.
 */
export function matchScheduleEntries(
    entries: SchedulePatientEntry[],
    patients: PatientMatchOption[]
): MatchResolution[] {
    const indexedPatients = patients.map((p) => {
        const normDisplay = normalizeForMatch(p.display_name);
        const normStored = normalizeForMatch(p.normalized_name);
        const tokens = normDisplay.split(' ').filter(Boolean);
        return {
            patient: p,
            normDisplay,
            normStored,
            tokens,
            firstToken: tokens[0] || '',
            lastToken: tokens.length > 1 ? tokens[tokens.length - 1] : '',
        };
    });

    return entries.map((entry) => {
        const entryNorm = normalizeForMatch(entry.fullDisplayName || '');
        const entryReversedNorm =
            entry.surname && entry.firstName
                ? normalizeForMatch(`${entry.surname} ${entry.firstName}`)
                : '';

        const entryDob = normalizeScheduleDob(entry.identifiers?.dob, { allowRecentYear: true });
        const entryMedicare = normalizeMedicareNumber(entry.identifiers?.medicare);

        const exactMatches = entryNorm
            ? indexedPatients
                  .filter(
                      (ip) =>
                          ip.normDisplay === entryNorm ||
                          ip.normStored === entryNorm ||
                          (entryReversedNorm &&
                              (ip.normDisplay === entryReversedNorm || ip.normStored === entryReversedNorm))
                  )
                  .map((ip) => ip.patient)
            : [];

        if (exactMatches.length > 0) {
            const evals = exactMatches.map((p) => evaluateCandidate(entryDob, entryMedicare, p));
            const verified = evals.filter((e) => e.isVerified);
            const nonConflicting = evals.filter((e) => !e.hasConflict);
            const conflicting = evals.filter((e) => e.hasConflict);

            if (verified.length === 1) {
                return {
                    entry,
                    status: 'exact',
                    candidates: [verified[0].patient],
                    selectedPatientId: verified[0].patient.id,
                    matchReason: verified[0].matchReason || 'Verified exact match',
                };
            }

            if (verified.length > 1) {
                return {
                    entry,
                    status: 'ambiguous',
                    candidates: verified.map((v) => v.patient),
                    selectedPatientId: null,
                };
            }

            if (exactMatches.length === 1 && conflicting.length === 1) {
                return {
                    entry,
                    status: 'conflict',
                    candidates: exactMatches,
                    selectedPatientId: null,
                    conflictReason: conflicting[0].conflictReason || 'Identifier mismatch',
                };
            }

            if (exactMatches.length === 1 && nonConflicting.length === 1) {
                return {
                    entry,
                    status: 'exact',
                    candidates: exactMatches,
                    selectedPatientId: exactMatches[0].id,
                    matchReason: 'Exact full-name match',
                };
            }

            const ordered = [...nonConflicting, ...conflicting].map((e) => e.patient);
            if (nonConflicting.length === 0) {
                return {
                    entry,
                    status: 'conflict',
                    candidates: ordered,
                    selectedPatientId: null,
                    conflictReason: conflicting[0]?.conflictReason || 'Identifier mismatch',
                };
            }

            return {
                entry,
                status: 'ambiguous',
                candidates: ordered,
                selectedPatientId: null,
            };
        }

        // Step B: Safe candidate search (never auto-select)
        const entryTokens = entryNorm.split(' ').filter(Boolean);
        const entryFirst = normalizeForMatch(entry.firstName || '').split(' ').filter(Boolean)[0] || entryTokens[0] || '';
        const entrySurname =
            normalizeForMatch(entry.surname || '').split(' ').filter(Boolean).at(-1) ||
            (entryTokens.length > 1 ? entryTokens[entryTokens.length - 1] : '');

        const rankedTier1: PatientMatchOption[] = [];
        const rankedTier2: PatientMatchOption[] = [];
        const rankedTier3: PatientMatchOption[] = [];
        const seenIds = new Set<string>();

        for (const ip of indexedPatients) {
            const evalRes = evaluateCandidate(entryDob, entryMedicare, ip.patient);
            if (evalRes.hasConflict) continue;

            const surnameExact = Boolean(entrySurname && (ip.lastToken === entrySurname || ip.tokens.includes(entrySurname)));
            const surnameFuzzy = Boolean(
                entrySurname &&
                entrySurname.length >= 4 &&
                ip.lastToken.length >= 4 &&
                levenshtein(entrySurname, ip.lastToken) <= 1
            );
            const firstSim = isFirstNameSimilar(entryFirst, ip.firstToken);

            // 1. Identifier match (DOB + similar/matching name part, or strict 11-digit Medicare match)
            if (
                evalRes.medicareStatus === 'match' ||
                (evalRes.dobStatus === 'match' && (surnameExact || surnameFuzzy || firstSim))
            ) {
                if (!seenIds.has(ip.patient.id)) {
                    seenIds.add(ip.patient.id);
                    rankedTier1.push(ip.patient);
                }
                continue;
            }

            // 2. Exact surname match
            if (surnameExact) {
                if (!seenIds.has(ip.patient.id)) {
                    seenIds.add(ip.patient.id);
                    if (firstSim) {
                        rankedTier2.push(ip.patient);
                    } else {
                        rankedTier3.push(ip.patient);
                    }
                }
            }
        }

        const surnameMatched = [...rankedTier1, ...rankedTier2, ...rankedTier3];
        if (surnameMatched.length > 0) {
            return {
                entry,
                status: 'ambiguous',
                candidates: surnameMatched,
                selectedPatientId: null,
            };
        }

        // 3. Only if no surname matches: small surname typo (Levenshtein <= 1, len >= 4) + matching/prefix first name (>= 3 chars)
        const fuzzyCandidates: PatientMatchOption[] = [];
        if (entrySurname.length >= 4 && entryFirst.length >= 3) {
            for (const ip of indexedPatients) {
                const evalRes = evaluateCandidate(entryDob, entryMedicare, ip.patient);
                if (evalRes.hasConflict) continue;
                if (ip.lastToken.length < 4 || ip.firstToken.length < 3) continue;

                const surnameDist = levenshtein(entrySurname, ip.lastToken);
                const firstExactOrPrefix =
                    ip.firstToken === entryFirst ||
                    ip.firstToken.startsWith(entryFirst) ||
                    entryFirst.startsWith(ip.firstToken);

                if (surnameDist <= 1 && firstExactOrPrefix) {
                    fuzzyCandidates.push(ip.patient);
                }
            }
        }

        if (fuzzyCandidates.length > 0) {
            return {
                entry,
                status: 'ambiguous',
                candidates: fuzzyCandidates,
                selectedPatientId: null,
            };
        }

        return {
            entry,
            status: 'new',
            candidates: [],
            selectedPatientId: null,
        };
    });
}
