'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export interface ManometryFormState {
    tests: string[];
    on_ppi: string;
    indications: string[];
    other_indication: string;
    clinical_details: string;
    last_gastroscopy: string;
    gastroscopy_results: string;
    surgery_details: string;
    medications: string;
    referrer: {
        name: string;
        address: string;
        phone: string;
        department: string;
        provider_number: string;
        fax: string;
    };
}

const TESTS = [
    { key: 'oesophageal_manometry', label: 'Oesophageal Manometry' },
    { key: '24_hour_ph_study', label: '24 Hour pH Study (with manometry)' },
    { key: '24_ph_impedance', label: '24 pH Impedance' },
];

const INDICATIONS = [
    { key: 'dysphagia', label: 'Dysphagia' },
    { key: 'consideration_for_poem', label: 'Consideration for POEM' },
    { key: 'hx_of_oesophageal_spasm', label: 'Hx of Oesophageal Spasm' },
    { key: 'heart_burn', label: 'Heart burn' },
    { key: 'erosive_oesophagitis_despite_ppi', label: 'Erosive Oesophagitis despite PPI' },
    { key: 'hx_of_achalasia', label: 'Hx of Achalasia' },
    { key: 'regurgitation', label: 'Regurgitation' },
    { key: 'consideration_for_fundoplication', label: 'Consideration for fundoplication' },
    { key: 'hx_of_motility_disorder', label: 'Hx of "Motility Disorder"' },
    { key: 'atypical_chest_pain', label: 'Atypical Chest pain' },
    { key: 'consideration_for_hellers_myotomy', label: 'Consideration for Hellers Myotomy' },
    { key: 'post_fundoplication', label: 'Post fundoplication' },
];

export function ManometryFormFields({
    state,
    onChange,
}: {
    state: ManometryFormState;
    onChange: (next: ManometryFormState) => void;
}) {
    const toggleItem = (listKey: 'tests' | 'indications', value: string) => {
        const list = state[listKey];
        const next = list.includes(value) ? list.filter((i) => i !== value) : [...list, value];
        onChange({ ...state, [listKey]: next });
    };

    const updateRef = (key: keyof ManometryFormState['referrer'], value: string) => {
        onChange({ ...state, referrer: { ...state.referrer, [key]: value } });
    };

    return (
        <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Test Required</h3>
                <div className="grid sm:grid-cols-3 gap-2">
                    {TESTS.map((t) => (
                        <label
                            key={t.key}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs cursor-pointer hover:bg-slate-100"
                        >
                            <input
                                type="checkbox"
                                checked={state.tests.includes(t.key)}
                                onChange={() => toggleItem('tests', t.key)}
                            />
                            <span>{t.label}</span>
                        </label>
                    ))}
                </div>
                <div className="max-w-xs">
                    <Label htmlFor="mano-ppi" className="text-xs">If pH study selected</Label>
                    <select
                        id="mano-ppi"
                        value={state.on_ppi}
                        onChange={(e) => onChange({ ...state, on_ppi: e.target.value })}
                        className="mt-1 flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                    >
                        <option value="">Leave unticked</option>
                        <option value="on">On PPI</option>
                        <option value="off">Off PPI</option>
                    </select>
                </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Indications</h3>
                <div className="grid sm:grid-cols-3 gap-2">
                    {INDICATIONS.map((ind) => (
                        <label
                            key={ind.key}
                            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-2 text-xs cursor-pointer hover:bg-slate-100"
                        >
                            <input
                                type="checkbox"
                                checked={state.indications.includes(ind.key)}
                                onChange={() => toggleItem('indications', ind.key)}
                            />
                            <span>{ind.label}</span>
                        </label>
                    ))}
                </div>
                <div>
                    <Label htmlFor="mano-other" className="text-xs">Other</Label>
                    <Input
                        id="mano-other"
                        value={state.other_indication}
                        onChange={(e) => onChange({ ...state, other_indication: e.target.value })}
                        placeholder="Optional free-text indication"
                        className="mt-1 text-sm"
                    />
                </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Clinical Details</h3>
                <Textarea
                    value={state.clinical_details}
                    onChange={(e) => onChange({ ...state, clinical_details: e.target.value })}
                    rows={4}
                    placeholder="Symptoms, duration, working diagnosis, previous treatments..."
                    className="text-sm"
                />
                <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                        <Label htmlFor="mano-last-gastro" className="text-xs">Last Gastroscopy</Label>
                        <Input
                            id="mano-last-gastro"
                            value={state.last_gastroscopy}
                            onChange={(e) => onChange({ ...state, last_gastroscopy: e.target.value })}
                            placeholder="Date or timing"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label htmlFor="mano-meds" className="text-xs">Current Medications</Label>
                        <Input
                            id="mano-meds"
                            value={state.medications}
                            onChange={(e) => onChange({ ...state, medications: e.target.value })}
                            placeholder="Medication name, dose, frequency"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div className="sm:col-span-2">
                        <Label htmlFor="mano-gastro-res" className="text-xs">Gastroscopy Results</Label>
                        <Textarea
                            id="mano-gastro-res"
                            value={state.gastroscopy_results}
                            onChange={(e) => onChange({ ...state, gastroscopy_results: e.target.value })}
                            rows={2}
                            placeholder="Findings"
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div className="sm:col-span-2">
                        <Label htmlFor="mano-surg" className="text-xs">Prior Gastric / Oesophageal Surgery</Label>
                        <Textarea
                            id="mano-surg"
                            value={state.surgery_details}
                            onChange={(e) => onChange({ ...state, surgery_details: e.target.value })}
                            rows={2}
                            placeholder="Procedure details or nil"
                            className="mt-1 text-sm"
                        />
                    </div>
                </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">Referrer Fields</h3>
                <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                        <Label className="text-xs">Name</Label>
                        <Input
                            value={state.referrer.name}
                            onChange={(e) => updateRef('name', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label className="text-xs">Department</Label>
                        <Input
                            value={state.referrer.department}
                            onChange={(e) => updateRef('department', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div className="sm:col-span-2">
                        <Label className="text-xs">Address / Clinic</Label>
                        <Input
                            value={state.referrer.address}
                            onChange={(e) => updateRef('address', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label className="text-xs">Phone</Label>
                        <Input
                            value={state.referrer.phone}
                            onChange={(e) => updateRef('phone', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label className="text-xs">Provider Number</Label>
                        <Input
                            value={state.referrer.provider_number}
                            onChange={(e) => updateRef('provider_number', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                    <div>
                        <Label className="text-xs">Fax</Label>
                        <Input
                            value={state.referrer.fax}
                            onChange={(e) => updateRef('fax', e.target.value)}
                            className="mt-1 text-sm"
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}
