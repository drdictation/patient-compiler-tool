'use client';

import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface EndoscopyFormState {
    location: 'mains' | 'svop';
    procedure: 'colonoscopy' | 'gastroscopy' | 'gascolon';
    category: '' | '1' | '2' | '3';
    diabetes_plan: string;
    blood_thinners_plan: string;
}

const BLOOD_THINNER_PRESETS = [
    { label: 'Nil', value: 'Nil' },
    { label: 'Aspirin (Continue)', value: 'Continue Aspirin.' },
    { label: 'Apixaban 48h', value: 'Withhold Apixaban 48 hours prior to procedure.' },
    { label: 'Rivaroxaban 48h', value: 'Withhold Rivaroxaban 48 hours prior to procedure.' },
];

const DIABETES_PRESETS = [
    { label: 'Nil / Diet', value: 'Diet controlled / Nil' },
    { label: 'Metformin', value: 'Metformin: omit morning of procedure.' },
    { label: 'SGLT2i 3d', value: 'Withhold SGLT2i (empagliflozin/dapagliflozin) 3 days prior.' },
];

export function EndoscopyFormFields({
    state,
    onChange,
}: {
    state: EndoscopyFormState;
    onChange: (next: EndoscopyFormState) => void;
}) {
    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900">Procedure &amp; Location</h3>
                    <p className="text-xs text-slate-500">Generates the 2-page SVHM Endoscopy referral packet.</p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                        <Label htmlFor="endo-location" className="text-xs">Location</Label>
                        <select
                            id="endo-location"
                            value={state.location}
                            onChange={(e) => onChange({ ...state, location: e.target.value as 'mains' | 'svop' })}
                            className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                        >
                            <option value="mains">Mains (SVHM)</option>
                            <option value="svop">SVOP</option>
                        </select>
                    </div>
                    <div>
                        <Label htmlFor="endo-procedure" className="text-xs">Procedure</Label>
                        <select
                            id="endo-procedure"
                            value={state.procedure}
                            onChange={(e) =>
                                onChange({ ...state, procedure: e.target.value as 'colonoscopy' | 'gastroscopy' | 'gascolon' })
                            }
                            className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                        >
                            <option value="colonoscopy">Colonoscopy</option>
                            <option value="gastroscopy">Gastroscopy</option>
                            <option value="gascolon">Gastroscopy &amp; Colonoscopy</option>
                        </select>
                    </div>
                    <div className="sm:col-span-2">
                        <Label htmlFor="endo-category" className="text-xs">
                            Category <span className="text-red-600">*</span>
                        </Label>
                        <select
                            id="endo-category"
                            value={state.category}
                            onChange={(e) =>
                                onChange({ ...state, category: e.target.value as '' | '1' | '2' | '3' })
                            }
                            className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                        >
                            <option value="">Select Category...</option>
                            <option value="1">1 — Urgent (within 30 days)</option>
                            <option value="2">2 — Semi-Urgent (within 60 days)</option>
                            <option value="3">3 — Non-Urgent (within 180 days)</option>
                        </select>
                    </div>
                </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900">Medication Plans (Page 1)</h3>
                    <p className="text-xs text-slate-500">Optional custom plans printed in white boxes over standard options.</p>
                </div>

                <div>
                    <div className="flex items-center justify-between flex-wrap gap-1 mb-1">
                        <Label htmlFor="endo-diabetes" className="text-xs">Diabetes Medications (Bottom Left)</Label>
                        <div className="flex flex-wrap gap-1">
                            {DIABETES_PRESETS.map((p) => (
                                <button
                                    key={p.label}
                                    type="button"
                                    onClick={() => onChange({ ...state, diabetes_plan: p.value })}
                                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100"
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <Textarea
                        id="endo-diabetes"
                        value={state.diabetes_plan}
                        onChange={(e) => onChange({ ...state, diabetes_plan: e.target.value })}
                        rows={2}
                        placeholder="e.g. Diet controlled / Metformin 500mg bd. Withhold SGLT2i 3 days prior."
                        className="text-sm"
                    />
                </div>

                <div>
                    <div className="flex items-center justify-between flex-wrap gap-1 mb-1">
                        <Label htmlFor="endo-blood" className="text-xs">Blood Thinners / Anticoagulants (Bottom Right)</Label>
                        <div className="flex flex-wrap gap-1">
                            {BLOOD_THINNER_PRESETS.map((p) => (
                                <button
                                    key={p.label}
                                    type="button"
                                    onClick={() => onChange({ ...state, blood_thinners_plan: p.value })}
                                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-700 hover:bg-slate-100"
                                >
                                    {p.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <Textarea
                        id="endo-blood"
                        value={state.blood_thinners_plan}
                        onChange={(e) => onChange({ ...state, blood_thinners_plan: e.target.value })}
                        rows={3}
                        placeholder="e.g. Nil / Withhold Apixaban 48 hrs prior to procedure."
                        className="text-sm"
                    />
                </div>
            </div>

            <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs text-slate-600">
                Outlook draft recipient:{' '}
                <code className="rounded bg-white px-1 py-0.5 border text-[11px]">Endoscopy.Waitinglist@svhm.org.au</code>{' '}
                (CC: <code className="rounded bg-white px-1 py-0.5 border text-[11px]">office@focusgastro.com.au</code>)
            </div>
        </div>
    );
}
