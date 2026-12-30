'use client';

import { useEffect, useState } from 'react';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { DoctorOption } from './types';

export interface PathologyFormState {
    tests_required: string;
    clinical_notes: string;
    copy_reports_to: string;
    copy_doctor: { name: string; clinic?: string } | null;
}

const TEST_PRESETS = [
    { label: 'IBD Panel', value: 'FBC\nUEC\nLFT\nCRP\nIron studies\nB12/Folate\nVitamin D\nFaecal calprotectin' },
    { label: 'Coeliac Screen', value: 'FBC\nIron studies\nCoeliac serology (tTG-IgA, total IgA, DGP-IgG)\nB12/Folate' },
    { label: 'Iron/Anaemia', value: 'FBC\nIron studies\nB12/Folate\nReticulocytes\nCRP\nCoeliac serology' },
    { label: 'Biologics Workup', value: 'FBC\nUEC\nLFT\nCRP\nQuantiferon Gold\nHep B surface Ag/Ab, core Ab\nHep C Ab\nHIV\nVZV IgG' },
    { label: 'Diarrhoea Stool', value: 'Faecal MCS + PCR\nC. difficile toxin\nFaecal calprotectin\nFaecal elastase' },
];

export function PathologyFormFields({
    state,
    onChange,
}: {
    state: PathologyFormState;
    onChange: (next: PathologyFormState) => void;
}) {
    const [docQuery, setDocQuery] = useState(state.copy_reports_to);
    const [docs, setDocs] = useState<DoctorOption[]>([]);
    const [showDocs, setShowDocs] = useState(false);

    useEffect(() => {
        setDocQuery(state.copy_reports_to);
    }, [state.copy_reports_to]);

    useEffect(() => {
        if (!showDocs) return;
        const timer = setTimeout(async () => {
            try {
                const res = await fetch(`/api/local-forms/directory?doctors=1&q=${encodeURIComponent(docQuery)}&limit=15`);
                const data = (await res.json()) as { ok?: boolean; doctors?: DoctorOption[] };
                if (data.ok && Array.isArray(data.doctors)) setDocs(data.doctors);
            } catch {
                // ignore
            }
        }, 180);
        return () => clearTimeout(timer);
    }, [docQuery, showDocs]);

    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900">Tests Required</h3>
                        <p className="text-xs text-slate-500">Printed on both top and laboratory copy of the Dorevitch form.</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {TEST_PRESETS.map((preset) => (
                            <button
                                key={preset.label}
                                type="button"
                                onClick={() => onChange({ ...state, tests_required: preset.value })}
                                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                                + {preset.label}
                            </button>
                        ))}
                    </div>
                </div>
                <Textarea
                    value={state.tests_required}
                    onChange={(e) => onChange({ ...state, tests_required: e.target.value })}
                    rows={6}
                    placeholder={'FBC\nCRP\nCoeliac serology\nIron studies'}
                    className="text-sm"
                />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900">Clinical Notes</h3>
                    <p className="text-xs text-slate-500">Indication, symptoms, working diagnosis, or notes for the lab.</p>
                </div>
                <Textarea
                    value={state.clinical_notes}
                    onChange={(e) => onChange({ ...state, clinical_notes: e.target.value })}
                    rows={4}
                    placeholder="Indication, symptoms, working diagnosis..."
                    className="text-sm"
                />

                <div className="relative pt-2">
                    <Label htmlFor="path-copy-doc" className="text-xs">Copy Reports To</Label>
                    <Input
                        id="path-copy-doc"
                        value={docQuery}
                        onFocus={() => setShowDocs(true)}
                        onBlur={() => setTimeout(() => setShowDocs(false), 180)}
                        onChange={(e) => {
                            setDocQuery(e.target.value);
                            setShowDocs(true);
                            onChange({ ...state, copy_reports_to: e.target.value, copy_doctor: null });
                        }}
                        placeholder="Search referring doctor or type name..."
                        className="mt-1 text-sm"
                    />
                    {showDocs && docs.length > 0 && (
                        <div className="absolute z-30 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                            {docs.map((d) => (
                                <button
                                    key={d.id}
                                    type="button"
                                    onMouseDown={() => {
                                        onChange({
                                            ...state,
                                            copy_reports_to: d.name,
                                            copy_doctor: { name: d.name, clinic: d.clinic || undefined },
                                        });
                                        setDocQuery(d.name);
                                        setShowDocs(false);
                                    }}
                                    className="w-full px-3 py-1.5 text-left hover:bg-slate-50 border-b border-slate-100 last:border-b-0"
                                >
                                    <div className="text-xs font-medium text-slate-900">{d.name}</div>
                                    {d.clinic && <div className="text-[11px] text-slate-500">{d.clinic}</div>}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
