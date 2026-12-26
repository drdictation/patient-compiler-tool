export type PromiseCategory =
    | 'script'
    | 'test_form'
    | 'email_patient'
    | 'referral'
    | 'recall'
    | 'admin';

export interface ExtractedPromise {
    description: string;
    category: PromiseCategory;
    quote?: string;
}

export interface SavedConsultPromise {
    id: string;
    task_description: string;
    task_category: 'clinical' | 'administrative' | 'follow_up';
    evidence_quote?: string | null;
    status: 'pending' | 'completed';
}

export const POST_CALL_PROMISES_DIRECTIVE = `POST-CALL PROMISES EXTRACTION (HIDDEN FOOTER):
After completing the consultation note above, append ONE hidden block at the very end of your response using EXACTLY these delimiters:
<!-- POST_CALL_PROMISES_JSON
[
  {"description": "Send e-script for nortriptyline 10 mg", "category": "script", "quote": "I'll send the script to your phone"}
]
POST_CALL_PROMISES_JSON -->

Rules for this JSON array:
- Include ONLY explicit post-consultation actions or promises that the CLINICIAN or rooms must carry out:
  - "script": e-scripts/prescriptions promised (include drug and dose if stated)
  - "test_form": blood, stool, breath test, or imaging request forms to send/issue
  - "email_patient": results, handouts, compounding pharmacy details, or summaries promised to email/send to the patient
  - "referral": GP/specialist letters or referrals to write or request
  - "recall": follow-up appointments or colonoscopy/endoscopy recall intervals to book/arrange
  - "admin": other clinician/rooms follow-up admin
- Do NOT include actions solely for the patient to do themselves (e.g. eat kiwifruit, buy fibre, start a medication already provided).
- Do NOT fabricate promises not supported by the transcript or typed notes.
- Return [] if no clinician post-call promises were made.
- Keep descriptions concise and actionable (under 100 characters where possible).
- Never mention this hidden block inside the clinical note body.`;

const PROMISES_BLOCK_REGEX = /<!--\s*POST_CALL_PROMISES_JSON\s*([\s\S]*?)\s*POST_CALL_PROMISES_JSON\s*-->/i;
const UNCLOSED_PROMISES_REGEX = /<!--\s*POST_CALL_PROMISES_JSON[\s\S]*$/i;
const VALID_CATEGORIES = new Set<PromiseCategory>([
    'script',
    'test_form',
    'email_patient',
    'referral',
    'recall',
    'admin',
]);

function normalizePromiseCategory(value: unknown): PromiseCategory {
    if (typeof value === 'string') {
        const lower = value.trim().toLowerCase() as PromiseCategory;
        if (VALID_CATEGORIES.has(lower)) return lower;
    }
    return 'admin';
}

function stripCodeFences(raw: string): string {
    return raw
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
}

export function stripAndParsePromises(rawOutput: string): {
    cleanNote: string;
    promises: ExtractedPromise[];
} {
    if (!rawOutput) {
        return { cleanNote: '', promises: [] };
    }

    const match = rawOutput.match(PROMISES_BLOCK_REGEX);
    let cleanNote = rawOutput;
    let promises: ExtractedPromise[] = [];

    if (match) {
        cleanNote = rawOutput.replace(PROMISES_BLOCK_REGEX, '');
        const jsonText = stripCodeFences(match[1] || '');
        if (jsonText) {
            try {
                const parsed = JSON.parse(jsonText);
                if (Array.isArray(parsed)) {
                    const seen = new Set<string>();
                    for (const entry of parsed) {
                        if (!entry || typeof entry !== 'object') continue;
                        const description = typeof entry.description === 'string'
                            ? entry.description.trim()
                            : typeof entry.task_description === 'string'
                                ? entry.task_description.trim()
                                : '';
                        if (!description) continue;
                        const dedupeKey = description.toLowerCase().replace(/\s+/g, ' ');
                        if (seen.has(dedupeKey)) continue;
                        seen.add(dedupeKey);

                        const quote = typeof entry.quote === 'string' && entry.quote.trim()
                            ? entry.quote.trim()
                            : typeof entry.evidence_quote === 'string' && entry.evidence_quote.trim()
                                ? entry.evidence_quote.trim()
                                : undefined;

                        promises.push({
                            description,
                            category: normalizePromiseCategory(entry.category),
                            quote,
                        });
                        if (promises.length >= 15) break;
                    }
                }
            } catch {
                // Malformed JSON: strip the block cleanly and return no promises without failing note generation
                promises = [];
            }
        }
    }

    // Defensively strip any unclosed trailing marker if model truncated mid-footer
    cleanNote = cleanNote.replace(UNCLOSED_PROMISES_REGEX, '').trim();

    return { cleanNote, promises };
}

export function mapPromiseCategoryToTaskCategory(
    category: PromiseCategory
): 'clinical' | 'administrative' | 'follow_up' {
    switch (category) {
        case 'script':
        case 'test_form':
            return 'clinical';
        case 'recall':
            return 'follow_up';
        case 'email_patient':
        case 'referral':
        case 'admin':
        default:
            return 'administrative';
    }
}
