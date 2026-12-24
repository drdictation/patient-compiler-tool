'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Worker } from 'tesseract.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';
import { saveReferralIntakeResult } from '@/app/actions';
import { guessReferralIdentity, MAX_REFERRAL_CHARS, parseReferralDob, type ReferralIntakeMode } from '@/lib/referral-text';
import { ReferralHighlightedText } from '@/components/referral-highlighted-text';

interface ReferralIntakeDialogProps {
    isOpen: boolean;
    initialImage?: File | null;
    onClose: () => void;
    onPatientPrepped?: (patientId: string) => void;
}
const OCR_ASSETS = '/static/referral-ocr';

export function ReferralIntakeDialog({ isOpen, initialImage, onClose, onPatientPrepped }: ReferralIntakeDialogProps) {
    const router = useRouter();
    const [mode, setMode] = useState<ReferralIntakeMode>('endoscopy');
    const [text, setText] = useState('');
    const [manualName, setManualName] = useState<string | null>(null);
    const [manualDob, setManualDob] = useState<string | null>(null);
    const suggestedIdentity = useMemo(() => guessReferralIdentity(text), [text]);
    const name = manualName ?? suggestedIdentity.name;
    const dob = manualDob ?? suggestedIdentity.dob;
    const [confirmed, setConfirmed] = useState(false);
    const [imageUrl, setImageUrl] = useState('');
    const [scanning, setScanning] = useState(false);
    const [saving, setSaving] = useState(false);
    const [scanError, setScanError] = useState('');
    const fileInput = useRef<HTMLInputElement>(null);
    const scanRef = useRef<{ worker?: Worker; cancelled: boolean } | null>(null);
    const previewRef = useRef('');

    const cancelScan = useCallback(() => {
        const job = scanRef.current;
        scanRef.current = null;
        if (job) {
            job.cancelled = true;
            if (job.worker) void job.worker.terminate().catch(() => {});
        }
    }, []);

    useEffect(() => {
        if (!isOpen) {
            setText(''); setManualName(null); setManualDob(null); setConfirmed(false);
            setImageUrl(''); setScanError(''); setScanning(false); setSaving(false);
        }
        return () => {
            cancelScan();
            if (previewRef.current) URL.revokeObjectURL(previewRef.current);
            previewRef.current = '';
        };
    }, [isOpen, cancelScan]);

    const applyText = useCallback((value: string) => {
        setText(value);
        setConfirmed(false);
    }, []);

    const scanImage = useCallback(async (file: File) => {
        if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) {
            setScanError('Choose an image under 20 MB, or paste the referral text.');
            return;
        }
        cancelScan();
        if (previewRef.current) URL.revokeObjectURL(previewRef.current);
        previewRef.current = URL.createObjectURL(file);
        setImageUrl(previewRef.current);
        setText(''); setManualName(null); setManualDob(null); setConfirmed(false);
        setScanError(''); setScanning(true);
        const job: { worker?: Worker; cancelled: boolean } = { cancelled: false };
        scanRef.current = job;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const scan = async () => {
                const { createWorker } = await import('tesseract.js');
                if (job.cancelled) return '';
                const worker = await createWorker('eng', 1, {
                    workerPath: OCR_ASSETS + '/worker.min.js',
                    corePath: OCR_ASSETS + '/tesseract-core-lstm.wasm.js',
                    langPath: OCR_ASSETS,
                    workerBlobURL: false,
                    errorHandler: () => {}, // In-flight errors reject; the deadline also covers a worker startup failure.
                });
                if (job.cancelled) {
                    await worker.terminate();
                    return '';
                }
                job.worker = worker;
                return (await worker.recognize(file)).data.text;
            };
            const value = await Promise.race([
                scan(),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('OCR timed out')), 60_000); }),
            ]);
            if (scanRef.current !== job) return;
            if (!value.trim()) throw new Error('No text found');
            applyText(value);
        } catch {
            if (scanRef.current === job) setScanError('Could not read this image. Try a sharper screenshot or paste the referral text.');
        } finally {
            if (timer) clearTimeout(timer);
            if (scanRef.current === job) {
                cancelScan();
                setScanning(false);
            }
        }
    }, [applyText, cancelScan]);

    useEffect(() => {
        if (isOpen && initialImage) void scanImage(initialImage);
    }, [isOpen, initialImage, scanImage]);

    const save = async () => {
        if (saving || scanning || !confirmed || !text.trim() || text.length > MAX_REFERRAL_CHARS || !name.trim() || !parseReferralDob(dob)) return;
        setSaving(true);
        try {
            const result = await saveReferralIntakeResult({ mode, name, dob, text });
            if (!result.success) {
                toast.error(result.error);
                return;
            }
            toast.success('Referral saved to the patient’s timeline.', {
                action: { label: 'View referral', onClick: () => router.push(`/patient/${result.patientId}#incoming-referrals-${result.encounterId}`) },
            });
            onPatientPrepped?.(result.patientId);
            onClose();
        } catch {
            toast.error('Could not save the referral. Your text is still here.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={open => { if (!open && !saving) onClose(); }}>
            <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto"
                onPaste={event => {
                    const image = Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/'));
                    if (saving) return;
                    if (image) {
                        event.preventDefault();
                        void scanImage(image);
                        return;
                    }
                    const target = event.target;
                    if (target instanceof HTMLInputElement || (target instanceof HTMLElement && target.isContentEditable)) return;
                    const completeReplacement = !(target instanceof HTMLTextAreaElement) ||
                        (target.selectionStart === 0 && target.selectionEnd === target.value.length);
                    const pasted = event.clipboardData.getData('text/plain');
                    if (!completeReplacement || !pasted.trim()) return;
                    event.preventDefault();
                    cancelScan();
                    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
                    previewRef.current = '';
                    setImageUrl(''); setScanError(''); setScanning(false);
                    setText(pasted); setManualName(null); setManualDob(null); setConfirmed(false);
                }}>
                <DialogHeader>
                    <DialogTitle>Import referral</DialogTitle>
                    <DialogDescription>Paste an image or the referral text. The image is read on this device. No AI summary is generated.</DialogDescription>
                </DialogHeader>
                <div className="flex flex-wrap gap-2">
                    <Button variant={mode === 'general' ? 'default' : 'outline'} aria-pressed={mode === 'general'} onClick={() => setMode('general')} disabled={saving}>Consult</Button>
                    <Button variant={mode === 'endoscopy' ? 'default' : 'outline'} aria-pressed={mode === 'endoscopy'} onClick={() => setMode('endoscopy')} disabled={saving}>Endoscopy</Button>
                    <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={saving}>Choose image</Button>
                    <input ref={fileInput} type="file" accept="image/*" className="hidden" onChange={e => {
                        const image = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (image) void scanImage(image);
                    }} />
                </div>
                {imageUrl && (
                    <details className="text-sm">
                        <summary className="cursor-pointer">View original screenshot</summary>
                        {/* Local, temporary blob URL: the image is not uploaded. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={imageUrl} alt="Original referral screenshot" className="mt-2 max-w-full rounded border" />
                    </details>
                )}
                {scanning && <p role="status" className="text-sm">Reading screenshot on this device…</p>}
                {scanError && <p role="alert" className="text-sm text-red-700">{scanError}</p>}
                <div className="space-y-1">
                    <Label htmlFor="import-referral-text">Referral text</Label>
                    <Textarea id="import-referral-text" value={text} disabled={scanning || saving}
                        className="min-h-28" placeholder="Paste text here or paste a screenshot into this window"
                        onChange={event => applyText(event.target.value)} />
                    {text.length > MAX_REFERRAL_CHARS && <p role="alert">Referral text is too long to save.</p>}
                </div>
                {!!text.trim() && (
                    <div className="max-h-48 overflow-auto rounded-md border bg-slate-50 p-3" aria-label="Highlighted referral preview">
                        <ReferralHighlightedText text={text} />
                    </div>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1"><Label htmlFor="import-referral-name">Patient name</Label>
                        <Input id="import-referral-name" value={name} disabled={saving || scanning}
                            onChange={e => { setManualName(e.target.value); setConfirmed(false); }} /></div>
                    <div className="space-y-1"><Label htmlFor="import-referral-dob">Date of birth</Label>
                        <Input id="import-referral-dob" value={dob} placeholder="DD/MM/YYYY" disabled={saving || scanning}
                            onChange={e => { setManualDob(e.target.value); setConfirmed(false); }} /></div>
                </div>
                <label className="flex items-start gap-2 text-sm">
                    <input className="mt-1" type="checkbox" checked={confirmed} disabled={saving || scanning}
                        onChange={e => setConfirmed(e.target.checked)} />
                    <span>I’ve checked the name and date of birth against the referral. If there’s no matching name, this creates a patient record.</span>
                </label>
                <DialogFooter>
                    <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
                    <Button onClick={() => void save()} disabled={saving || scanning || !confirmed || !name.trim() || !parseReferralDob(dob) || !text.trim() || text.length > MAX_REFERRAL_CHARS}>
                        {saving ? 'Saving…' : 'Save referral'}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
