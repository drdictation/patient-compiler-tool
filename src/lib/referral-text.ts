export type ReferralIntakeMode = 'endoscopy' | 'general';
export type ImportedReferral = { mode: ReferralIntakeMode; text: string; importedAt: string };
export const MAX_REFERRAL_CHARS = 100_000;
const PREFIX = 'patient-compiler:referrals:v1\n';

export function readEncounterNotes(value?: string | null): { notes: string | null; referrals: ImportedReferral[] } {
    if (!value?.startsWith(PREFIX)) return { notes: value ?? null, referrals: [] };
    try {
        const obj = JSON.parse(value.slice(PREFIX.length));
        if ((obj.notes === null || typeof obj.notes === 'string') && Array.isArray(obj.referrals) &&
            obj.referrals.every((r: ImportedReferral) =>
                r && (r.mode === 'general' || r.mode === 'endoscopy') &&
                typeof r.text === 'string' && typeof r.importedAt === 'string')) return obj;
    } catch { /* storage format is checked before writing */ }
    throw new Error('Existing referral storage could not be read. No referral was changed.');
}

export function appendReferral(value: string | null, referral: ImportedReferral): string {
    const current = readEncounterNotes(value);
    if (current.referrals.some(r => r.mode === referral.mode && r.text === referral.text)) return value!;
    return PREFIX + JSON.stringify({ notes: current.notes, referrals: [...current.referrals, referral] });
}

export function parseReferralDob(value: string): string {
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    const au = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(value.trim());
    if (!iso && !au) return '';
    const stamp = iso ? iso[0] : `${au![3]}-${au![2].padStart(2, '0')}-${au![1].padStart(2, '0')}`;
    const date = new Date(stamp + 'T00:00:00Z');
    return Number.isNaN(date.getTime()) || stamp < '1900-01-01' || date > new Date() ||
        date.toISOString().slice(0, 10) !== stamp ? '' : stamp;
}

export function guessReferralIdentity(text: string): { name: string; dob: string } {
    // Only suggest explicitly labelled fields. Never silently choose between conflicting labels.
    const unique = (xs: string[]) => [...new Set(xs.filter(Boolean))];
    const names = unique([...text.matchAll(/^\s*(?:patient(?:[ \t]+name)|name)[ \t]*:[ \t]*([^\r\n]{2,120})$/gim)]
        .map(m => m[1].trim()).filter(x => /^[\p{L}][\p{L}\p{M} .’'\-]*$/u.test(x) && x.split(/\s+/).length > 1));
    const dobs = unique([...text.matchAll(/\b(?:D\.?[ \t]*O\.?[ \t]*B\.?|date[ \t]+of[ \t]+birth)[ \t]*:?[ \t]*(\d{4}-\d{2}-\d{2}|\d{1,2}[/.\-]\d{1,2}[/.\-]\d{4})\b/gi)]
        .map(m => parseReferralDob(m[1])));
    return { name: names.length === 1 ? names[0] : '', dob: dobs.length === 1 ? dobs[0] : '' };
}

const TERMS = /\b(?:(?:family[ \t]+(?:history|hx)|f\.?h\.?x\.?)\s*(?:of\s+|[:–-]\s*)?(?:[^\n.;:]{0,55}?\b)?(?:cancer|malignancy|CRC)|(?:mother|father|sister|brother|sibling|parent|grandmother|grandfather|aunt|uncle)\s+(?:(?:was\s+)?diagnosed\s+with|had|has|died\s+of)\s+(?:(?:colorectal|bowel|colon|rectal|gastric|stomach|pancreatic)\s+)?(?:cancer|CRC)|(?:past|prior|previous|personal[ \t]+history[ \t]+of|history[ \t]+of)\s+(?:(?:colonic|colorectal|bowel|adenomatous)[ \t]+)?(?:polyps?|adenomas?)|polyps?|adenomas?|P\.?R\.?\s+bleeding|bleeding\s+per\s+rectum|rectal\s+bleeding|(?:ha?ematochezia)|diarrh(?:oe|e)a|abdo(?:minal)?\.?\s+pain)\b/gi;
const NEGATED = /\b(?:no|not|never|den(?:y|ies|ied)|without|negative|absent|nil)\b/i;
const UNCERTAIN = /\b(?:possible|query|suspect(?:ed)?|uncertain|unclear|rule\s+out)\b/i;

// Within a line, retain conjunctions for lists such as "No PR bleeding or diarrhoea".
const CLAUSE_BOUNDARY = /(?:[.;!]\s*|[\p{L}\p{N})]\?\s*|\b(?:but|however|although)\b)/iu;
const CONTINUES_ON_NEXT_LINE = /(?:\b(?:and|or|nor|of|for)\s*|,\s*|^\s*(?:no|nil|without|possible|query|\?)\s*)$/i;
const LEADING_QUERY = /(?:^|[\s(:–—-])\?[ \t(:–—-]*$/;
const POSTFIX_QUALIFIER = /^[ \t]*(?:[:=–—(-][ \t]*)?(?:(?:is|was)[ \t]+)?(?:no\b|negative\b|absent\b|nil\b|denied\b|not[ \t]+(?:present|reported|noted|seen|confirmed|documented|observed)\b|(?:possible|uncertain|unclear|suspected)\b|\?)/i;

function referralClauseBefore(text: string, start: number): string {
    const lines = text.slice(Math.max(0, start - 130), start).split(/\r\n?|\n/);
    let clause = lines.pop() ?? '';
    // Plain new lines usually separate findings. Carry context only across an
    // explicit continuation, and never into a fresh bullet.
    while (lines.length && !/^[ \t]*(?:[-*•]|\d+[.)])[ \t]+/.test(clause)) {
        const previous = lines.pop()!;
        if (!CONTINUES_ON_NEXT_LINE.test(previous)) break;
        clause = previous + ' ' + clause;
    }
    return clause.split(CLAUSE_BOUNDARY).pop() ?? '';
}

export function referralHighlights(text: string): Array<{ start: number; end: number }> {
    const hits: Array<{ start: number; end: number }> = [];
    for (const match of text.matchAll(TERMS)) {
        const start = match.index!;
        const end = start + match[0].length;
        // These are visual cues only; leave all source words exactly as imported.
        const before = referralClauseBefore(text, start);
        const after = text.slice(end, end + 55);
        if (NEGATED.test(before) || UNCERTAIN.test(before) || LEADING_QUERY.test(before) ||
            NEGATED.test(match[0]) || UNCERTAIN.test(match[0]) || POSTFIX_QUALIFIER.test(after)) continue;
        hits.push({ start, end });
    }
    return hits;
}

export function mergeEncounterReferralNotes(target: string | null, source: string | null): string | null {
    const from = readEncounterNotes(source);
    if (from.referrals.length === 0) return target;
    const into = readEncounterNotes(target);
    const notes = [...new Set([into.notes, from.notes].filter((value): value is string => Boolean(value)))].join('\n\n') || null;
    const referrals = [...into.referrals];
    for (const referral of from.referrals) {
        if (!referrals.some(r => r.mode === referral.mode && r.text === referral.text)) referrals.push(referral);
    }
    return PREFIX + JSON.stringify({ notes, referrals });
}
