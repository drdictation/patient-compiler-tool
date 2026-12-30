export interface HealthlinkCandidate {
    edi: string;
    text: string;
}

export type HealthlinkStatus = 'exact' | 'cached' | 'fallback' | 'multiple' | 'missing';

export interface HealthlinkEntry {
    key: string;
    status: HealthlinkStatus;
    edi: string;
    matchedInfo: string;
    matchType?: string;
    hitCount?: number;
    candidates: HealthlinkCandidate[];
    doctorName?: string;
    providerNumber?: string;
    practiceName?: string;
    updatedAt?: string;
}

export interface HealthlinkDirectoryPayload {
    generatedAt: string | null;
    sourceFile: string | null;
    reportAvailable: boolean;
    entriesByKey: Record<string, HealthlinkEntry>;
}

const AUPD_PROVIDERS_URL = 'https://aupd.healthlink.net/providers_list.php';

const HONORIFIC_RE =
    /^(A\/?Prof\.?|Assoc\.?\s*Prof\.?|Professor|Prof\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Miss\.?)\s+/i;

export function parseDoctorName(raw: string | null | undefined): {
    firstName: string;
    lastName: string;
} {
    let text = (raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return { firstName: '', lastName: '' };

    const match = HONORIFIC_RE.exec(text);
    if (match) {
        text = text.slice(match[0].length).trim();
    }

    if (text.includes(',')) {
        const [surname, given] = text.split(',', 2).map((p) => p.trim());
        const firstName = given ? given.split(/\s+/)[0] || '' : '';
        return { firstName, lastName: surname || '' };
    }

    const parts = text.split(/\s+/);
    if (parts.length === 1) {
        return { firstName: '', lastName: parts[0] };
    }
    return {
        firstName: parts[0],
        lastName: parts.slice(1).join(' '),
    };
}

/**
 * Matches Python's make_dedupe_key(row) when postcode/provider number are absent:
 * `FIRST|LAST|` uppercased.
 */
export function normalizeDoctorKey(raw: string | null | undefined): string {
    const { firstName, lastName } = parseDoctorName(raw);
    if (!firstName && !lastName) return '';
    return `${firstName.toUpperCase()}|${lastName.toUpperCase()}|`;
}

export function buildAupdNameSearchUrl(raw: string | null | undefined): string {
    const { firstName, lastName } = parseDoctorName(raw);
    if (firstName && lastName) {
        return (
            `${AUPD_PROVIDERS_URL}?q=` +
            `(ProviderFirstName~startswith~${encodeURIComponent(firstName)})` +
            `(ProviderLastName~equals~${encodeURIComponent(lastName)})`
        );
    }
    const full = (firstName || lastName).trim();
    if (!full) return AUPD_PROVIDERS_URL;
    return `${AUPD_PROVIDERS_URL}?q=(ProviderFullName~contains~${encodeURIComponent(full)})`;
}
