export type FormTabKey =
    | 'pathology'
    | 'radiology'
    | 'ius'
    | 'manometry'
    | 'public-iron'
    | 'private-iron'
    | 'endoscopy';

export const FORM_TABS: Array<{ key: FormTabKey; label: string; badge: string }> = [
    { key: 'pathology', label: 'Pathology', badge: 'Dorevitch' },
    { key: 'radiology', label: 'Radiology', badge: "St Vincent's" },
    { key: 'ius', label: 'IUS', badge: 'Intestinal US' },
    { key: 'manometry', label: 'Manometry', badge: 'DOCX' },
    { key: 'public-iron', label: 'Public Iron', badge: 'SVHM 1239' },
    { key: 'private-iron', label: 'Private Iron', badge: 'SVPHM' },
    { key: 'endoscopy', label: 'Endoscopy', badge: 'SVHM' },
];

export interface FormPatient {
    id?: string | null;
    canonical_patient_id?: string | null;
    name: string;
    firstname?: string;
    surname?: string;
    dob?: string;
    sex?: string;
    urn?: string;
    address?: string;
    full_address?: string;
    suburb?: string;
    mobile_phone?: string;
    home_phone?: string;
    phone?: string;
    email?: string;
    medicare_number?: string;
    medicare_ref_number?: string;
    medicare?: string;
    private_health?: string;
    usual_gp?: string;
    referring_doctor?: string;
    ref_clinic?: string;
    source?: string;
    sourceLabel?: string;
}

export interface PatientClinicalSummary {
    lastEncounterDate: string;
    clinicalSummary: string;
    issues: string;
    medications: string;
    plan: string;
}

export interface DoctorOption {
    id: string;
    name: string;
    email?: string | null;
    clinic?: string | null;
}

export interface PublicIronFieldSpec {
    name: string;
    label: string;
    group: string;
    rect: number[];
    kind: 'text' | 'multiline' | 'checkbox' | 'choice';
    options: string[];
    default: string | boolean;
}

export interface GeneratedFormItem {
    id: string;
    canonical_patient_id: string | null;
    directory_patient_id: string | null;
    patient_name: string;
    form_type: string;
    title: string | null;
    filename: string;
    relative_path: string;
    mime_type: string;
    created_at: string;
    downloadUrl: string;
}

export function getTodayIso(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function emptyPatient(): FormPatient {
    return {
        id: null,
        canonical_patient_id: null,
        name: '',
        firstname: '',
        surname: '',
        dob: '',
        sex: '',
        urn: '',
        address: '',
        full_address: '',
        suburb: '',
        mobile_phone: '',
        home_phone: '',
        phone: '',
        email: '',
        medicare_number: '',
        medicare_ref_number: '',
        medicare: '',
        private_health: '',
        usual_gp: '',
        referring_doctor: '',
        ref_clinic: '',
    };
}
