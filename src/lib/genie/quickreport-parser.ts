import { normalizePatientName } from '../patient-name';

export interface ParsedGenieRow {
    dedupeKey: string;
    appointmentDate: string; // YYYY-MM-DD
    startTime: string; // HH:MM:SS
    rawName: string;
    firstName: string | null;
    surname: string | null;
    dob: string | null; // YYYY-MM-DD
    sex: string | null;
    medicareNumber: string | null;
    mobile: string | null;
    email: string | null;
    referringDoctor: string | null;
    usualGp: string | null;
    reason: string | null;
    isNonPatientBlock: boolean;
}

export interface ParseQuickReportResult {
    rows: ParsedGenieRow[];
    minDate: string | null;
    maxDate: string | null;
    skippedLines: number;
}

export interface CanonicalPatientMatchCandidate {
    id: string;
    display_name: string;
    normalized_name: string;
    date_of_birth?: string | null;
    medicare_number?: string | null;
    email?: string | null;
    referring_doctor?: string | null;
    mobile?: string | null;
}

export interface DemographicBackfillPatch {
    date_of_birth?: string;
    medicare_number?: string;
    email?: string;
    referring_doctor?: string;
    mobile?: string;
}

type CanonicalFieldKey =
    | 'startDate'
    | 'startTime'
    | 'name'
    | 'firstName'
    | 'surname'
    | 'dob'
    | 'sex'
    | 'medicareNumber'
    | 'mobile'
    | 'email'
    | 'referringDoctor'
    | 'usualGp'
    | 'reason';

const HEADER_ALIASES: Record<string, CanonicalFieldKey> = {
    startdate: 'startDate',
    date: 'startDate',
    apptdate: 'startDate',
    appointmentdate: 'startDate',
    starttime: 'startTime',
    time: 'startTime',
    appttime: 'startTime',
    appointmenttime: 'startTime',
    name: 'name',
    patientname: 'name',
    fullname: 'name',
    firstname: 'firstName',
    givenname: 'firstName',
    surname: 'surname',
    lastname: 'surname',
    familyname: 'surname',
    dob: 'dob',
    dateofbirth: 'dob',
    birthdate: 'dob',
    sex: 'sex',
    gender: 'sex',
    medicarenum: 'medicareNumber',
    medicarenumber: 'medicareNumber',
    medicare: 'medicareNumber',
    medicareno: 'medicareNumber',
    mobilephone: 'mobile',
    mobile: 'mobile',
    phone: 'mobile',
    cell: 'mobile',
    emailaddress: 'email',
    email: 'email',
    referringdoctor: 'referringDoctor',
    referrer: 'referringDoctor',
    refdoc: 'referringDoctor',
    usualgp: 'usualGp',
    gp: 'usualGp',
    reason: 'reason',
    appttype: 'reason',
    appointmenttype: 'reason',
    type: 'reason',
    notes: 'reason',
};

function normalizeHeaderKey(raw: string): string {
    return raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function cleanCell(raw: string | undefined): string {
    if (!raw) return '';
    let value = raw.trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
        value = value.slice(1, -1).replace(/""/g, '"').trim();
    }
    return value;
}

function nullIfEmpty(raw: string | undefined): string | null {
    const cleaned = cleanCell(raw);
    return cleaned.length > 0 ? cleaned : null;
}

function splitCsvLine(line: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') {
                current += '"';
                i++;
            } else {
                inQuotes = !inQuotes;
            }
        } else if (ch === ',' && !inQuotes) {
            result.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    result.push(current);
    return result;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (year < 1850 || year > 2200) return false;
    if (month < 1 || month > 12) return false;
    if (day < 1 || day > 31) return false;
    const d = new Date(Date.UTC(year, month - 1, day));
    return (
        d.getUTCFullYear() === year &&
        d.getUTCMonth() === month - 1 &&
        d.getUTCDate() === day
    );
}

function pad2(n: number): string {
    return String(n).padStart(2, '0');
}

/**
 * Parse Australian D/MM/YYYY, DD/MM/YYYY, or ISO YYYY-MM-DD into YYYY-MM-DD.
 * Treats empty strings, "00/00/00", "00/00/0000", and invalid dates as null.
 */
export function parseGenieDate(raw: string | null | undefined): string | null {
    const value = cleanCell(raw ?? undefined);
    if (!value) return null;
    if (/^0{1,4}[\/\-]0{1,2}[\/\-]0{1,4}$/.test(value)) return null;

    // ISO YYYY-MM-DD (optionally with time suffix)
    const isoMatch = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
        const year = Number(isoMatch[1]);
        const month = Number(isoMatch[2]);
        const day = Number(isoMatch[3]);
        if (!isValidCalendarDate(year, month, day)) return null;
        return `${year}-${pad2(month)}-${pad2(day)}`;
    }

    // Australian D/MM/YYYY or D-MM-YYYY
    const auMatch = value.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2}|\d{4})$/);
    if (auMatch) {
        const day = Number(auMatch[1]);
        const month = Number(auMatch[2]);
        let year = Number(auMatch[3]);
        if (auMatch[3].length === 2) {
            if (year === 0 && month === 0 && day === 0) return null;
            const currentYearShort = new Date().getFullYear() % 100;
            year = year <= currentYearShort + 10 ? 2000 + year : 1900 + year;
        }
        if (!isValidCalendarDate(year, month, day)) return null;
        return `${year}-${pad2(month)}-${pad2(day)}`;
    }

    return null;
}

/**
 * Normalize HH:MM:SS, H:MM, or H:MM am/pm into 24-hour HH:MM:SS.
 */
export function parseGenieTime(raw: string | null | undefined): string {
    const value = cleanCell(raw ?? undefined);
    if (!value) return '00:00:00';

    const match = value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
    if (!match) return '00:00:00';

    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const second = match[3] ? Number(match[3]) : 0;
    const meridiem = match[4]?.toLowerCase();

    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;

    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
        return '00:00:00';
    }

    return `${pad2(hour)}:${pad2(minute)}:${pad2(second)}`;
}

export function formatTimeHHMM(startTime: string | null | undefined): string {
    if (!startTime) return '';
    const match = startTime.match(/^(\d{2}):(\d{2})/);
    return match ? `${match[1]}:${match[2]}` : startTime;
}

function normalizeMedicareDigits(raw: string | null | undefined): string {
    return (raw || '').replace(/\D/g, '');
}

function normalizeNamePart(raw: string | null | undefined): string {
    return (raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildDedupeKey(row: {
    appointmentDate: string;
    startTime: string;
    firstName: string | null;
    surname: string | null;
    dob: string | null;
    rawName: string;
    isNonPatientBlock: boolean;
}): string {
    if (row.isNonPatientBlock) {
        return `${row.appointmentDate}|${row.startTime}|block|${normalizeNamePart(row.rawName)}`;
    }
    return `${row.appointmentDate}|${row.startTime}|${normalizeNamePart(row.firstName)}|${normalizeNamePart(row.surname)}|${row.dob || ''}`;
}

function detectDelimiter(headerLine: string): '\t' | ',' {
    const tabs = (headerLine.match(/\t/g) || []).length;
    const commas = (headerLine.match(/,/g) || []).length;
    return tabs >= commas ? '\t' : ',';
}

/**
 * Parse a Genie QuickReport tab-delimited (.txt) or comma-delimited (.csv) export.
 * Header-driven so column order and optional columns work flexibly.
 */
export function parseQuickReportText(rawText: string): ParseQuickReportResult {
    if (!rawText) {
        return { rows: [], minDate: null, maxDate: null, skippedLines: 0 };
    }

    // Strip UTF-8 BOM if present and split CRLF / LF / CR
    const cleaned = rawText.replace(/^\uFEFF/, '');
    const lines = cleaned.split(/\r\n|\n|\r/);

    const nonEmptyIndices: number[] = [];
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim().length > 0) {
            nonEmptyIndices.push(i);
        }
    }

    if (nonEmptyIndices.length === 0) {
        return { rows: [], minDate: null, maxDate: null, skippedLines: 0 };
    }

    const headerLine = lines[nonEmptyIndices[0]];
    const delimiter = detectDelimiter(headerLine);
    const splitLine = (line: string) => (delimiter === '\t' ? line.split('\t') : splitCsvLine(line));

    const headerCols = splitLine(headerLine).map((col) => {
        const key = normalizeHeaderKey(cleanCell(col));
        return HEADER_ALIASES[key] || null;
    });

    const hasRecognizedDateHeader = headerCols.includes('startDate');
    if (!hasRecognizedDateHeader) {
        return { rows: [], minDate: null, maxDate: null, skippedLines: nonEmptyIndices.length };
    }

    const byKey = new Map<string, ParsedGenieRow>();
    let skippedLines = 0;
    let minDate: string | null = null;
    let maxDate: string | null = null;

    for (let idx = 1; idx < nonEmptyIndices.length; idx++) {
        const line = lines[nonEmptyIndices[idx]];
        const cols = splitLine(line);

        const record: Partial<Record<CanonicalFieldKey, string | null>> = {};
        for (let c = 0; c < headerCols.length; c++) {
            const field = headerCols[c];
            if (!field) continue;
            const val = nullIfEmpty(cols[c]);
            if (val !== null && record[field] === undefined) {
                record[field] = val;
            }
        }

        const appointmentDate = parseGenieDate(record.startDate);
        if (!appointmentDate) {
            skippedLines++;
            continue;
        }

        const startTime = parseGenieTime(record.startTime);
        const firstName = record.firstName ?? null;
        const surname = record.surname ?? null;
        const rawName = record.name ?? ([firstName, surname].filter(Boolean).join(' ') || '(Untitled)');
        const dob = parseGenieDate(record.dob);
        const isNonPatientBlock = !firstName && !surname;

        const dedupeKey = buildDedupeKey({
            appointmentDate,
            startTime,
            firstName,
            surname,
            dob,
            rawName,
            isNonPatientBlock,
        });

        const parsedRow: ParsedGenieRow = {
            dedupeKey,
            appointmentDate,
            startTime,
            rawName,
            firstName,
            surname,
            dob,
            sex: record.sex ?? null,
            medicareNumber: record.medicareNumber ?? null,
            mobile: record.mobile ?? null,
            email: record.email ?? null,
            referringDoctor: record.referringDoctor ?? null,
            usualGp: record.usualGp ?? null,
            reason: record.reason ?? null,
            isNonPatientBlock,
        };

        byKey.set(dedupeKey, parsedRow);

        if (!minDate || appointmentDate < minDate) minDate = appointmentDate;
        if (!maxDate || appointmentDate > maxDate) maxDate = appointmentDate;
    }

    const rows = Array.from(byKey.values()).sort((a, b) => {
        if (a.appointmentDate !== b.appointmentDate) {
            return a.appointmentDate.localeCompare(b.appointmentDate);
        }
        return a.startTime.localeCompare(b.startTime);
    });

    return { rows, minDate, maxDate, skippedLines };
}

function normalizeIsoDob(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : parseGenieDate(raw);
}

/**
 * Match a parsed Genie patient row against existing canonical_patient rows.
 *
 * SAFETY: Never matches on medicare_number alone because Australian 10-digit
 * Medicare card numbers (without IRN) are shared across family members.
 */
export function matchGenieRowToPatient(
    row: ParsedGenieRow,
    patients: CanonicalPatientMatchCandidate[]
): CanonicalPatientMatchCandidate | null {
    if (row.isNonPatientBlock) return null;

    const fullName = [row.firstName, row.surname].filter(Boolean).join(' ').trim();
    if (!fullName) return null;

    const targetNorm = normalizePatientName(fullName);
    if (!targetNorm) return null;

    const nameMatches = patients.filter((p) => {
        const pNorm = p.normalized_name
            ? p.normalized_name.toLowerCase().trim().replace(/\s+/g, ' ')
            : normalizePatientName(p.display_name);
        return pNorm === targetNorm;
    });

    if (nameMatches.length === 0) return null;

    const rowDob = normalizeIsoDob(row.dob);
    const rowMedDigits = normalizeMedicareDigits(row.medicareNumber);

    if (nameMatches.length === 1) {
        const candidate = nameMatches[0];
        const candidateDob = normalizeIsoDob(candidate.date_of_birth);
        if (rowDob && candidateDob && rowDob !== candidateDob) {
            return null;
        }
        return candidate;
    }

    // Multiple patients share the exact normalized name: disambiguate by DOB first
    if (rowDob) {
        const dobMatches = nameMatches.filter((p) => normalizeIsoDob(p.date_of_birth) === rowDob);
        if (dobMatches.length === 1) return dobMatches[0];
        if (dobMatches.length > 1 && rowMedDigits) {
            const medMatch = dobMatches.filter((p) => {
                const pMed = normalizeMedicareDigits(p.medicare_number);
                return pMed.length >= 10 && pMed.slice(0, 10) === rowMedDigits.slice(0, 10);
            });
            if (medMatch.length === 1) return medMatch[0];
        }
        return null;
    }

    // No DOB on Genie row: try disambiguating strictly by Medicare digits within the name matches
    if (rowMedDigits.length >= 10) {
        const medMatches = nameMatches.filter((p) => {
            const pMed = normalizeMedicareDigits(p.medicare_number);
            return pMed.length >= 10 && pMed.slice(0, 10) === rowMedDigits.slice(0, 10);
        });
        if (medMatches.length === 1) return medMatches[0];
    }

    return null;
}

/**
 * Compute demographic backfill patch containing ONLY fields that are currently
 * empty/null on canonical_patient. Never overwrites existing non-empty values.
 */
export function computeDemographicBackfill(
    existingPatient: CanonicalPatientMatchCandidate,
    row: {
        dob?: string | null;
        medicareNumber?: string | null;
        email?: string | null;
        referringDoctor?: string | null;
        mobile?: string | null;
    }
): DemographicBackfillPatch {
    const patch: DemographicBackfillPatch = {};

    const isEmpty = (val: string | null | undefined) => !val || val.trim().length === 0;

    if (isEmpty(existingPatient.date_of_birth) && !isEmpty(row.dob)) {
        const parsed = normalizeIsoDob(row.dob);
        if (parsed) patch.date_of_birth = parsed;
    }
    if (isEmpty(existingPatient.medicare_number) && !isEmpty(row.medicareNumber)) {
        patch.medicare_number = row.medicareNumber!.trim();
    }
    if (isEmpty(existingPatient.email) && !isEmpty(row.email)) {
        patch.email = row.email!.trim();
    }
    if (isEmpty(existingPatient.referring_doctor) && !isEmpty(row.referringDoctor)) {
        patch.referring_doctor = row.referringDoctor!.trim();
    }
    if (isEmpty(existingPatient.mobile) && !isEmpty(row.mobile)) {
        patch.mobile = row.mobile!.trim();
    }

    return patch;
}
