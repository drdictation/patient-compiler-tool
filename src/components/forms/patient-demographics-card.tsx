'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Loader2, Save, Search, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { FormPatient } from './types';

interface PatientDemographicsCardProps {
    patient: FormPatient;
    onChange: (next: FormPatient) => void;
    requestDate: string;
    onRequestDateChange: (val: string) => void;
    onPatientSelected?: (p: FormPatient) => void;
    onOcrExtras?: (extras: { request_for?: string; clinical_details?: string }) => void;
    showExtraFields?: boolean;
}

export function PatientDemographicsCard({
    patient,
    onChange,
    requestDate,
    onRequestDateChange,
    onPatientSelected,
    onOcrExtras,
    showExtraFields = true,
}: PatientDemographicsCardProps) {
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<FormPatient[]>([]);
    const [searching, setSearching] = useState(false);
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [ocrLoading, setOcrLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [dragging, setDragging] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                setDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutside);
        return () => document.removeEventListener('mousedown', handleOutside);
    }, []);

    useEffect(() => {
        if (!dropdownOpen) return;
        const timer = setTimeout(async () => {
            setSearching(true);
            try {
                const res = await fetch(`/api/local-forms/directory?q=${encodeURIComponent(searchQuery)}&limit=25`);
                const data = (await res.json()) as { ok?: boolean; patients?: FormPatient[] };
                if (data.ok && Array.isArray(data.patients)) {
                    setSearchResults(data.patients);
                }
            } catch {
                // ignore
            } finally {
                setSearching(false);
            }
        }, 180);
        return () => clearTimeout(timer);
    }, [searchQuery, dropdownOpen]);

    const applyOcrDemographics = (demo: Record<string, unknown>, provider?: string) => {
        const pick = (k: string) => (typeof demo[k] === 'string' && (demo[k] as string).trim() ? (demo[k] as string).trim() : '');
        const next: FormPatient = {
            ...patient,
            name: pick('name') || patient.name,
            firstname: pick('firstname') || patient.firstname,
            surname: pick('surname') || patient.surname,
            dob: pick('dob') || patient.dob,
            sex: pick('sex') || patient.sex,
            urn: pick('urn') || patient.urn,
            address: pick('full_address') || pick('address') || patient.address,
            full_address: pick('full_address') || pick('address') || patient.full_address,
            suburb: pick('suburb') || patient.suburb,
            mobile_phone: pick('mobile_phone') || pick('phone') || patient.mobile_phone,
            phone: pick('phone') || pick('mobile_phone') || patient.phone,
            email: pick('email') || patient.email,
            medicare_number: pick('medicare_number') || pick('medicare') || patient.medicare_number,
            medicare_ref_number: pick('medicare_ref_number') || patient.medicare_ref_number,
            medicare: pick('medicare') || pick('medicare_number') || patient.medicare,
            private_health: pick('private_health') || patient.private_health,
            usual_gp: pick('usual_gp') || pick('referring_doctor') || patient.usual_gp,
            referring_doctor: pick('referring_doctor') || patient.referring_doctor,
        };
        onChange(next);
        if (onOcrExtras && (pick('request_for') || pick('clinical_details'))) {
            onOcrExtras({
                request_for: pick('request_for') || undefined,
                clinical_details: pick('clinical_details') || undefined,
            });
        }
        toast.success(`Autofilled via ${provider || 'OCR'}`);
    };

    const handleCapture = async () => {
        setOcrLoading(true);
        try {
            const res = await fetch('/api/local-forms/ocr', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ mode: 'capture' }),
            });
            const data = (await res.json()) as { ok?: boolean; error?: string; demographics?: Record<string, unknown> };
            if (!res.ok || !data.ok || !data.demographics) {
                throw new Error(data.error || 'Screen capture failed');
            }
            applyOcrDemographics(data.demographics, String(data.demographics.provider || 'Apple Vision'));
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Screen capture failed');
        } finally {
            setOcrLoading(false);
        }
    };

    const handleImageFile = async (file: File) => {
        setOcrLoading(true);
        try {
            const fd = new FormData();
            fd.append('image', file);
            const res = await fetch('/api/local-forms/ocr', { method: 'POST', body: fd });
            const data = (await res.json()) as { ok?: boolean; error?: string; demographics?: Record<string, unknown> };
            if (!res.ok || !data.ok || !data.demographics) {
                throw new Error(data.error || 'OCR failed');
            }
            applyOcrDemographics(data.demographics, String(data.demographics.provider || 'Apple Vision'));
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'OCR failed');
        } finally {
            setOcrLoading(false);
        }
    };

    useEffect(() => {
        const onPaste = (e: ClipboardEvent) => {
            const items = e.clipboardData?.items;
            if (!items) return;
            for (const item of items) {
                if (item.type.startsWith('image/')) {
                    const file = item.getAsFile();
                    if (file) {
                        e.preventDefault();
                        void handleImageFile(file);
                        break;
                    }
                }
            }
        };
        window.addEventListener('paste', onPaste);
        return () => window.removeEventListener('paste', onPaste);
    });

    const handleSaveDemographics = async () => {
        if (!patient.name.trim()) {
            toast.error('Enter patient name first');
            return;
        }
        setSaving(true);
        try {
            const res = await fetch('/api/local-forms/directory', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ patient, source: 'manual' }),
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || 'Save failed');
            toast.success('Demographics saved to local SQLite');
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Save failed');
        } finally {
            setSaving(false);
        }
    };

    const updateField = (key: keyof FormPatient, value: string) => {
        const next: FormPatient = { ...patient, [key]: value };
        if (key === 'address') next.full_address = value;
        if (key === 'phone') next.mobile_phone = value;
        if (key === 'medicare') next.medicare_number = value;
        onChange(next);
    };

    const selectPatient = (p: FormPatient) => {
        const normalized: FormPatient = {
            ...p,
            address: p.full_address || p.address || '',
            full_address: p.full_address || p.address || '',
            phone: p.mobile_phone || p.phone || p.home_phone || '',
            medicare: p.medicare_number || p.medicare || '',
        };
        onChange(normalized);
        onPatientSelected?.(normalized);
        setSearchQuery(p.name);
        setDropdownOpen(false);
    };

    return (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex items-start justify-between gap-2">
                <div>
                    <h2 className="text-base font-semibold text-slate-900">Patient Demographics</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                        Search local directory or paste (Cmd+V) a screenshot.
                    </p>
                </div>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleSaveDemographics}
                    disabled={saving || !patient.name.trim()}
                    className="h-7 px-2 text-xs gap-1 shrink-0"
                    title="Save edited demographics to local SQLite"
                >
                    {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
                    Save
                </Button>
            </div>

            {/* Patient Lookup */}
            <div className="relative" ref={containerRef}>
                <Label htmlFor="dir-search" className="text-xs font-medium text-slate-700">
                    Patient Lookup
                </Label>
                <div className="relative mt-1">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                    <Input
                        id="dir-search"
                        value={searchQuery}
                        onFocus={() => setDropdownOpen(true)}
                        onChange={(e) => {
                            setSearchQuery(e.target.value);
                            setDropdownOpen(true);
                        }}
                        placeholder="Search by name, URN, DOB, suburb..."
                        className="pl-8 text-sm"
                    />
                    {searching && (
                        <Loader2 className="absolute right-2.5 top-2.5 h-4 w-4 animate-spin text-slate-400" />
                    )}
                </div>
                {dropdownOpen && searchResults.length > 0 && (
                    <div className="absolute z-40 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                        {searchResults.map((p) => (
                            <button
                                key={p.id || p.name}
                                type="button"
                                onClick={() => selectPatient(p)}
                                className="w-full px-3 py-2 text-left hover:bg-slate-50 border-b border-slate-100 last:border-b-0 flex items-center justify-between gap-2"
                            >
                                <div className="min-w-0">
                                    <div className="text-sm font-medium text-slate-900 truncate">{p.name}</div>
                                    <div className="text-[11px] text-slate-500 truncate">
                                        {[
                                            p.dob ? `DOB ${p.dob}` : null,
                                            p.urn ? `URN ${p.urn}` : null,
                                            p.suburb || null,
                                        ]
                                            .filter(Boolean)
                                            .join(' · ') || 'No extra details'}
                                    </div>
                                </div>
                                {p.sourceLabel && (
                                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                        {p.sourceLabel}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Autofill from Screenshot */}
            <div
                onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file && file.type.startsWith('image/')) {
                        void handleImageFile(file);
                    }
                }}
                className={`rounded-lg border border-dashed p-3 text-center transition-colors ${
                    dragging
                        ? 'border-emerald-500 bg-emerald-50'
                        : 'border-emerald-300 bg-emerald-50/40'
                }`}
            >
                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                    Autofill from Screenshot
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 mb-2">
                    Capture demographics from screen or drag/paste below.
                </p>
                <Button
                    type="button"
                    size="sm"
                    onClick={handleCapture}
                    disabled={ocrLoading}
                    className="bg-emerald-700 hover:bg-emerald-800 text-white h-8 text-xs gap-1.5"
                >
                    {ocrLoading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                        <Camera className="h-3.5 w-3.5" />
                    )}
                    Capture Selection
                </Button>
                <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={ocrLoading}
                    className="mt-2 w-full rounded-md border border-dashed border-slate-300 bg-white/80 px-2 py-2.5 text-[11px] text-slate-500 hover:bg-white hover:text-slate-700 flex items-center justify-center gap-1.5"
                >
                    <Upload className="h-3 w-3" />
                    Click to upload, paste (Cmd+V), or drag screenshot
                </button>
                <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleImageFile(file);
                        e.target.value = '';
                    }}
                />
            </div>

            {patient.canonical_patient_id && (
                <div className="flex items-center gap-1.5 rounded-md bg-indigo-50 px-2.5 py-1.5 text-[11px] text-indigo-800 border border-indigo-200/70">
                    <Check className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
                    <span className="truncate">Linked to Patient Compiler record</span>
                </div>
            )}

            {/* Editable Demographic Fields */}
            <div className="grid grid-cols-2 gap-3">
                <div>
                    <Label htmlFor="demo-date" className="text-xs">Referral Date</Label>
                    <Input
                        id="demo-date"
                        type="date"
                        value={requestDate}
                        onChange={(e) => onRequestDateChange(e.target.value)}
                        className="mt-1 text-sm"
                    />
                </div>
                <div>
                    <Label htmlFor="demo-urn" className="text-xs">URN / Patient ID</Label>
                    <Input
                        id="demo-urn"
                        value={patient.urn || ''}
                        onChange={(e) => updateField('urn', e.target.value)}
                        placeholder="Optional"
                        className="mt-1 text-sm"
                    />
                </div>

                <div className="col-span-2">
                    <Label htmlFor="demo-name" className="text-xs">Name</Label>
                    <Input
                        id="demo-name"
                        value={patient.name || ''}
                        onChange={(e) => updateField('name', e.target.value)}
                        placeholder="Patient full name"
                        className="mt-1 text-sm"
                    />
                </div>

                <div>
                    <Label htmlFor="demo-dob" className="text-xs">Date of Birth</Label>
                    <Input
                        id="demo-dob"
                        type="date"
                        value={patient.dob || ''}
                        onChange={(e) => updateField('dob', e.target.value)}
                        className="mt-1 text-sm"
                    />
                </div>
                <div>
                    <Label htmlFor="demo-phone" className="text-xs">Mobile / Phone</Label>
                    <Input
                        id="demo-phone"
                        value={patient.phone || patient.mobile_phone || ''}
                        onChange={(e) => updateField('phone', e.target.value)}
                        placeholder="e.g. 0412 345 678"
                        className="mt-1 text-sm"
                    />
                </div>

                {showExtraFields && (
                    <>
                        <div>
                            <Label htmlFor="demo-home-phone" className="text-xs">Home Phone</Label>
                            <Input
                                id="demo-home-phone"
                                value={patient.home_phone || ''}
                                onChange={(e) => updateField('home_phone', e.target.value)}
                                placeholder="Optional"
                                className="mt-1 text-sm"
                            />
                        </div>
                        <div>
                            <Label htmlFor="demo-sex" className="text-xs">Sex</Label>
                            <Input
                                id="demo-sex"
                                value={patient.sex || ''}
                                onChange={(e) => updateField('sex', e.target.value)}
                                placeholder="M / F"
                                className="mt-1 text-sm"
                            />
                        </div>
                    </>
                )}

                <div>
                    <Label htmlFor="demo-medicare" className="text-xs">Medicare No.</Label>
                    <Input
                        id="demo-medicare"
                        value={patient.medicare_number || patient.medicare || ''}
                        onChange={(e) => updateField('medicare', e.target.value)}
                        placeholder="Optional"
                        className="mt-1 text-sm"
                    />
                </div>
                <div>
                    <Label htmlFor="demo-medicare-ref" className="text-xs">Ref No.</Label>
                    <Input
                        id="demo-medicare-ref"
                        value={patient.medicare_ref_number || ''}
                        onChange={(e) => updateField('medicare_ref_number', e.target.value)}
                        placeholder="e.g. 1"
                        className="mt-1 text-sm"
                    />
                </div>

                {showExtraFields && (
                    <>
                        <div className="col-span-2">
                            <Label htmlFor="demo-address" className="text-xs">Address</Label>
                            <Textarea
                                id="demo-address"
                                value={patient.full_address || patient.address || ''}
                                onChange={(e) => updateField('address', e.target.value)}
                                placeholder="Street, suburb, state, postcode"
                                rows={2}
                                className="mt-1 text-sm"
                            />
                        </div>

                        <div>
                            <Label htmlFor="demo-email" className="text-xs">Email</Label>
                            <Input
                                id="demo-email"
                                type="email"
                                value={patient.email || ''}
                                onChange={(e) => updateField('email', e.target.value)}
                                placeholder="Optional"
                                className="mt-1 text-sm"
                            />
                        </div>
                        <div>
                            <Label htmlFor="demo-phi" className="text-xs">Private Health</Label>
                            <Input
                                id="demo-phi"
                                value={patient.private_health || ''}
                                onChange={(e) => updateField('private_health', e.target.value)}
                                placeholder="Fund / policy"
                                className="mt-1 text-sm"
                            />
                        </div>

                        <div className="col-span-2">
                            <Label htmlFor="demo-gp" className="text-xs">Usual GP / Referring Doctor</Label>
                            <Input
                                id="demo-gp"
                                value={patient.usual_gp || patient.referring_doctor || ''}
                                onChange={(e) => updateField('usual_gp', e.target.value)}
                                placeholder="Dr Name"
                                className="mt-1 text-sm"
                            />
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
