'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
    ArrowLeft,
    CheckCircle2,
    Download,
    ExternalLink,
    FileText,
    Loader2,
    Mail,
    RefreshCw,
    Sparkles,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PatientDemographicsCard } from './patient-demographics-card';
import { PathologyFormFields, type PathologyFormState } from './pathology-form';
import { RadiologyFormFields, type RadiologyFormState } from './radiology-form';
import { IusFormFields, type IusFormState } from './ius-form';
import { ManometryFormFields, type ManometryFormState } from './manometry-form';
import { PublicIronFormFields, type PublicIronFormState } from './public-iron-form';
import { PrivateIronFormFields } from './private-iron-form';
import { EndoscopyFormFields, type EndoscopyFormState } from './endoscopy-form';
import {
    emptyPatient,
    FORM_TABS,
    getTodayIso,
    type FormPatient,
    type FormTabKey,
    type GeneratedFormItem,
    type PatientClinicalSummary,
    type PublicIronFieldSpec,
} from './types';

interface ReferralFormsWorkspaceProps {
    initialPatientId?: string;
    initialTab?: FormTabKey;
}

export function ReferralFormsWorkspace({
    initialPatientId,
    initialTab = 'endoscopy',
}: ReferralFormsWorkspaceProps) {
    const [activeTab, setActiveTab] = useState<FormTabKey>(initialTab);
    const [patient, setPatient] = useState<FormPatient>(emptyPatient());
    const [requestDate, setRequestDate] = useState(getTodayIso());
    const [summary, setSummary] = useState<PatientClinicalSummary | null>(null);
    const [loadingPatient, setLoadingPatient] = useState(Boolean(initialPatientId));
    const [publicIronSchema, setPublicIronSchema] = useState<PublicIronFieldSpec[]>([]);
    const [generating, setGenerating] = useState(false);
    const [lastGenerated, setLastGenerated] = useState<GeneratedFormItem | null>(null);
    const [history, setHistory] = useState<GeneratedFormItem[]>([]);
    const [refreshingGenie, setRefreshingGenie] = useState(false);
    const [showGenieModal, setShowGenieModal] = useState(false);
    const [genieDirPath, setGenieDirPath] = useState('/Volumes/Chamara Bac/FINAL 09042026');
    const [dirCounts, setDirCounts] = useState<{ patients: number; doctors: number } | null>(null);

    const [pathology, setPathology] = useState<PathologyFormState>({
        tests_required: '',
        clinical_notes: '',
        copy_reports_to: '',
        copy_doctor: null,
    });
    const [radiology, setRadiology] = useState<RadiologyFormState>({
        request_for: '',
        clinical_details: '',
        patient_category: 'private',
    });
    const [ius, setIus] = useState<IusFormState>({
        urgent_referral: '',
        reasons: [],
        medical_history: '',
        abnormal_markers: '',
        abnormal_markers_result: '',
        faecal_calprotectin: '',
        faecal_calprotectin_result: '',
        pregnant: '',
        gestation_weeks: '',
    });
    const [manometry, setManometry] = useState<ManometryFormState>({
        tests: ['oesophageal_manometry'],
        on_ppi: '',
        indications: [],
        other_indication: '',
        clinical_details: '',
        last_gastroscopy: '',
        gastroscopy_results: '',
        surgery_details: '',
        medications: '',
        referrer: {
            name: 'A/Prof Chamara Basnayake',
            address: '',
            phone: '',
            department: 'Gastroenterology',
            provider_number: '',
            fax: '',
        },
    });
    const [publicIron, setPublicIron] = useState<PublicIronFormState>({
        fields: {},
        signatureImage: null,
    });
    const [endoscopy, setEndoscopy] = useState<EndoscopyFormState>({
        location: 'mains',
        procedure: 'colonoscopy',
        category: '',
        diabetes_plan: '',
        blood_thinners_plan: '',
    });

    const loadHistory = useCallback(async (canonicalId?: string | null) => {
        try {
            const url = canonicalId
                ? `/api/local-forms/history?patientId=${encodeURIComponent(canonicalId)}&limit=15`
                : '/api/local-forms/history?limit=12';
            const res = await fetch(url);
            const data = (await res.json()) as { ok?: boolean; forms?: GeneratedFormItem[] };
            if (data.ok && Array.isArray(data.forms)) setHistory(data.forms);
        } catch {
            // ignore
        }
    }, []);

    const loadCanonicalPatient = useCallback(async (canonicalId: string) => {
        setLoadingPatient(true);
        try {
            const res = await fetch(`/api/local-forms/directory?patientId=${encodeURIComponent(canonicalId)}`);
            const data = (await res.json()) as {
                ok?: boolean;
                patient?: FormPatient;
                summary?: PatientClinicalSummary;
                error?: string;
            };
            if (!res.ok || !data.ok || !data.patient) {
                throw new Error(data.error || 'Could not load patient');
            }
            setPatient(data.patient);
            setSummary(data.summary || null);
            if (data.patient.referring_doctor && !pathology.copy_reports_to) {
                setPathology((prev) => ({
                    ...prev,
                    copy_reports_to: prev.copy_reports_to || data.patient?.referring_doctor || '',
                }));
            }
            void loadHistory(canonicalId);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to load patient');
        } finally {
            setLoadingPatient(false);
        }
    }, [loadHistory, pathology.copy_reports_to]);

    useEffect(() => {
        // Load directory counts & public iron schema
        void (async () => {
            try {
                const [dirRes, ironRes] = await Promise.all([
                    fetch('/api/local-forms/directory?limit=1'),
                    fetch('/api/local-forms/public-iron-fields'),
                ]);
                const dirData = (await dirRes.json()) as {
                    ok?: boolean;
                    totalDirectoryPatients?: number;
                    totalDirectoryDoctors?: number;
                };
                if (dirData.ok) {
                    setDirCounts({
                        patients: dirData.totalDirectoryPatients || 0,
                        doctors: dirData.totalDirectoryDoctors || 0,
                    });
                }
                const ironData = (await ironRes.json()) as { ok?: boolean; fields?: PublicIronFieldSpec[] };
                if (ironData.ok && Array.isArray(ironData.fields)) {
                    setPublicIronSchema(ironData.fields);
                    const defaults: Record<string, string | boolean> = {};
                    for (const f of ironData.fields) {
                        defaults[f.name] = f.default ?? '';
                    }
                    setPublicIron((prev) => ({ ...prev, fields: { ...defaults, ...prev.fields } }));
                }
            } catch {
                // ignore
            }
        })();

        if (initialPatientId) {
            void loadCanonicalPatient(initialPatientId);
        } else {
            void loadHistory(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialPatientId]);

    const handlePatientSelected = (selected: FormPatient) => {
        if (selected.referring_doctor || selected.usual_gp) {
            setPathology((prev) => ({
                ...prev,
                copy_reports_to: selected.referring_doctor || selected.usual_gp || prev.copy_reports_to,
                copy_doctor: {
                    name: selected.referring_doctor || selected.usual_gp || '',
                    clinic: selected.ref_clinic || undefined,
                },
            }));
        }
        if (selected.canonical_patient_id) {
            void loadCanonicalPatient(selected.canonical_patient_id);
        } else {
            setSummary(null);
        }
    };

    const handleFillFromSummary = () => {
        if (!summary || (!summary.clinicalSummary && !summary.issues && !summary.medications)) {
            toast.info('No clinical summary available for this patient.');
            return;
        }
        const compact = summary.clinicalSummary || [summary.issues, summary.medications].filter(Boolean).join('\n\n');
        switch (activeTab) {
            case 'pathology':
                setPathology((prev) => ({ ...prev, clinical_notes: compact }));
                break;
            case 'radiology':
                setRadiology((prev) => ({ ...prev, clinical_details: compact }));
                break;
            case 'ius':
                setIus((prev) => ({ ...prev, medical_history: compact }));
                break;
            case 'manometry':
                setManometry((prev) => ({
                    ...prev,
                    clinical_details: compact,
                    medications: summary.medications || prev.medications,
                }));
                break;
            case 'public-iron':
                setPublicIron((prev) => ({
                    ...prev,
                    fields: {
                        ...prev.fields,
                        indication: prev.fields.indication || 'Iron deficiency',
                        staff_notes: compact,
                    },
                }));
                break;
            case 'endoscopy':
                if (summary.medications) {
                    setEndoscopy((prev) => ({
                        ...prev,
                        blood_thinners_plan: prev.blood_thinners_plan || summary.medications.slice(0, 260),
                    }));
                }
                break;
            default:
                break;
        }
        toast.success('Filled clinical fields from Patient Summary');
    };

    const handleOcrExtras = (extras: { request_for?: string; clinical_details?: string }) => {
        if (activeTab === 'radiology') {
            setRadiology((prev) => ({
                ...prev,
                request_for: extras.request_for || prev.request_for,
                clinical_details: extras.clinical_details || prev.clinical_details,
            }));
        } else if (activeTab === 'pathology' && extras.clinical_details) {
            setPathology((prev) => ({ ...prev, clinical_notes: extras.clinical_details || prev.clinical_notes }));
        } else if (activeTab === 'ius' && extras.clinical_details) {
            setIus((prev) => ({ ...prev, medical_history: extras.clinical_details || prev.medical_history }));
        }
    };

    const handleGenerate = async (openOutlook: boolean) => {
        if (!patient.name.trim()) {
            toast.error('Please enter or select a patient name.');
            return;
        }
        if (activeTab === 'endoscopy' && !endoscopy.category) {
            toast.error('Please select a triage category (1, 2, or 3).');
            return;
        }
        if (activeTab === 'pathology' && !pathology.tests_required.trim()) {
            toast.error('Please enter the tests required.');
            return;
        }
        if (activeTab === 'radiology' && !radiology.request_for.trim()) {
            toast.error('Please enter what the scan is requested for.');
            return;
        }

        let payload: Record<string, unknown> = {
            patient,
            request_date: requestDate,
            open_outlook: openOutlook,
        };

        if (activeTab === 'pathology') payload = { ...payload, ...pathology };
        else if (activeTab === 'radiology') payload = { ...payload, ...radiology };
        else if (activeTab === 'ius') payload = { ...payload, ...ius };
        else if (activeTab === 'manometry') payload = { ...payload, ...manometry };
        else if (activeTab === 'public-iron') {
            payload = {
                ...payload,
                form: publicIron.fields,
                signature_image: publicIron.signatureImage,
            };
        } else if (activeTab === 'endoscopy') payload = { ...payload, ...endoscopy };

        setGenerating(true);
        try {
            const res = await fetch('/api/local-forms/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ formType: activeTab, payload, saveDemographics: true }),
            });
            const data = (await res.json()) as {
                ok?: boolean;
                error?: string;
                form?: GeneratedFormItem;
                downloadUrl?: string;
                filename?: string;
                outlookOpened?: boolean;
                outlookError?: string | null;
            };
            if (!res.ok || !data.ok) {
                throw new Error(data.error || 'Generation failed');
            }
            if (data.form && data.downloadUrl) {
                const item = { ...data.form, downloadUrl: data.downloadUrl };
                setLastGenerated(item);
                setHistory((prev) => [item, ...prev.filter((h) => h.id !== item.id)].slice(0, 15));
            }
            if (openOutlook) {
                if (data.outlookOpened) toast.success('Generated and opened Outlook draft');
                else toast.warning(`Generated PDF, but Outlook failed: ${data.outlookError || 'Unknown error'}`);
            } else {
                toast.success(`Generated ${data.filename}`);
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to generate form');
        } finally {
            setGenerating(false);
        }
    };

    const handleOpenOutlookHistory = async (id: string) => {
        try {
            const res = await fetch(`/api/local-forms/history/${encodeURIComponent(id)}/email`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            });
            const data = (await res.json()) as { ok?: boolean; error?: string };
            if (!res.ok || !data.ok) throw new Error(data.error || 'Failed to open Outlook');
            toast.success('Opened Outlook draft');
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Failed to open Outlook');
        }
    };

    const handleRefreshGenie = async () => {
        setRefreshingGenie(true);
        try {
            const res = await fetch('/api/local-forms/refresh-genie', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ xmlDir: genieDirPath.trim() || undefined }),
            });
            const data = (await res.json()) as {
                ok?: boolean;
                error?: string;
                patientsScanned?: number;
                patientsInserted?: number;
                patientsUpdated?: number;
                localPatientsSynced?: number;
                totalDirectoryPatients?: number;
                totalDirectoryDoctors?: number;
            };
            if (!res.ok || !data.ok) throw new Error(data.error || 'Genie XML refresh failed');
            setDirCounts({
                patients: data.totalDirectoryPatients || 0,
                doctors: data.totalDirectoryDoctors || 0,
            });
            setShowGenieModal(false);
            toast.success(
                `Refreshed ${data.patientsScanned} patients (${data.patientsInserted} new, ${data.patientsUpdated} updated, ${data.localPatientsSynced} synced)`
            );
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Genie XML refresh failed');
        } finally {
            setRefreshingGenie(false);
        }
    };

    const currentMeta = FORM_TABS.find((t) => t.key === activeTab)!;
    const isOutlookPrimary = activeTab === 'endoscopy' || activeTab === 'public-iron' || activeTab === 'private-iron';
    const isDocx = activeTab === 'manometry';

    return (
        <div className="min-h-screen bg-slate-50/80 pb-24">
            {/* Header */}
            <header className="sticky top-0 z-20 border-b bg-white/95 backdrop-blur px-4 lg:px-6 py-3 shadow-xs">
                <div className="max-w-7xl mx-auto flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                        <div className="flex items-center gap-3 min-w-0">
                            <Link href={patient.canonical_patient_id ? `/patient/${patient.canonical_patient_id}` : '/'}>
                                <Button variant="ghost" size="icon" className="h-8 w-8">
                                    <ArrowLeft className="h-4 w-4" />
                                </Button>
                            </Link>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                    <h1 className="text-lg font-bold text-slate-900 truncate">
                                        {currentMeta.label} Referral
                                    </h1>
                                    <span className="rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                                        {currentMeta.badge}
                                    </span>
                                    <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                                        Local Only
                                    </span>
                                </div>
                                {dirCounts && (
                                    <p className="text-[11px] text-slate-500">
                                        {dirCounts.patients.toLocaleString()} local patients · {dirCounts.doctors.toLocaleString()} doctors · zero PHI sent to Supabase
                                    </p>
                                )}
                            </div>
                        </div>

                        <div className="flex items-center gap-2 flex-wrap">
                            {summary && (
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={handleFillFromSummary}
                                    className="h-8 text-xs gap-1.5 border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                >
                                    <Sparkles className="h-3.5 w-3.5" />
                                    Fill from Patient Summary
                                </Button>
                            )}
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setShowGenieModal((v) => !v)}
                                className="h-8 text-xs gap-1.5"
                            >
                                <RefreshCw className="h-3.5 w-3.5" />
                                Refresh from Genie XML
                            </Button>
                        </div>
                    </div>

                    {/* Tabs */}
                    <nav className="flex items-center gap-1.5 overflow-x-auto pb-0.5" aria-label="Referral form tabs">
                        {FORM_TABS.map((tab) => {
                            const active = tab.key === activeTab;
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    onClick={() => setActiveTab(tab.key)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-medium whitespace-nowrap transition-colors ${
                                        active
                                            ? 'bg-sky-100 text-sky-800 border border-sky-200 shadow-xs'
                                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200/70 border border-transparent'
                                    }`}
                                >
                                    {tab.label}
                                </button>
                            );
                        })}
                    </nav>

                    {showGenieModal && (
                        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 flex-wrap">
                            <span className="text-xs font-medium text-slate-700">Genie XML folder:</span>
                            <Input
                                value={genieDirPath}
                                onChange={(e) => setGenieDirPath(e.target.value)}
                                className="h-8 text-xs flex-1 min-w-64 bg-white"
                            />
                            <Button
                                type="button"
                                size="sm"
                                onClick={handleRefreshGenie}
                                disabled={refreshingGenie}
                                className="h-8 text-xs gap-1.5"
                            >
                                {refreshingGenie ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                                Scan &amp; Update
                            </Button>
                            <span className="text-[11px] text-slate-500">Newer values overwrite old local addresses/phones.</span>
                        </div>
                    )}
                </div>
            </header>

            {/* Main 2-column grid */}
            <main className="max-w-7xl mx-auto px-4 lg:px-6 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left: Form fields + Result + History */}
                <div className="lg:col-span-7 space-y-4">
                    {loadingPatient && (
                        <div className="rounded-xl border bg-white p-6 flex items-center gap-2 text-sm text-slate-500">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading patient record...
                        </div>
                    )}

                    {lastGenerated && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center justify-between gap-3 flex-wrap">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                                <div className="min-w-0">
                                    <div className="text-sm font-semibold text-emerald-900 truncate">
                                        {lastGenerated.title || lastGenerated.filename}
                                    </div>
                                    <div className="text-[11px] text-emerald-700 truncate">
                                        Saved locally: {lastGenerated.filename}
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <a href={lastGenerated.downloadUrl} target="_blank" rel="noopener noreferrer">
                                    <Button type="button" size="sm" variant="outline" className="h-8 text-xs gap-1 bg-white">
                                        {isDocx ? <Download className="h-3.5 w-3.5" /> : <ExternalLink className="h-3.5 w-3.5" />}
                                        {isDocx ? 'Download DOCX' : 'Open PDF'}
                                    </Button>
                                </a>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenOutlookHistory(lastGenerated.id)}
                                    className="h-8 text-xs gap-1 bg-white"
                                >
                                    <Mail className="h-3.5 w-3.5" />
                                    Open Outlook
                                </Button>
                            </div>
                        </div>
                    )}

                    {activeTab === 'pathology' && (
                        <PathologyFormFields state={pathology} onChange={setPathology} />
                    )}
                    {activeTab === 'radiology' && (
                        <RadiologyFormFields state={radiology} onChange={setRadiology} />
                    )}
                    {activeTab === 'ius' && (
                        <IusFormFields state={ius} onChange={setIus} />
                    )}
                    {activeTab === 'manometry' && (
                        <ManometryFormFields state={manometry} onChange={setManometry} />
                    )}
                    {activeTab === 'public-iron' && (
                        <PublicIronFormFields
                            schema={publicIronSchema}
                            state={publicIron}
                            onChange={setPublicIron}
                        />
                    )}
                    {activeTab === 'private-iron' && <PrivateIronFormFields />}
                    {activeTab === 'endoscopy' && (
                        <EndoscopyFormFields state={endoscopy} onChange={setEndoscopy} />
                    )}

                    {/* Recent generated forms */}
                    {history.length > 0 && (
                        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-2">
                            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                                <FileText className="h-3.5 w-3.5" />
                                {patient.canonical_patient_id ? 'This Patient’s Generated Forms' : 'Recent Generated Forms'}
                            </h3>
                            <div className="divide-y divide-slate-100">
                                {history.map((item) => (
                                    <div key={item.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                                        <div className="min-w-0">
                                            <div className="font-medium text-slate-900 truncate">
                                                {item.title || item.filename}
                                            </div>
                                            <div className="text-[11px] text-slate-500 truncate">
                                                {item.patient_name} · {new Date(item.created_at).toLocaleString()}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-1.5 shrink-0">
                                            <a href={item.downloadUrl} target="_blank" rel="noopener noreferrer">
                                                <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]">
                                                    Open
                                                </Button>
                                            </a>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => handleOpenOutlookHistory(item.id)}
                                                className="h-7 px-2 text-[11px] gap-1"
                                            >
                                                <Mail className="h-3 w-3" />
                                                Email
                                            </Button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                {/* Right: Patient Demographics Card */}
                <div className="lg:col-span-5 lg:sticky lg:top-32">
                    <PatientDemographicsCard
                        patient={patient}
                        onChange={setPatient}
                        requestDate={requestDate}
                        onRequestDateChange={setRequestDate}
                        onPatientSelected={handlePatientSelected}
                        onOcrExtras={handleOcrExtras}
                    />
                </div>
            </main>

            {/* Bottom Action Bar */}
            <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 rounded-full border border-slate-200 bg-white/95 backdrop-blur px-3 py-2 shadow-lg">
                <Button
                    type="button"
                    variant={isOutlookPrimary ? 'outline' : 'default'}
                    onClick={() => handleGenerate(false)}
                    disabled={generating || !patient.name.trim()}
                    className="rounded-full h-9 px-4 text-xs font-semibold gap-1.5"
                >
                    {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
                    {isDocx ? 'Generate DOCX' : 'Generate PDF'}
                </Button>
                <Button
                    type="button"
                    onClick={() => handleGenerate(true)}
                    disabled={generating || !patient.name.trim()}
                    className="rounded-full h-9 px-5 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white gap-1.5"
                >
                    {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                    Generate &amp; Open Outlook
                </Button>
            </div>
        </div>
    );
}
