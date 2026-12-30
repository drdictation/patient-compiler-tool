'use client';

import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface RadiologyFormState {
    request_for: string;
    clinical_details: string;
    patient_category: string;
}

const SCAN_PRESETS = [
    'CT abdomen and pelvis with contrast',
    'MRI enterography',
    'MRCP',
    'Ultrasound abdomen',
    'MRI pelvis (perianal fistula protocol)',
];

export function RadiologyFormFields({
    state,
    onChange,
}: {
    state: RadiologyFormState;
    onChange: (next: RadiologyFormState) => void;
}) {
    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                    <div>
                        <h3 className="text-sm font-semibold text-slate-900">Request For</h3>
                        <p className="text-xs text-slate-500">Imaging or procedure requested on the St Vincent&apos;s form.</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                        {SCAN_PRESETS.map((preset) => (
                            <button
                                key={preset}
                                type="button"
                                onClick={() => onChange({ ...state, request_for: preset })}
                                className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                                + {preset}
                            </button>
                        ))}
                    </div>
                </div>
                <Textarea
                    value={state.request_for}
                    onChange={(e) => onChange({ ...state, request_for: e.target.value })}
                    rows={5}
                    placeholder={'CT abdomen and pelvis with contrast\nMRI enterography\nUltrasound abdomen'}
                    className="text-sm"
                />
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div>
                    <h3 className="text-sm font-semibold text-slate-900">Clinical Details</h3>
                    <p className="text-xs text-slate-500">Clinical indication, symptoms, and relevant history.</p>
                </div>
                <Textarea
                    value={state.clinical_details}
                    onChange={(e) => onChange({ ...state, clinical_details: e.target.value })}
                    rows={4}
                    placeholder="Reason for scan, provisional diagnosis, symptoms, and relevant history..."
                    className="text-sm"
                />

                <div className="pt-2">
                    <Label htmlFor="rad-category" className="text-xs">Patient Category</Label>
                    <select
                        id="rad-category"
                        value={state.patient_category}
                        onChange={(e) => onChange({ ...state, patient_category: e.target.value })}
                        className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                    >
                        <option value="private">Private</option>
                        <option value="wc">W/C</option>
                        <option value="pension">Pension</option>
                        <option value="vet_aff">Vet/Aff.</option>
                        <option value="tac">TAC</option>
                        <option value="">Leave Unticked</option>
                    </select>
                </div>
            </div>
        </div>
    );
}
