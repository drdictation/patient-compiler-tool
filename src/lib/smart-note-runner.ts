import 'server-only';

import { supabase } from '@/lib/supabase';
import { generateFromPrompt, SmartNoteGenerationResult } from '@/lib/llm';
import { CONSULT_NOTE_MODEL, CONSULT_LETTER_MODEL, PATIENT_SUMMARY_MODEL } from '@/lib/model-config';
import { PROMPTS } from '@/lib/prompts';
import { resolveLetterPrompt, DETAILED_LETTER_DIRECTIVE, NO_META_OMISSION_DIRECTIVE } from '@/lib/prompts/registry';
import { postProcessLetter } from '@/lib/letter-post-processing';
import { PreparedSmartNoteContext, ClinicalGenerationResult } from '@/lib/generation/contracts';
import { validateGeneratedLetter } from '@/lib/generation/letter-validation';
import { invalidatePatientCache } from '@/lib/server-cache';
import {
    POST_CALL_PROMISES_DIRECTIVE,
    SavedConsultPromise,
    mapPromiseCategoryToTaskCategory,
    stripAndParsePromises,
} from '@/lib/generation/promises';
import { detectSuggestedHandoutSlugs } from '@/lib/handouts';

const NATURAL_LETTER_STYLE_DIRECTIVE = `
NATURAL CLINICAL LETTER STYLE (CRITICAL):
- Write the Impression and plan as connected prose, never as dot points, numbered items, label-and-colon fragments, or bolded plan items.
- Do not use italics or markdown emphasis for organisms, diagnoses, symptoms, medications, or other clinical terms (for example, write Helicobacter pylori as plain text).
- Do not place quotation marks around a patient's symptom descriptions or copy colloquial phrases such as "getting stuck" into the letter.
- Translate patient language into accurate professional medical terminology when the transcript supports it (for example, food getting stuck = dysphagia). If a precise term is not supported, use neutral professional prose rather than inventing a diagnosis.
`;

function getPronounDirective(pronouns?: 'auto' | 'he_him' | 'she_her' | 'they_them', patientName?: string): string {
    if (!pronouns || pronouns === 'auto') return '';
    const label = pronouns === 'he_him' ? 'he/him/his/himself'
        : pronouns === 'she_her' ? 'she/her/hers/herself'
            : 'they/them/theirs/themselves';
    return `\n\nPRONOUN DIRECTIVE (CRITICAL): When referring to the patient (${patientName || 'the patient'}), you MUST use "${label}" pronouns. Do not guess or use other pronouns under any circumstance. Ensure all sentence structures and verb conjugations (e.g. "they are" vs "he is") are grammatically correct.`;
}

export function formatSubtitlesAndSignoff(text: string): string {
    if (!text) return text;

    const words = text.trim().split(/\s+/);
    const last50Words = words.slice(-50).join(' ');
    if (last50Words.toLowerCase().includes('senior australian gastroenterologist')) {
        const searchStr = 'senior australian gastroenterologist';
        const lastIndex = text.toLowerCase().lastIndexOf(searchStr);
        if (lastIndex !== -1 && (text.length - lastIndex) < 400) {
            const before = text.substring(0, lastIndex);
            const after = text.substring(lastIndex + searchStr.length);
            text = (before + after)
                .replace(/,\s*$/, '')
                .replace(/\n\s*\n\s*$/, '\n');
        }
    }

    text = text.replace(/(^|\r?\n)(\*\*(?!Dear\b)[^*\r\n]+?\*\*(?::|\s)\s*)([A-Za-z0-9].*)/gi, '$1$2\n$3');

    return postProcessLetter(text);
}

export function getBlockingLetterGenerationError(
    content: string,
    generation: Pick<SmartNoteGenerationResult, 'blocked' | 'blockReason' | 'finishReason'>
): string | null {
    if (!content.trim()) return 'Model generated empty content.';
    if (generation.blocked) {
        return `Generation was blocked by the provider: ${generation.blockReason || 'Safety block'}`;
    }
    if (generation.finishReason && generation.finishReason !== 'STOP' && generation.finishReason !== 'UNKNOWN') {
        return `Incomplete generation: provider reported finish reason as "${generation.finishReason}"`;
    }
    return null;
}

export function mergeLetterValidationWarnings(validation: ReturnType<typeof validateGeneratedLetter>): string[] {
    return [...new Set([
        ...validation.warnings,
        ...validation.fatalErrors.map(error => `Draft saved with validation warning: ${error}`)
    ])];
}

export async function ensureEncounterShared(patientId: string, date: string): Promise<string> {
    const { data: existing } = await supabase
        .from('encounter')
        .select('id')
        .eq('canonical_patient_id', patientId)
        .eq('encounter_date', date)
        .single();

    if (existing) return existing.id;

    const { data: newEnc, error } = await supabase
        .from('encounter')
        .insert({ canonical_patient_id: patientId, encounter_date: date })
        .select('id')
        .single();

    if (error) throw new Error(error.message);
    return newEnc.id;
}

export async function saveArtifactShared(
    encounterId: string,
    artifactType: 'RAW_TRANSCRIPT' | 'INTERNAL_NOTE' | 'REFERRER_LETTER' | 'REFERRAL_LETTER' | 'PATIENT_SUMMARY',
    content: string
): Promise<string> {
    const { data: existing } = await supabase
        .from('artifact')
        .select('id, current_version')
        .eq('encounter_id', encounterId)
        .eq('artifact_type', artifactType)
        .single();

    if (existing) {
        const newVersion = existing.current_version + 1;
        await supabase.from('artifact_version').insert({
            artifact_id: existing.id,
            version_number: newVersion,
            content
        });
        await supabase.from('artifact').update({ current_version: newVersion }).eq('id', existing.id);
        return existing.id;
    }

    const { data: newArt, error } = await supabase
        .from('artifact')
        .insert({ encounter_id: encounterId, artifact_type: artifactType, current_version: 1 })
        .select('id')
        .single();

    if (error) throw new Error(error.message);

    await supabase.from('artifact_version').insert({
        artifact_id: newArt.id,
        version_number: 1,
        content
    });

    return newArt.id;
}

export type SmartNoteDocKey = 'note' | 'letter' | 'patientSummary';

export async function runSingleSmartNoteDoc(
    context: PreparedSmartNoteContext,
    key: SmartNoteDocKey
): Promise<NonNullable<ClinicalGenerationResult[SmartNoteDocKey]>> {
    if (key === 'note') {
        if (!context.outputs.generateNote) return { status: 'skipped' };
        try {
            const promptKey = context.noteType === 'new_consult' ? 'NEW_CONSULT_NOTE' : 'REVIEW_CONSULT_NOTE';
            const prompt = PROMPTS[promptKey];
            const systemInstructions = `${prompt
                .replace('{{TRANSCRIPT}}', '')
                .replaceAll('{{PATIENT_NAME}}', context.patientName)
                .replaceAll('{{DATE}}', context.formattedDate || '')}\n\n${POST_CALL_PROMISES_DIRECTIVE}`;

            const genResult = await generateFromPrompt({
                systemInstructions,
                transcript: context.normalisedTranscript,
                metadata: {
                    patientName: context.patientName,
                    date: context.formattedDate,
                    documentType: 'smart_note',
                    templateType: context.noteType
                },
                model: CONSULT_NOTE_MODEL,
                purpose: 'smart_note_consult',
                patientId: context.patientId,
                requestId: context.requestId
            });

            if (genResult.blocked) {
                throw new Error(`Generation was blocked by the provider: ${genResult.blockReason || 'Safety block'}`);
            }
            if (genResult.finishReason && genResult.finishReason !== 'STOP' && genResult.finishReason !== 'UNKNOWN') {
                throw new Error(`Incomplete generation: provider reported finish reason as "${genResult.finishReason}"`);
            }

            const { cleanNote, promises } = stripAndParsePromises(genResult.content);
            let content = cleanNote;
            if (context.typedNotes) {
                content = `${content.trim()}\n\n### Additional Clinical Notes\n${context.typedNotes}`;
            }
            const artifactId = await saveArtifactShared(context.encounterId, 'INTERNAL_NOTE', content);

            const suggestedHandouts = detectSuggestedHandoutSlugs(
                `${context.normalisedTranscript}\n${cleanNote}\n${context.typedNotes || ''}`
            );

            let savedPromises: SavedConsultPromise[] = [];
            if (promises.length > 0) {
                try {
                    const { data: existingRows } = await supabase
                        .from('patient_task')
                        .select('id, task_description, task_category, evidence_quote, status')
                        .eq('canonical_patient_id', context.patientId)
                        .eq('source_encounter_id', context.encounterId)
                        .eq('status', 'pending');

                    const existing = (existingRows || []) as SavedConsultPromise[];
                    const existingDescriptions = new Set(
                        existing.map((r) => (r.task_description || '').trim().toLowerCase().replace(/\s+/g, ' '))
                    );

                    const newRows = promises
                        .filter((p) => !existingDescriptions.has(p.description.trim().toLowerCase().replace(/\s+/g, ' ')))
                        .map((p) => ({
                            canonical_patient_id: context.patientId,
                            task_description: p.description,
                            task_category: mapPromiseCategoryToTaskCategory(p.category),
                            evidence_quote: p.quote || null,
                            confidence: 'high',
                            source_encounter_id: context.encounterId,
                            source_artifact_id: context.transcriptArtifactId,
                            lifecycle_state: 'suggested',
                            status: 'pending',
                        }));

                    let inserted: SavedConsultPromise[] = [];
                    if (newRows.length > 0) {
                        const { data: insertedData, error: insertError } = await supabase
                            .from('patient_task')
                            .insert(newRows)
                            .select('id, task_description, task_category, evidence_quote, status');

                        if (insertError) {
                            console.warn('Post-call promises insert warning:', insertError.message);
                        } else if (Array.isArray(insertedData)) {
                            inserted = insertedData as SavedConsultPromise[];
                        }
                    }

                    savedPromises = [...existing, ...inserted];
                } catch (promiseErr) {
                    console.warn('Post-call promises persistence warning:', promiseErr);
                }
            }

            return { status: 'success', artifactId, content, savedPromises, suggestedHandouts };
        } catch (e: any) {
            console.error('Note generation failed:', e);
            return {
                status: 'failed',
                error: { code: 'PROVIDER_ERROR', message: e.message || 'Note generation failed.' }
            };
        }
    }

    if (key === 'letter') {
        if (!context.outputs.generateLetter) return { status: 'skipped' };
        try {
            const type = context.outputs.letterType || 'review';
            const template = context.outputs.templateType || 'general';

            let prompt = resolveLetterPrompt({ letterType: type, templateType: template });
            prompt = prompt + "\n\n" + NATURAL_LETTER_STYLE_DIRECTIVE + "\n\n" + NO_META_OMISSION_DIRECTIVE;
            if (context.outputs.detailLevel === 'detailed') {
                prompt = prompt + "\n\n" + DETAILED_LETTER_DIRECTIVE;
            }
            if (context.outputs.pronouns) {
                prompt = prompt + getPronounDirective(context.outputs.pronouns, context.patientName);
            }

            const systemInstructions = prompt
                .replace('{{TRANSCRIPT}}', '')
                .replaceAll('{{PATIENT_NAME}}', context.patientName)
                .replaceAll('{{DATE}}', context.formattedDate || '');

            const genResult = await generateFromPrompt({
                systemInstructions,
                transcript: context.normalisedTranscript,
                metadata: {
                    patientName: context.patientName,
                    date: context.formattedDate,
                    documentType: 'referrer_letter',
                    templateType: template,
                    letterType: type,
                    pronouns: context.outputs.pronouns
                },
                model: CONSULT_LETTER_MODEL,
                purpose: 'smart_note_letter',
                patientId: context.patientId,
                requestId: context.requestId
            });

            const content = formatSubtitlesAndSignoff(genResult.content);

            const validation = validateGeneratedLetter({
                text: content,
                authoritativePatientName: context.patientName,
                transcript: context.normalisedTranscript,
                letterType: type,
                templateType: template,
                metadata: genResult,
                expectedPronouns: context.outputs.pronouns
            });

            const blockingError = getBlockingLetterGenerationError(content, genResult);
            if (blockingError) {
                return {
                    status: 'failed',
                    error: { code: 'VALIDATION_FAILED', message: blockingError }
                };
            }

            const artifactId = await saveArtifactShared(context.encounterId, 'REFERRER_LETTER', content);
            return {
                status: 'success',
                artifactId,
                content,
                warnings: mergeLetterValidationWarnings(validation)
            };
        } catch (e: any) {
            console.error('Letter generation failed:', e);
            return {
                status: 'failed',
                error: { code: 'PROVIDER_ERROR', message: e.message || 'Letter generation failed.' }
            };
        }
    }

    // key === 'patientSummary'
    if (!context.outputs.generatePatientSummary) return { status: 'skipped' };
    try {
        const { PATIENT_SUMMARY } = await import('@/lib/prompts/patient-summary');
        const systemInstructions = PATIENT_SUMMARY
            .replaceAll('{{PATIENT_NAME}}', context.patientName)
            .replaceAll('{{DATE}}', context.formattedDate || '')
            .replaceAll('{{TRANSCRIPT}}', '')
            .replaceAll('{{ADDITIONAL_CONTEXT}}', '');

        const genResult = await generateFromPrompt({
            systemInstructions,
            transcript: context.normalisedTranscript,
            metadata: {
                patientName: context.patientName,
                date: context.formattedDate,
                documentType: 'patient_summary',
                templateType: 'patient_summary',
                pronouns: context.outputs.pronouns
            },
            model: PATIENT_SUMMARY_MODEL,
            purpose: 'smart_note_patient_summary',
            patientId: context.patientId,
            requestId: context.requestId
        });

        if (genResult.blocked) {
            throw new Error(`Generation was blocked by the provider: ${genResult.blockReason || 'Safety block'}`);
        }
        if (genResult.finishReason && genResult.finishReason !== 'STOP' && genResult.finishReason !== 'UNKNOWN') {
            throw new Error(`Incomplete generation: provider reported finish reason as "${genResult.finishReason}"`);
        }

        const artifactId = await saveArtifactShared(context.encounterId, 'PATIENT_SUMMARY', genResult.content);
        return { status: 'success', artifactId, content: genResult.content };
    } catch (e: any) {
        console.error('Patient summary generation failed:', e);
        return {
            status: 'failed',
            error: { code: 'PROVIDER_ERROR', message: e.message || 'Patient summary generation failed.' }
        };
    }
}

export async function runClinicalDocumentsParallel(
    context: PreparedSmartNoteContext,
    onPartial?: (key: SmartNoteDocKey, value: NonNullable<ClinicalGenerationResult[SmartNoteDocKey]>) => void
): Promise<ClinicalGenerationResult> {
    const result: ClinicalGenerationResult = {};
    const keys: SmartNoteDocKey[] = ['note', 'letter', 'patientSummary'];

    await Promise.allSettled(
        keys.map(async (key) => {
            const docResult = await runSingleSmartNoteDoc(context, key);
            result[key] = docResult;
            onPartial?.(key, docResult);
        })
    );

    invalidatePatientCache(context.patientId);
    return result;
}
