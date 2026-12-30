'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface IusFormState {
    urgent_referral: string;
    reasons: string[];
    medical_history: string;
    abnormal_markers: string;
    abnormal_markers_result: string;
    faecal_calprotectin: string;
    faecal_calprotectin_result: string;
    pregnant: string;
    gestation_weeks: string;
}

const REASONS = [
    { key: 'symptoms', label: 'Investigation of GI Symptoms' },
    { key: 'ibd', label: 'Assessment of known IBD (UC/CD)' },
    { key: 'incomplete_colonoscopy', label: 'Incomplete colonoscopy' },
];

export function IusFormFields({
    state,
    onChange,
}: {
    state: IusFormState;
    onChange: (next: IusFormState) => void;
}) {
    const toggleReason = (key: string) => {
        const next = state.reasons.includes(key)
            ? state.reasons.filter((r) => r !== key)
            : [...state.reasons, key];
        onChange({ ...state, reasons: next });
    };

    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-900">Referral Details</h3>
                    <div className="flex items-center gap-2">
                        <Label htmlFor="ius-urgent" className="text-xs text-slate-600">Urgent?</Label>
                        <select
                            id="ius-urgent"
                            value={state.urgent_referral}
                            onChange={(e) => onChange({ ...state, urgent_referral: e.target.value })}
                            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                        >
                            <option value="">Leave Unticked</option>
                            <option value="yes">Yes</option>
                            <option value="no">No</option>
                        </select>
                    </div>
                </div>

                <div className="grid sm:grid-cols-3 gap-2">
                    {REASONS.map((r) => (
                        <label
                            key={r.key}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs cursor-pointer hover:bg-slate-100"
                        >
                            <input
                                type="checkbox"
                                checked={state.reasons.includes(r.key)}
                                onChange={() => toggleReason(r.key)}
                                className="rounded border-slate-300"
                            />
                            <span>{r.label}</span>
                        </label>
                    ))}
                </div>

                <div>
                    <Label htmlFor="ius-hx" className="text-xs">Medical History</Label>
                    <Textarea
                        id="ius-hx"
                        value={state.medical_history}
                        onChange={(e) => onChange({ ...state, medical_history: e.target.value })}
                        rows={5}
                        placeholder="Relevant symptoms, duration, prior imaging, colonoscopy history, medications..."
                        className="mt-1 text-sm"
                    />
                </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Additional Information</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                        <Label htmlFor="ius-markers" className="text-xs">Inflammatory Markers</Label>
                        <Input
                            id="ius-markers"
                            value={state.abnormal_markers}
                            onChange={(e) => onChange({ ...state, abnormal_markers: e.target.value })}
                            placeholder="e.g. CRP 28, ESR 42"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label htmlFor="ius-markers-date" className="text-xs">Date / Result</Label>
                        <Input
                            id="ius-markers-date"
                            value={state.abnormal_markers_result}
                            onChange={(e) => onChange({ ...state, abnormal_markers_result: e.target.value })}
                            placeholder="e.g. 17/04/2026"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label htmlFor="ius-calp" className="text-xs">Faecal Calprotectin</Label>
                        <Input
                            id="ius-calp"
                            value={state.faecal_calprotectin}
                            onChange={(e) => onChange({ ...state, faecal_calprotectin: e.target.value })}
                            placeholder="e.g. 320 ug/g"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label htmlFor="ius-calp-date" className="text-xs">Date / Result</Label>
                        <Input
                            id="ius-calp-date"
                            value={state.faecal_calprotectin_result}
                            onChange={(e) => onChange({ ...state, faecal_calprotectin_result: e.target.value })}
                            placeholder="e.g. 12/04/2026"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label htmlFor="ius-pregnant" className="text-xs">Pregnant?</Label>
                        <select
                            id="ius-pregnant"
                            value={state.pregnant}
                            onChange={(e) => onChange({ ...state, pregnant: e.target.value })}
                            className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                        >
                            <option value="">Leave Unticked</option>
                            <option value="yes">Yes</option>
                            <option value="no">No</option>
                        </select>
                    </div>
                    <div>
                        <Label htmlFor="ius-weeks" className="text-xs">Weeks Gestation</Label>
                        <Input
                            id="ius-weeks"
                            value={state.gestation_weeks}
                            onChange={(e) => onChange({ ...state, gestation_weeks: e.target.value })}
                            placeholder="If pregnant"
                            className="mt-1 text-sm"
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}
