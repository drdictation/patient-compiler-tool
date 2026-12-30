'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Check, Copy, ExternalLink, ListFilter, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
    buildAupdNameSearchUrl,
    normalizeDoctorKey,
    type HealthlinkEntry,
} from '@/lib/healthlink-shared';

interface HealthlinkEdiButtonProps {
    doctorName: string;
    directory: Record<string, HealthlinkEntry>;
    onSelectEdi: (key: string, edi: string, matchedInfo: string, doctorName: string) => Promise<void>;
}

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

export function HealthlinkEdiButton({
    doctorName,
    directory,
    onSelectEdi,
}: HealthlinkEdiButtonProps) {
    const [copied, setCopied] = useState(false);
    const [open, setOpen] = useState(false);
    const [remember, setRemember] = useState(true);
    const [manualEdi, setManualEdi] = useState('');
    const [saving, setSaving] = useState(false);

    const key = normalizeDoctorKey(doctorName);
    if (!key) return null;

    const entry = directory[key];
    const hasSingleEdi = Boolean(entry?.edi) && entry?.status !== 'multiple';
    const isMultiple = entry?.status === 'multiple' && (entry.candidates?.length || 0) > 0;
    const aupdUrl = buildAupdNameSearchUrl(doctorName);

    const flashCopied = (edi: string) => {
        setCopied(true);
        toast.success(`Copied HealthLink EDI: ${edi}`);
        setTimeout(() => setCopied(false), 1800);
    };

    const handleButtonClick = async (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();

        if (hasSingleEdi && entry?.edi) {
            const ok = await copyText(entry.edi);
            if (ok) {
                flashCopied(entry.edi);
            } else {
                toast.error(`Copy failed — EDI is ${entry.edi}`);
            }
            return;
        }
        setOpen(true);
    };

    const handleChooseCandidate = async (edi: string, text: string) => {
        if (!edi) return;
        const ok = await copyText(edi);
        if (ok) {
            flashCopied(edi);
        } else {
            toast.error(`Copy failed — EDI is ${edi}`);
        }
        if (remember) {
            setSaving(true);
            try {
                await onSelectEdi(entry?.key || key, edi, text, doctorName);
            } catch {
                toast.error('Failed to save selection to cache');
            } finally {
                setSaving(false);
            }
        }
        setOpen(false);
    };

    const handleManualSave = async (e: React.FormEvent) => {
        e.preventDefault();
        const cleaned = manualEdi.trim();
        if (!cleaned) return;
        const ok = await copyText(cleaned);
        if (ok) {
            flashCopied(cleaned);
        }
        setSaving(true);
        try {
            await onSelectEdi(entry?.key || key, cleaned, `${doctorName} (manual)`, doctorName);
            setManualEdi('');
            setOpen(false);
        } catch {
            toast.error('Failed to save EDI');
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            {hasSingleEdi ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleButtonClick}
                    title={`${doctorName}${entry?.matchedInfo ? ` — ${entry.matchedInfo}` : ''}`}
                    className={
                        copied
                            ? 'h-7 px-2 text-xs gap-1 font-mono bg-emerald-50 border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                            : 'h-7 px-2 text-xs gap-1 font-mono border-sky-200 bg-sky-50/60 text-sky-800 hover:bg-sky-100/70'
                    }
                >
                    {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    <span>{copied ? 'Copied' : `EDI: ${entry.edi}`}</span>
                </Button>
            ) : isMultiple ? (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleButtonClick}
                    title={`Multiple HealthLink matches for ${doctorName} — click to choose`}
                    className="h-7 px-2 text-xs gap-1 font-medium border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                >
                    <ListFilter className="h-3 w-3" />
                    <span>EDI ({entry.hitCount || entry.candidates.length})</span>
                </Button>
            ) : (
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleButtonClick}
                    title={`No cached HealthLink EDI for ${doctorName} — click to search or paste`}
                    className="h-7 px-2 text-xs gap-1 text-muted-foreground hover:text-foreground"
                >
                    <Search className="h-3 w-3" />
                    <span>EDI?</span>
                </Button>
            )}

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent
                    className="sm:max-w-lg"
                    onClick={(e) => e.stopPropagation()}
                >
                    <DialogHeader>
                        <DialogTitle>HealthLink EDI — {doctorName}</DialogTitle>
                        <DialogDescription>
                            {isMultiple
                                ? 'Multiple directory matches found. Pick the right clinic to copy its EDI.'
                                : 'No cached EDI found yet. Search AUPD or paste the EDI below to save it.'}
                        </DialogDescription>
                    </DialogHeader>

                    {isMultiple && (
                        <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                            {entry.candidates.map((cand, idx) => (
                                <div
                                    key={`${cand.edi}-${idx}`}
                                    className="flex items-center justify-between gap-3 rounded-md border p-2.5 bg-slate-50"
                                >
                                    <div className="min-w-0 flex-1 text-xs text-slate-700 leading-snug">
                                        <span className="font-medium text-slate-500 mr-1">
                                            {idx + 1}.
                                        </span>
                                        {cand.text || cand.edi}
                                    </div>
                                    <Button
                                        type="button"
                                        size="sm"
                                        className="h-7 px-2.5 text-xs font-mono shrink-0"
                                        disabled={!cand.edi || saving}
                                        onClick={() => handleChooseCandidate(cand.edi, cand.text)}
                                    >
                                        <Copy className="h-3 w-3 mr-1" />
                                        {cand.edi || 'N/A'}
                                    </Button>
                                </div>
                            ))}

                            <div className="flex items-center gap-2 pt-1">
                                <Checkbox
                                    id={`remember-edi-${key}`}
                                    checked={remember}
                                    onCheckedChange={(checked) => setRemember(checked === true)}
                                />
                                <Label
                                    htmlFor={`remember-edi-${key}`}
                                    className="text-xs text-muted-foreground cursor-pointer"
                                >
                                    Remember choice for future visits
                                </Label>
                            </div>
                        </div>
                    )}

                    <form onSubmit={handleManualSave} className="space-y-2 pt-2 border-t">
                        <Label htmlFor={`manual-edi-${key}`} className="text-xs font-medium">
                            Manual EDI
                        </Label>
                        <div className="flex items-center gap-2">
                            <Input
                                id={`manual-edi-${key}`}
                                value={manualEdi}
                                onChange={(e) => setManualEdi(e.target.value)}
                                placeholder="Paste 8-char EDI (e.g. northsid)"
                                className="h-8 text-xs font-mono"
                            />
                            <Button
                                type="submit"
                                size="sm"
                                className="h-8 px-3 text-xs shrink-0"
                                disabled={!manualEdi.trim() || saving}
                            >
                                Copy &amp; Save
                            </Button>
                        </div>
                    </form>

                    <div className="flex justify-end pt-1">
                        <a
                            href={aupdUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs text-sky-700 hover:underline"
                        >
                            <ExternalLink className="h-3.5 w-3.5" />
                            Search AUPD for {doctorName}
                        </a>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
}
