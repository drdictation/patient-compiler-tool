'use client';

import { LetterCopyWarning, useLetterCopyWarning } from '@/components/letter-copy-warning';
import { useState, useRef } from 'react';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
    Calendar, ChevronDown, ChevronUp, FileText, Mic, MessageSquare, ScrollText, Check, Mail
} from 'lucide-react';
import { SourceRecordCard } from '@/components/source-record-card';
import { ArtifactSection } from '@/components/artifact-section';
import { CreateDocumentDialog } from '@/components/create-document-dialog';
import ReactMarkdown from 'react-markdown';
import { toast } from 'sonner';
import { ReferralHighlightedText } from '@/components/referral-highlighted-text';
import type { ImportedReferral } from '@/lib/referral-text';

interface SourceRecord {
    id: string;
    heroku_id: number;
    created_at_heroku: string;
    transcription?: string;
    ai_formatted_transcription?: string;
}

interface Version {
    version_number: number;
    content: string;
    created_at: string;
}

interface Artifact {
    id: string;
    artifact_type: 'RAW_TRANSCRIPT' | 'INTERNAL_NOTE' | 'REFERRER_LETTER' | 'REFERRAL_LETTER' | 'PATIENT_SUMMARY';
    current_version: number;
    versions: Version[];
}

interface Encounter {
    id: string;
    encounter_date: string;
    referrals?: ImportedReferral[];
    source_records: SourceRecord[];
    artifacts: Artifact[];
}

interface TimelineEntryProps {
    encounter: Encounter;
    isLast: boolean;
    isLatest: boolean;
    patientId: string;
    patientName: string;
    allEncounters: Array<{ id: string; encounter_date: string }>;
}

function extractFirstMeaningfulLine(markdown?: string): string | null {
    if (!markdown) return null;
    const lines = markdown.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    // Prefer line right after Summary / Impression / Plan heading
    const headingIdx = lines.findIndex(l => /^(#{1,4}\s*|\*\*)(summary|impression|plan|current issues)/i.test(l));
    if (headingIdx !== -1) {
        for (let i = headingIdx + 1; i < lines.length; i++) {
            const candidate = lines[i].replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim();
            if (candidate && !/^(#{1,4}\s+|\*\*[^*]+\*\*:?$)/.test(lines[i])) {
                return candidate.length > 130 ? candidate.slice(0, 127).trim() + '...' : candidate;
            }
        }
    }
    // Fallback to first non-heading, non-salutation line
    for (const line of lines) {
        if (/^(#{1,4}\s+|dear\s+|re:|dob:|date:|thank you for)/i.test(line)) continue;
        const clean = line.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim();
        if (clean.length > 15) {
            return clean.length > 130 ? clean.slice(0, 127).trim() + '...' : clean;
        }
    }
    return null;
}

function generateSummary(encounter: Encounter): string {
    const noteArt = encounter.artifacts.find(a => a.artifact_type === 'INTERNAL_NOTE');
    const noteContent = noteArt?.versions.find(v => v.version_number === noteArt.current_version)?.content || noteArt?.versions[0]?.content;
    const noteSummary = extractFirstMeaningfulLine(noteContent);
    if (noteSummary) return noteSummary;

    const letterArt = encounter.artifacts.find(a => a.artifact_type === 'REFERRER_LETTER');
    const letterContent = letterArt?.versions.find(v => v.version_number === letterArt.current_version)?.content || letterArt?.versions[0]?.content;
    const letterSummary = extractFirstMeaningfulLine(letterContent);
    if (letterSummary) return letterSummary;

    // Try to get a summary from the first source record's AI formatted transcription
    const firstRecord = encounter.source_records[0];
    if (firstRecord?.ai_formatted_transcription) {
        // Take first sentence or first 100 chars
        const text = firstRecord.ai_formatted_transcription;
        const firstSentence = text.split(/[.!?]/)[0];
        if (firstSentence && firstSentence.length <= 120) {
            return firstSentence.trim() + '.';
        }
        return text.substring(0, 100).trim() + '...';
    }

    // Fallback to raw transcription
    if (firstRecord?.transcription) {
        const text = firstRecord.transcription;
        return text.length > 80 ? text.substring(0, 80).trim() + '...' : text;
    }

    // Default
    return 'Clinical encounter recorded.';
}
export function TimelineEntry({ encounter, isLast, isLatest, patientId, patientName, allEncounters }: TimelineEntryProps) {
    const [isExpanded, setIsExpanded] = useState(isLatest);
    const [copiedNote, setCopiedNote] = useState(false);
    const letterCopy = useLetterCopyWarning();
    const [letterSnapshot, setLetterSnapshot] = useState('');
    const [copiedLetter, setCopiedLetter] = useState(false);
    const [copiedSummary, setCopiedSummary] = useState(false);
    const [copiedTranscript, setCopiedTranscript] = useState(false);
    const [isTranscriptExpanded, setIsTranscriptExpanded] = useState(false);

    const copyHiddenRef = useRef<HTMLDivElement>(null);
    const [copyTarget, setCopyTarget] = useState<'note' | 'letter' | 'summary' | null>(null);

    const copyRichText = async (element: HTMLDivElement | null, plainTextFallback: string, label: string) => {
        if (element) {
            try {
                // Clone the content and inject inline styles for EMR compatibility
                const clone = element.cloneNode(true) as HTMLElement;

                // Apply inline styles to all elements for EMR compatibility
                const baseStyle = 'font-family: Arial, sans-serif; font-size: 10pt;';
                clone.style.cssText = baseStyle;

                // Style all paragraphs
                clone.querySelectorAll('p').forEach((p) => {
                    (p as HTMLElement).style.cssText = `${baseStyle} margin: 6pt 0;`;
                });

                // Style all list items and lists with proper indentation
                clone.querySelectorAll('ul, ol').forEach((list) => {
                    (list as HTMLElement).style.cssText = `${baseStyle} margin-left: 24pt; padding-left: 0; margin-top: 6pt; margin-bottom: 6pt;`;
                });

                clone.querySelectorAll('li').forEach((li) => {
                    (li as HTMLElement).style.cssText = `${baseStyle} margin: 3pt 0;`;
                });

                // Style headings
                clone.querySelectorAll('h1, h2, h3, h4, h5, h6').forEach((h) => {
                    (h as HTMLElement).style.cssText = `${baseStyle} font-weight: bold; margin-top: 12pt; margin-bottom: 6pt;`;
                });

                // Style strong/bold
                clone.querySelectorAll('strong, b').forEach((s) => {
                    (s as HTMLElement).style.cssText = `${baseStyle} font-weight: bold;`;
                });

                const html = clone.innerHTML;
                const text = element.innerText;

                // Create a ClipboardItem with both HTML and plain text
                const blob = new Blob([`<div style="${baseStyle}">${html}</div>`], { type: 'text/html' });
                const textBlob = new Blob([text], { type: 'text/plain' });

                await navigator.clipboard.write([
                    new ClipboardItem({
                        'text/html': blob,
                        'text/plain': textBlob,
                    })
                ]);
                toast.success(`${label} copied with formatting`);
                return true;
            } catch (err) {
                console.error('[TimelineEntry] Rich copy failed, falling back:', err);
            }
        }

        // Fallback to plain text
        if (plainTextFallback) {
            try {
                await navigator.clipboard.writeText(plainTextFallback);
                toast.success(`${label} copied to clipboard (plain text)`);
                return true;
            } catch (err) {
                console.error('[TimelineEntry] Fallback copy failed:', err);
            }
        }
        return false;
    };

    const handleCopyNote = async (e: React.MouseEvent) => {
        e.stopPropagation(); // Prevent card expansion
        const noteArtifact = encounter.artifacts.find(a => a.artifact_type === 'INTERNAL_NOTE');
        const latestNoteVersion = noteArtifact?.versions.find(v => v.version_number === noteArtifact.current_version) || noteArtifact?.versions[0];
        const content = latestNoteVersion?.content || '';
        
        if (content) {
            setCopyTarget('note');
            setTimeout(async () => {
                try {
                    const success = await copyRichText(copyHiddenRef.current, content, 'Note');
                    if (success) {
                        setCopiedNote(true);
                        setTimeout(() => setCopiedNote(false), 2000);
                    }
                } finally {
                    setCopyTarget(null);
                }
            }, 50);
        }
    };

    const handleCopyLetter = (e: React.MouseEvent) => {
        e.stopPropagation(); // Prevent card expansion
        if (!letterContent) return;
        letterCopy.request(letterContent, () => {
            const content = letterContent;
            setLetterSnapshot(content);
            setCopyTarget('letter');
            setTimeout(async () => {
                try {
                    const success = await copyRichText(copyHiddenRef.current, content, 'Letter');
                    if (success) {
                        setCopiedLetter(true);
                        setTimeout(() => setCopiedLetter(false), 2000);
                    }
                } finally {
                    setCopyTarget(null);
                    setLetterSnapshot('');
                }
            }, 50);
        });
    };

    const handleCopySummary = async (e: React.MouseEvent) => {
        e.stopPropagation();
        const artifact = encounter.artifacts.find(a => a.artifact_type === 'PATIENT_SUMMARY');
        const version = artifact?.versions.find(v => v.version_number === artifact.current_version) || artifact?.versions[0];
        const content = version?.content || '';

        if (content) {
            setCopyTarget('summary');
            setTimeout(async () => {
                try {
                    const success = await copyRichText(copyHiddenRef.current, content, 'Patient summary');
                    if (success) {
                        setCopiedSummary(true);
                        setTimeout(() => setCopiedSummary(false), 2000);
                    }
                } finally {
                    setCopyTarget(null);
                }
            }, 50);
        }
    };

    const handleCopyTranscript = async (e: React.MouseEvent) => {
        e.stopPropagation(); // Prevent card expansion
        const transcriptArtifact = encounter.artifacts.find(a => a.artifact_type === 'RAW_TRANSCRIPT');
        const latestVersion = transcriptArtifact?.versions.find(v => v.version_number === transcriptArtifact.current_version) || transcriptArtifact?.versions[0];
        const content = latestVersion?.content || '';
        
        if (content) {
            try {
                await navigator.clipboard.writeText(content);
                toast.success('Transcript copied to clipboard');
                setCopiedTranscript(true);
                setTimeout(() => setCopiedTranscript(false), 2000);
            } catch (err) {
                console.error('[TimelineEntry] Copy transcript failed:', err);
                toast.error('Failed to copy transcript');
            }
        }
    };

    const date = new Date(encounter.encounter_date);
    const formattedDate = date.toLocaleDateString('en-US', {
        month: 'short', day: 'numeric', year: 'numeric'
    });
    const dayOfWeek = date.toLocaleDateString('en-US', { weekday: 'long' });

    const summary = generateSummary(encounter);
    const recordCount = encounter.source_records.length;
    const hasTranscript = encounter.artifacts.some(a => a.artifact_type === 'RAW_TRANSCRIPT' && a.versions.length > 0);
    const hasNotes = encounter.artifacts.some(a => a.artifact_type === 'INTERNAL_NOTE' && a.versions.length > 0);
    const hasLetters = encounter.artifacts.some(a => a.artifact_type === 'REFERRER_LETTER' && a.versions.length > 0);
    const hasReferrals = !!encounter.referrals?.length || encounter.artifacts.some(a => a.artifact_type === 'REFERRAL_LETTER' && a.versions.length > 0);
    const hasSummaries = encounter.artifacts.some(a => a.artifact_type === 'PATIENT_SUMMARY' && a.versions.length > 0);

    const noteArtifact = encounter.artifacts.find(a => a.artifact_type === 'INTERNAL_NOTE');
    const latestNoteVersion = noteArtifact?.versions.find(v => v.version_number === noteArtifact.current_version) || noteArtifact?.versions[0];
    const noteContent = latestNoteVersion?.content || '';

    const letterArtifact = encounter.artifacts.find(a => a.artifact_type === 'REFERRER_LETTER');
    const latestLetterVersion = letterArtifact?.versions.find(v => v.version_number === letterArtifact.current_version) || letterArtifact?.versions[0];
    const letterContent = latestLetterVersion?.content || '';

    const summaryArtifact = encounter.artifacts.find(a => a.artifact_type === 'PATIENT_SUMMARY');
    const latestSummaryVersion = summaryArtifact?.versions.find(v => v.version_number === summaryArtifact.current_version) || summaryArtifact?.versions[0];
    const summaryContent = latestSummaryVersion?.content || '';

    if (!isExpanded) {
        // Collapsed view - compact card
        return (
            <div className="flex gap-4 relative group">
                {/* Timeline connector */}
                <div className="flex flex-col items-center">
                    <div className="w-3 h-3 rounded-full bg-indigo-500 border-2 border-white shadow-sm flex-shrink-0" />
                    {!isLast && (
                        <div className="w-px flex-1 bg-gradient-to-b from-indigo-200 to-transparent min-h-[60px]" />
                    )}
                </div>

                {/* Collapsed Card */}
                <Card
                    className="flex-1 mb-4 cursor-pointer hover:shadow-md transition-all border-slate-200 hover:border-indigo-200 group/card"
                    onClick={() => setIsExpanded(true)}
                >
                    <CardHeader className="py-3 px-4 flex flex-col sm:flex-row items-start justify-between gap-3 space-y-0">
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-slate-800">{formattedDate}</span>
                                <span className="text-slate-400 text-sm">{dayOfWeek}</span>
                                {recordCount > 0 && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-slate-100">
                                        <Mic className="h-2.5 w-2.5 mr-1" />
                                        {recordCount} dictation{recordCount > 1 ? 's' : ''}
                                    </Badge>
                                )}
                                {hasTranscript && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-amber-50 text-amber-700">
                                        <ScrollText className="h-2.5 w-2.5 mr-1" />
                                        Transcript
                                    </Badge>
                                )}
                                {hasNotes && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-blue-50 text-blue-700">
                                        <FileText className="h-2.5 w-2.5 mr-1" />
                                        Notes
                                    </Badge>
                                )}
                                {hasLetters && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-purple-50 text-purple-700">
                                        <MessageSquare className="h-2.5 w-2.5 mr-1" />
                                        Letter
                                    </Badge>
                                )}
                                {hasReferrals && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-teal-50 text-teal-700">
                                        <Mail className="h-2.5 w-2.5 mr-1" />
                                        Referral
                                    </Badge>
                                )}
                                {hasSummaries && (
                                    <Badge variant="secondary" className="text-[10px] h-5 bg-emerald-50 text-emerald-700">
                                        <FileText className="h-2.5 w-2.5 mr-1" />
                                        Summary
                                    </Badge>
                                )}
                            </div>
                            <p className="text-sm text-slate-600 mt-1.5 line-clamp-2">{summary}</p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 sm:ml-2">
                            {hasTranscript && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={handleCopyTranscript}
                                    className={`h-7 px-2.5 gap-1.5 transition-all text-xs font-medium border-slate-200 shadow-sm ${
                                        copiedTranscript 
                                            ? 'bg-green-50 border-green-200 text-green-700 hover:bg-green-50 hover:text-green-700' 
                                            : 'bg-white hover:bg-slate-50 hover:text-indigo-600'
                                    }`}
                                >
                                    {copiedTranscript ? (
                                        <>
                                            <Check className="h-3.5 w-3.5 animate-pulse" />
                                            <span>Copied</span>
                                        </>
                                    ) : (
                                        <>
                                            <ScrollText className="h-3.5 w-3.5 text-slate-400 group-hover/card:text-indigo-500" />
                                            <span>Copy Transcript</span>
                                        </>
                                    )}
                                </Button>
                            )}
                            {hasNotes && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={handleCopyNote}
                                    className={`h-7 px-2.5 gap-1.5 transition-all text-xs font-medium border-slate-200 shadow-sm ${
                                        copiedNote 
                                            ? 'bg-green-50 border-green-200 text-green-700 hover:bg-green-50 hover:text-green-700' 
                                            : 'bg-white hover:bg-slate-50 hover:text-indigo-600'
                                    }`}
                                >
                                    {copiedNote ? (
                                        <>
                                            <Check className="h-3.5 w-3.5 animate-pulse" />
                                            <span>Note Copied</span>
                                        </>
                                    ) : (
                                        <>
                                            <FileText className="h-3.5 w-3.5 text-slate-400 group-hover/card:text-indigo-500" />
                                            <span>Copy Note</span>
                                        </>
                                    )}
                                </Button>
                            )}
                            {hasLetters && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={handleCopyLetter}
                                    className={`h-7 px-2.5 gap-1.5 transition-all text-xs font-medium border-slate-200 shadow-sm ${
                                        copiedLetter 
                                            ? 'bg-green-50 border-green-200 text-green-700 hover:bg-green-50 hover:text-green-700' 
                                            : 'bg-white hover:bg-slate-50 hover:text-indigo-600'
                                    }`}
                                >
                                    {copiedLetter ? (
                                        <>
                                            <Check className="h-3.5 w-3.5 animate-pulse" />
                                            <span>Letter Copied</span>
                                        </>
                                    ) : (
                                        <>
                                            <MessageSquare className="h-3.5 w-3.5 text-slate-400 group-hover/card:text-indigo-500" />
                                            <span>Copy Letter</span>
                                        </>
                                    )}
                                </Button>
                            )}
                            {hasSummaries && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={handleCopySummary}
                                    className={`h-7 px-2.5 gap-1.5 transition-all text-xs font-medium border-slate-200 shadow-sm ${
                                        copiedSummary
                                            ? 'bg-green-50 border-green-200 text-green-700 hover:bg-green-50 hover:text-green-700'
                                            : 'bg-white hover:bg-slate-50 hover:text-indigo-600'
                                    }`}
                                >
                                    {copiedSummary ? (
                                        <><Check className="h-3.5 w-3.5 animate-pulse" /><span>Summary Copied</span></>
                                    ) : (
                                        <><FileText className="h-3.5 w-3.5 text-slate-400 group-hover/card:text-indigo-500" /><span>Copy Patient Summary</span></>
                                    )}
                                </Button>
                            )}
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-slate-400 group-hover/card:text-indigo-600 transition-colors"
                            >
                                <ChevronDown className="h-4 w-4" />
                            </Button>
                        </div>
                    </CardHeader>
                </Card>

                <LetterCopyWarning {...letterCopy} currentText={letterContent} />

                {/* Hidden container for copying with rich formatting (rendered only on demand) */}
                {copyTarget && (
                    <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', opacity: 0, pointerEvents: 'none' }}>
                        <div ref={copyHiddenRef}>
                            <ReactMarkdown>
                                {copyTarget === 'note' ? noteContent : copyTarget === 'letter' ? letterSnapshot : summaryContent}
                            </ReactMarkdown>
                        </div>
                    </div>
                )}
            </div>
        );
    }

    // Expanded view - full details
    return (
        <div className="flex gap-4 relative group">
            {/* Timeline connector */}
            <div className="flex flex-col items-center">
                <div className="w-3 h-3 rounded-full bg-indigo-600 border-2 border-indigo-100 shadow-md flex-shrink-0" />
                {!isLast && (
                    <div className="w-px flex-1 bg-gradient-to-b from-indigo-300 to-indigo-100 min-h-[100px]" />
                )}
            </div>

            {/* Expanded Card */}
            <Card className="flex-1 mb-4 border-indigo-200 shadow-lg">
                <CardHeader className="py-3 px-4 bg-gradient-to-r from-indigo-50 to-slate-50 border-b border-indigo-100 flex flex-row items-center justify-between space-y-0">
                    <div className="flex items-center gap-3">
                        <Calendar className="h-5 w-5 text-indigo-600" />
                        <div>
                            <span className="font-bold text-lg text-slate-800">{formattedDate}</span>
                            <span className="text-slate-400 text-sm ml-2">{dayOfWeek}</span>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <CreateDocumentDialog
                            patientId={patientId}
                            patientName={patientName}
                            encounters={allEncounters}
                            defaultEncounterId={encounter.id}
                            asIconButton
                        />
                        <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setIsExpanded(false)}
                            className="h-7 px-2 text-indigo-600 hover:text-indigo-800"
                        >
                            <ChevronUp className="h-4 w-4 mr-1" />
                            Collapse
                        </Button>
                    </div>
                </CardHeader>

                <CardContent className="py-4 px-4 space-y-4">
                    <LetterCopyWarning {...letterCopy} currentText={letterContent} />
                    <div className="flex flex-wrap gap-2" aria-label="Copy encounter documents">
                        <Button variant="outline" size="sm" disabled={!letterContent} onClick={handleCopyLetter}>{letterContent ? (copiedLetter ? 'Letter Copied' : 'Copy Letter') : 'No letter'}</Button>
                        <Button variant="outline" size="sm" disabled={!noteContent} onClick={handleCopyNote}>{noteContent ? (copiedNote ? 'Note Copied' : 'Copy Note') : 'No note'}</Button>
                        <Button variant="outline" size="sm" disabled={!summaryContent} onClick={handleCopySummary}>{summaryContent ? (copiedSummary ? 'Summary Copied' : 'Copy Patient Summary') : 'No patient summary'}</Button>
                    </div>
                    {copyTarget && (
                        <div style={{ position: 'absolute', left: '-9999px', top: '-9999px', opacity: 0, pointerEvents: 'none' }}>
                            <div ref={copyHiddenRef}><ReactMarkdown>{copyTarget === 'note' ? noteContent : copyTarget === 'letter' ? letterSnapshot : summaryContent}</ReactMarkdown></div>
                        </div>
                    )}
                    {/* REFERRER LETTERS */}
                    <div className="space-y-3">
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Referrer Letters
                        </h4>
                        <ArtifactSection
                            encounterId={encounter.id}
                            type="REFERRER_LETTER"
                            initialArtifact={encounter.artifacts.find(a => a.artifact_type === 'REFERRER_LETTER')}
                            patientId={patientId}
                            patientName={patientName}
                            encounterDate={encounter.encounter_date}
                        />
                    </div>

                    {/* INTERNAL NOTES */}
                    <details className="space-y-3">
                        <summary className="cursor-pointer text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Internal Notes
                        </summary>
                        <ArtifactSection
                            encounterId={encounter.id}
                            type="INTERNAL_NOTE"
                            initialArtifact={encounter.artifacts.find(a => a.artifact_type === 'INTERNAL_NOTE')}
                        />
                    </details>

                    {/* SOURCE DICTATIONS */}
                    {encounter.source_records.length > 0 && (
                        <div className="space-y-3">
                            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-2">
                                <div className="h-px bg-gray-200 flex-1" />
                                Source Dictations ({encounter.source_records.length})
                                <div className="h-px bg-gray-200 flex-1" />
                            </h4>

                            {encounter.source_records.map((record) => (
                                <SourceRecordCard key={record.id} record={record} />
                            ))}
                        </div>
                    )}

                    {/* SMART NOTE TRANSCRIPT */}
                    {hasTranscript && (
                        <div className="space-y-3">
                            <Button variant="outline" size="sm" onClick={() => setIsTranscriptExpanded(value => !value)}>
                                {isTranscriptExpanded ? <ChevronUp className="h-4 w-4 mr-1" /> : <ChevronDown className="h-4 w-4 mr-1" />}
                                {isTranscriptExpanded ? 'Hide transcript' : 'Show transcript'}
                            </Button>
                            {isTranscriptExpanded && (
                                <ArtifactSection
                                    encounterId={encounter.id}
                                    type="RAW_TRANSCRIPT"
                                    initialArtifact={encounter.artifacts.find(a => a.artifact_type === 'RAW_TRANSCRIPT')}
                                    readOnly
                                />
                            )}
                        </div>
                    )}

                    {!!encounter.referrals?.length && (
                        <section id={`incoming-referrals-${encounter.id}`} className="space-y-3 scroll-mt-24" aria-label="Incoming referrals">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Incoming referrals</h4>
                            {encounter.referrals.map((referral, index) => (
                                <div key={`${referral.importedAt}-${index}`} className="space-y-2 rounded-md border p-3">
                                    <p className="text-xs font-medium text-muted-foreground">
                                        {referral.mode === 'endoscopy' ? 'Endoscopy' : 'Consult'} referral · Source text
                                    </p>
                                    <ReferralHighlightedText text={referral.text} />
                                </div>
                            ))}
                        </section>
                    )}

                    {/* REFERRAL LETTERS (OUTBOUND) */}
                    <div className="space-y-3">
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Referral Letters (Outbound)
                        </h4>
                        <ArtifactSection
                            encounterId={encounter.id}
                            type="REFERRAL_LETTER"
                            initialArtifact={encounter.artifacts.find(a => a.artifact_type === 'REFERRAL_LETTER')}
                            patientId={patientId}
                            patientName={patientName}
                            encounterDate={encounter.encounter_date}
                        />
                    </div>

                    {/* PATIENT SUMMARIES */}
                    <div className="space-y-3">
                        <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                            Patient Summaries
                        </h4>
                        <ArtifactSection
                            encounterId={encounter.id}
                            type="PATIENT_SUMMARY"
                            initialArtifact={encounter.artifacts.find(a => a.artifact_type === 'PATIENT_SUMMARY')}
                        />
                    </div>
                </CardContent>
            </Card>
        </div>
    );
}
