import fs from 'node:fs';
import path from 'node:path';

export interface LocalPatientDemographics {
    canonical_patient_id: string;
    date_of_birth: string | null;
    medicare_number: string | null;
    medicare_ref_number: string | null;
    address: string | null;
    ihi_number: string | null;
    private_health_number: string | null;
    mobile: string | null;
    home_phone: string | null;
    email: string | null;
    dva_number: string | null;
    sex: string | null;
    usual_gp: string | null;
    urn: string | null;
    source: string | null;
    updated_at: string;
}

export interface DirectoryPatient {
    id: string;
    canonical_patient_id: string | null;
    name: string;
    firstname: string | null;
    surname: string | null;
    dob: string | null;
    sex: string | null;
    urn: string | null;
    address: string | null;
    full_address: string | null;
    suburb: string | null;
    mobile_phone: string | null;
    home_phone: string | null;
    phone: string | null;
    email: string | null;
    medicare_number: string | null;
    medicare_ref_number: string | null;
    medicare: string | null;
    private_health: string | null;
    usual_gp: string | null;
    referring_doctor: string | null;
    ref_clinic: string | null;
    ref_address: string | null;
    ref_phone: string | null;
    ref_email: string | null;
    source: string;
    updated_at: string;
}

export type DirectoryPatientInput = Partial<Omit<DirectoryPatient, 'id' | 'updated_at'>> & {
    id?: string;
    name: string;
};

export interface DirectoryDoctor {
    id: string;
    name: string;
    email: string | null;
    clinic: string | null;
    updated_at: string;
}

export interface GeneratedFormRecord {
    id: string;
    canonical_patient_id: string | null;
    directory_patient_id: string | null;
    patient_name: string;
    form_type: string;
    title: string | null;
    filename: string;
    relative_path: string;
    mime_type: string;
    payload_json: string | null;
    created_at: string;
}

export interface LocalAppointmentDemographics {
    dedupe_key: string;
    canonical_patient_id: string | null;
    appointment_date: string | null;
    raw_name: string | null;
    first_name: string | null;
    surname: string | null;
    dob: string | null;
    sex: string | null;
    medicare_number: string | null;
    mobile: string | null;
    email: string | null;
    usual_gp: string | null;
    updated_at: string;
}

export type LocalPatientDemographicPatch = Partial<
    Omit<LocalPatientDemographics, 'canonical_patient_id' | 'updated_at'>
>;

export const LOCAL_PATIENT_DEMOGRAPHIC_KEYS = [
    'date_of_birth',
    'medicare_number',
    'medicare_ref_number',
    'address',
    'ihi_number',
    'private_health_number',
    'mobile',
    'home_phone',
    'email',
    'dva_number',
    'sex',
    'usual_gp',
    'urn',
    'source',
] as const;

type SqliteStatement = {
    run: (...params: unknown[]) => unknown;
    get: (...params: unknown[]) => unknown;
    all: (...params: unknown[]) => unknown[];
};

type SqliteDatabase = {
    exec: (sql: string) => void;
    prepare: (sql: string) => SqliteStatement;
    close: () => void;
};

type SqliteModule = {
    DatabaseSync: new (filename: string) => SqliteDatabase;
};

let dbInstance: SqliteDatabase | null = null;
let dbInstancePath: string | null = null;
let sqliteUnavailable = false;

export function getLocalDemographicsDbPath(): string {
    return (
        process.env.LOCAL_DEMOGRAPHICS_DB_PATH ||
        path.join(process.cwd(), 'data', 'local-demographics.sqlite')
    );
}

function loadSqliteModule(): SqliteModule | null {
    if (process.env.VERCEL || sqliteUnavailable) return null;
    try {
        // Use Node's built-in module loader so it works in both ESM/CJS and Turbopack never bundles node:sqlite
        const proc = process as unknown as { getBuiltinModule?: (id: string) => unknown };
        const mod = (typeof proc.getBuiltinModule === 'function'
            ? proc.getBuiltinModule('node:sqlite')
            : null) as SqliteModule | null;
        if (!mod || typeof mod.DatabaseSync !== 'function') {
            // Fallback for CommonJS environments where getBuiltinModule is unavailable
            const runtimeRequire = Function('return typeof require === "function" ? require : null')() as ((id: string) => unknown) | null;
            const cjsMod = runtimeRequire ? (runtimeRequire('node:sqlite') as SqliteModule | undefined) : undefined;
            if (!cjsMod || typeof cjsMod.DatabaseSync !== 'function') {
                sqliteUnavailable = true;
                return null;
            }
            return cjsMod;
        }
        return mod;
    } catch {
        sqliteUnavailable = true;
        return null;
    }
}

function ensureColumn(db: SqliteDatabase, table: string, column: string, definition: string): void {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
}

function ensureSchema(db: SqliteDatabase): void {
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS local_patient_demographics (
            canonical_patient_id TEXT PRIMARY KEY,
            date_of_birth TEXT,
            medicare_number TEXT,
            medicare_ref_number TEXT,
            address TEXT,
            ihi_number TEXT,
            private_health_number TEXT,
            mobile TEXT,
            home_phone TEXT,
            email TEXT,
            dva_number TEXT,
            sex TEXT,
            usual_gp TEXT,
            urn TEXT,
            source TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS local_appointment_demographics (
            dedupe_key TEXT PRIMARY KEY,
            canonical_patient_id TEXT,
            appointment_date TEXT,
            raw_name TEXT,
            first_name TEXT,
            surname TEXT,
            dob TEXT,
            sex TEXT,
            medicare_number TEXT,
            mobile TEXT,
            email TEXT,
            usual_gp TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_local_appt_demo_patient_id
            ON local_appointment_demographics (canonical_patient_id);

        CREATE TABLE IF NOT EXISTS directory_patients (
            id TEXT PRIMARY KEY,
            canonical_patient_id TEXT,
            name TEXT NOT NULL,
            firstname TEXT,
            surname TEXT,
            dob TEXT,
            sex TEXT,
            urn TEXT,
            address TEXT,
            full_address TEXT,
            suburb TEXT,
            mobile_phone TEXT,
            home_phone TEXT,
            phone TEXT,
            email TEXT,
            medicare_number TEXT,
            medicare_ref_number TEXT,
            medicare TEXT,
            private_health TEXT,
            usual_gp TEXT,
            referring_doctor TEXT,
            ref_clinic TEXT,
            ref_address TEXT,
            ref_phone TEXT,
            ref_email TEXT,
            source TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_directory_patients_name
            ON directory_patients (name COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_directory_patients_surname
            ON directory_patients (surname COLLATE NOCASE);
        CREATE INDEX IF NOT EXISTS idx_directory_patients_canonical_id
            ON directory_patients (canonical_patient_id);
        CREATE INDEX IF NOT EXISTS idx_directory_patients_urn
            ON directory_patients (urn);

        CREATE TABLE IF NOT EXISTS directory_doctors (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT,
            clinic TEXT,
            updated_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_directory_doctors_name
            ON directory_doctors (name COLLATE NOCASE);

        CREATE TABLE IF NOT EXISTS generated_forms (
            id TEXT PRIMARY KEY,
            canonical_patient_id TEXT,
            directory_patient_id TEXT,
            patient_name TEXT NOT NULL,
            form_type TEXT NOT NULL,
            title TEXT,
            filename TEXT NOT NULL,
            relative_path TEXT NOT NULL,
            mime_type TEXT NOT NULL,
            payload_json TEXT,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_generated_forms_canonical_id
            ON generated_forms (canonical_patient_id);
        CREATE INDEX IF NOT EXISTS idx_generated_forms_created_at
            ON generated_forms (created_at DESC);
    `);

    ensureColumn(db, 'local_patient_demographics', 'medicare_ref_number', 'TEXT');
    ensureColumn(db, 'local_patient_demographics', 'home_phone', 'TEXT');
    ensureColumn(db, 'local_patient_demographics', 'urn', 'TEXT');
    ensureColumn(db, 'local_patient_demographics', 'source', 'TEXT');
}

function getDb(): SqliteDatabase | null {
    if (process.env.VERCEL) return null;
    const targetPath = getLocalDemographicsDbPath();
    if (dbInstance && dbInstancePath === targetPath) {
        return dbInstance;
    }

    if (dbInstance) {
        try {
            dbInstance.close();
        } catch {
            // ignore
        }
        dbInstance = null;
        dbInstancePath = null;
    }

    const sqlite = loadSqliteModule();
    if (!sqlite) return null;

    try {
        fs.mkdirSync(path.dirname(targetPath), { recursive: true });
        const db = new sqlite.DatabaseSync(targetPath);
        ensureSchema(db);
        dbInstance = db;
        dbInstancePath = targetPath;
        return db;
    } catch (err) {
        console.warn('[local-demographics] Failed to open local SQLite DB:', err);
        return null;
    }
}

export function isLocalDemographicsAvailable(): boolean {
    return getDb() !== null;
}

export function closeLocalDemographicsDb(): void {
    if (dbInstance) {
        try {
            dbInstance.close();
        } catch {
            // ignore
        }
        dbInstance = null;
        dbInstancePath = null;
    }
}

function normalizeText(value: string | null | undefined): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = String(value).trim();
    return trimmed.length > 0 ? trimmed : null;
}

export function getLocalPatientDemographics(patientId: string): LocalPatientDemographics | null {
    const db = getDb();
    if (!db || !patientId) return null;
    try {
        const row = db
            .prepare('SELECT * FROM local_patient_demographics WHERE canonical_patient_id = ?')
            .get(patientId) as LocalPatientDemographics | undefined;
        return row ?? null;
    } catch (err) {
        console.warn('[local-demographics] Read failed:', err);
        return null;
    }
}

export function getAllLocalPatientDemographics(): Map<string, LocalPatientDemographics> {
    const map = new Map<string, LocalPatientDemographics>();
    const db = getDb();
    if (!db) return map;
    try {
        const rows = db
            .prepare('SELECT * FROM local_patient_demographics')
            .all() as LocalPatientDemographics[];
        for (const row of rows) {
            map.set(row.canonical_patient_id, row);
        }
    } catch (err) {
        console.warn('[local-demographics] Bulk read failed:', err);
    }
    return map;
}

export function upsertLocalPatientDemographics(
    patientId: string,
    patch: LocalPatientDemographicPatch,
    options?: { overwrite?: boolean; overwriteNonEmpty?: boolean }
): boolean {
    const db = getDb();
    if (!db || !patientId) return false;
    const overwrite = Boolean(options?.overwrite);
    const overwriteNonEmpty = Boolean(options?.overwriteNonEmpty);
    const nowIso = new Date().toISOString();

    const existing = getLocalPatientDemographics(patientId);
    const next: LocalPatientDemographics = existing
        ? {
            ...existing,
            medicare_ref_number: existing.medicare_ref_number ?? null,
            home_phone: existing.home_phone ?? null,
            urn: existing.urn ?? null,
            source: existing.source ?? null,
            updated_at: nowIso,
        }
        : {
            canonical_patient_id: patientId,
            date_of_birth: null,
            medicare_number: null,
            medicare_ref_number: null,
            address: null,
            ihi_number: null,
            private_health_number: null,
            mobile: null,
            home_phone: null,
            email: null,
            dva_number: null,
            sex: null,
            usual_gp: null,
            urn: null,
            source: null,
            updated_at: nowIso,
        };

    let changed = false;
    for (const key of LOCAL_PATIENT_DEMOGRAPHIC_KEYS) {
        if (!(key in patch)) continue;
        const incoming = normalizeText(patch[key]);
        if (overwrite) {
            if (next[key] !== incoming) {
                next[key] = incoming;
                changed = true;
            }
        } else if (overwriteNonEmpty) {
            if (incoming && next[key] !== incoming) {
                next[key] = incoming;
                changed = true;
            }
        } else {
            if (!normalizeText(next[key]) && incoming) {
                next[key] = incoming;
                changed = true;
            }
        }
    }

    if (!existing && !changed) {
        // Nothing non-empty to store
        return false;
    }
    if (existing && !changed) {
        return false;
    }

    try {
        db.prepare(`
            INSERT INTO local_patient_demographics (
                canonical_patient_id,
                date_of_birth,
                medicare_number,
                medicare_ref_number,
                address,
                ihi_number,
                private_health_number,
                mobile,
                home_phone,
                email,
                dva_number,
                sex,
                usual_gp,
                urn,
                source,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(canonical_patient_id) DO UPDATE SET
                date_of_birth = excluded.date_of_birth,
                medicare_number = excluded.medicare_number,
                medicare_ref_number = excluded.medicare_ref_number,
                address = excluded.address,
                ihi_number = excluded.ihi_number,
                private_health_number = excluded.private_health_number,
                mobile = excluded.mobile,
                home_phone = excluded.home_phone,
                email = excluded.email,
                dva_number = excluded.dva_number,
                sex = excluded.sex,
                usual_gp = excluded.usual_gp,
                urn = excluded.urn,
                source = excluded.source,
                updated_at = excluded.updated_at
        `).run(
            next.canonical_patient_id,
            next.date_of_birth,
            next.medicare_number,
            next.medicare_ref_number,
            next.address,
            next.ihi_number,
            next.private_health_number,
            next.mobile,
            next.home_phone,
            next.email,
            next.dva_number,
            next.sex,
            next.usual_gp,
            next.urn,
            next.source,
            next.updated_at
        );
        return true;
    } catch (err) {
        console.warn('[local-demographics] Upsert patient demographics failed:', err);
        return false;
    }
}

export function getLocalAppointmentDemographicsMap(
    dedupeKeys?: string[]
): Map<string, LocalAppointmentDemographics> {
    const map = new Map<string, LocalAppointmentDemographics>();
    const db = getDb();
    if (!db) return map;

    try {
        if (!dedupeKeys) {
            const rows = db
                .prepare('SELECT * FROM local_appointment_demographics')
                .all() as LocalAppointmentDemographics[];
            for (const row of rows) map.set(row.dedupe_key, row);
            return map;
        }

        if (dedupeKeys.length === 0) return map;
        const CHUNK_SIZE = 400;
        for (let i = 0; i < dedupeKeys.length; i += CHUNK_SIZE) {
            const chunk = dedupeKeys.slice(i, i + CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(',');
            const rows = db
                .prepare(`SELECT * FROM local_appointment_demographics WHERE dedupe_key IN (${placeholders})`)
                .all(...chunk) as LocalAppointmentDemographics[];
            for (const row of rows) map.set(row.dedupe_key, row);
        }
    } catch (err) {
        console.warn('[local-demographics] Read appointment demographics failed:', err);
    }

    return map;
}

export function upsertLocalAppointmentDemographics(
    rows: Array<Omit<LocalAppointmentDemographics, 'updated_at'> & { updated_at?: string }>
): number {
    const db = getDb();
    if (!db || rows.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const stmt = db.prepare(`
        INSERT INTO local_appointment_demographics (
            dedupe_key,
            canonical_patient_id,
            appointment_date,
            raw_name,
            first_name,
            surname,
            dob,
            sex,
            medicare_number,
            mobile,
            email,
            usual_gp,
            updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(dedupe_key) DO UPDATE SET
            canonical_patient_id = COALESCE(excluded.canonical_patient_id, local_appointment_demographics.canonical_patient_id),
            appointment_date = COALESCE(excluded.appointment_date, local_appointment_demographics.appointment_date),
            raw_name = COALESCE(excluded.raw_name, local_appointment_demographics.raw_name),
            first_name = COALESCE(excluded.first_name, local_appointment_demographics.first_name),
            surname = COALESCE(excluded.surname, local_appointment_demographics.surname),
            dob = COALESCE(excluded.dob, local_appointment_demographics.dob),
            sex = COALESCE(excluded.sex, local_appointment_demographics.sex),
            medicare_number = COALESCE(excluded.medicare_number, local_appointment_demographics.medicare_number),
            mobile = COALESCE(excluded.mobile, local_appointment_demographics.mobile),
            email = COALESCE(excluded.email, local_appointment_demographics.email),
            usual_gp = COALESCE(excluded.usual_gp, local_appointment_demographics.usual_gp),
            updated_at = excluded.updated_at
    `);

    let count = 0;
    try {
        db.exec('BEGIN');
        for (const r of rows) {
            stmt.run(
                r.dedupe_key,
                normalizeText(r.canonical_patient_id),
                normalizeText(r.appointment_date),
                normalizeText(r.raw_name),
                normalizeText(r.first_name),
                normalizeText(r.surname),
                normalizeText(r.dob),
                normalizeText(r.sex),
                normalizeText(r.medicare_number),
                normalizeText(r.mobile),
                normalizeText(r.email),
                normalizeText(r.usual_gp),
                r.updated_at || nowIso
            );
            count++;
        }
        db.exec('COMMIT');
    } catch (err) {
        try {
            db.exec('ROLLBACK');
        } catch {
            // ignore
        }
        console.warn('[local-demographics] Bulk upsert appointment demographics failed:', err);
    }

    return count;
}

export function linkLocalAppointmentDemographics(
    dedupeKey: string,
    canonicalPatientId: string
): void {
    const db = getDb();
    if (!db || !dedupeKey || !canonicalPatientId) return;
    try {
        db.prepare(
            'UPDATE local_appointment_demographics SET canonical_patient_id = ?, updated_at = ? WHERE dedupe_key = ?'
        ).run(canonicalPatientId, new Date().toISOString(), dedupeKey);
    } catch (err) {
        console.warn('[local-demographics] Link appointment failed:', err);
    }
}

function normalizeNameKey(value: string | null | undefined): string {
    return (value || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function makeDirectoryPatientId(name: string, dob: string | null): string {
    const base = normalizeNameKey(name).replace(/\s+/g, '-') || 'unknown';
    return dob ? `${base}__${dob}` : base;
}

function makeDoctorId(name: string): string {
    return normalizeNameKey(name).replace(/\s+/g, '-') || 'unknown-doctor';
}

const DIRECTORY_MERGE_KEYS = [
    'canonical_patient_id',
    'firstname',
    'surname',
    'dob',
    'sex',
    'urn',
    'address',
    'full_address',
    'suburb',
    'mobile_phone',
    'home_phone',
    'phone',
    'email',
    'medicare_number',
    'medicare_ref_number',
    'medicare',
    'private_health',
    'usual_gp',
    'referring_doctor',
    'ref_clinic',
    'ref_address',
    'ref_phone',
    'ref_email',
] as const;

export function getDirectoryPatientById(id: string): DirectoryPatient | null {
    const db = getDb();
    if (!db || !id) return null;
    try {
        const row = db
            .prepare('SELECT * FROM directory_patients WHERE id = ?')
            .get(id) as DirectoryPatient | undefined;
        return row ?? null;
    } catch (err) {
        console.warn('[local-demographics] getDirectoryPatientById failed:', err);
        return null;
    }
}

export function getDirectoryPatientByCanonicalId(canonicalPatientId: string): DirectoryPatient | null {
    const db = getDb();
    if (!db || !canonicalPatientId) return null;
    try {
        const row = db
            .prepare('SELECT * FROM directory_patients WHERE canonical_patient_id = ? ORDER BY updated_at DESC LIMIT 1')
            .get(canonicalPatientId) as DirectoryPatient | undefined;
        return row ?? null;
    } catch (err) {
        console.warn('[local-demographics] getDirectoryPatientByCanonicalId failed:', err);
        return null;
    }
}

export function searchDirectoryPatients(query: string, limit = 50): DirectoryPatient[] {
    const db = getDb();
    if (!db) return [];
    const safeLimit = Math.max(1, Math.min(200, limit));
    const trimmed = (query || '').trim();
    try {
        if (!trimmed) {
            return db
                .prepare('SELECT * FROM directory_patients ORDER BY name COLLATE NOCASE ASC LIMIT ?')
                .all(safeLimit) as DirectoryPatient[];
        }
        const pattern = `%${trimmed}%`;
        return db
            .prepare(`
                SELECT * FROM directory_patients
                WHERE name LIKE ?
                   OR surname LIKE ?
                   OR firstname LIKE ?
                   OR urn LIKE ?
                   OR dob LIKE ?
                   OR suburb LIKE ?
                   OR mobile_phone LIKE ?
                   OR medicare_number LIKE ?
                ORDER BY
                    CASE WHEN name LIKE ? THEN 0 ELSE 1 END,
                    name COLLATE NOCASE ASC
                LIMIT ?
            `)
            .all(
                pattern,
                pattern,
                pattern,
                pattern,
                pattern,
                pattern,
                pattern,
                pattern,
                `${trimmed}%`,
                safeLimit
            ) as DirectoryPatient[];
    } catch (err) {
        console.warn('[local-demographics] searchDirectoryPatients failed:', err);
        return [];
    }
}

export function countDirectoryPatients(): number {
    const db = getDb();
    if (!db) return 0;
    try {
        const row = db.prepare('SELECT COUNT(*) as cnt FROM directory_patients').get() as { cnt: number } | undefined;
        return row?.cnt ?? 0;
    } catch {
        return 0;
    }
}

export function countDirectoryDoctors(): number {
    const db = getDb();
    if (!db) return 0;
    try {
        const row = db.prepare('SELECT COUNT(*) as cnt FROM directory_doctors').get() as { cnt: number } | undefined;
        return row?.cnt ?? 0;
    } catch {
        return 0;
    }
}

export function upsertDirectoryPatients(
    patients: DirectoryPatientInput[],
    options?: { overwriteNonEmpty?: boolean; source?: string }
): { inserted: number; updated: number; syncedLocal: number } {
    const db = getDb();
    if (!db || patients.length === 0) return { inserted: 0, updated: 0, syncedLocal: 0 };

    const overwriteNonEmpty = options?.overwriteNonEmpty ?? true;
    const defaultSource = options?.source || 'manual';
    const nowIso = new Date().toISOString();

    const findById = db.prepare('SELECT * FROM directory_patients WHERE id = ?');
    const findByCanonical = db.prepare('SELECT * FROM directory_patients WHERE canonical_patient_id = ? LIMIT 1');
    const findByUrn = db.prepare("SELECT * FROM directory_patients WHERE urn = ? AND urn != '' LIMIT 1");
    const findByNameDob = db.prepare('SELECT * FROM directory_patients WHERE lower(trim(name)) = lower(trim(?)) AND dob = ? LIMIT 1');
    const findByNameNoDob = db.prepare('SELECT * FROM directory_patients WHERE lower(trim(name)) = lower(trim(?)) LIMIT 1');

    const upsertStmt = db.prepare(`
        INSERT INTO directory_patients (
            id, canonical_patient_id, name, firstname, surname, dob, sex, urn,
            address, full_address, suburb, mobile_phone, home_phone, phone, email,
            medicare_number, medicare_ref_number, medicare, private_health,
            usual_gp, referring_doctor, ref_clinic, ref_address, ref_phone, ref_email,
            source, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            canonical_patient_id = excluded.canonical_patient_id,
            name = excluded.name,
            firstname = excluded.firstname,
            surname = excluded.surname,
            dob = excluded.dob,
            sex = excluded.sex,
            urn = excluded.urn,
            address = excluded.address,
            full_address = excluded.full_address,
            suburb = excluded.suburb,
            mobile_phone = excluded.mobile_phone,
            home_phone = excluded.home_phone,
            phone = excluded.phone,
            email = excluded.email,
            medicare_number = excluded.medicare_number,
            medicare_ref_number = excluded.medicare_ref_number,
            medicare = excluded.medicare,
            private_health = excluded.private_health,
            usual_gp = excluded.usual_gp,
            referring_doctor = excluded.referring_doctor,
            ref_clinic = excluded.ref_clinic,
            ref_address = excluded.ref_address,
            ref_phone = excluded.ref_phone,
            ref_email = excluded.ref_email,
            source = excluded.source,
            updated_at = excluded.updated_at
    `);

    let inserted = 0;
    let updated = 0;
    const localSyncQueue: Array<{ canonicalId: string; patch: LocalPatientDemographicPatch }> = [];

    try {
        db.exec('BEGIN');
        for (const raw of patients) {
            const name = normalizeText(raw.name);
            if (!name) continue;
            const dob = normalizeText(raw.dob);
            const urn = normalizeText(raw.urn);
            const canonicalId = normalizeText(raw.canonical_patient_id);

            let existing: DirectoryPatient | undefined;
            if (raw.id) existing = findById.get(raw.id) as DirectoryPatient | undefined;
            if (!existing && canonicalId) existing = findByCanonical.get(canonicalId) as DirectoryPatient | undefined;
            if (!existing && dob) existing = findByNameDob.get(name, dob) as DirectoryPatient | undefined;
            if (!existing && urn) existing = findByUrn.get(urn) as DirectoryPatient | undefined;
            if (!existing && !dob) existing = findByNameNoDob.get(name) as DirectoryPatient | undefined;

            const id = existing?.id || normalizeText(raw.id) || makeDirectoryPatientId(name, dob);
            const src = normalizeText(raw.source) || defaultSource;
            const fullAddr = normalizeText(raw.full_address) || normalizeText(raw.address);

            const next: DirectoryPatient = existing
                ? { ...existing, name: overwriteNonEmpty ? name : existing.name || name }
                : {
                    id,
                    canonical_patient_id: canonicalId,
                    name,
                    firstname: null,
                    surname: null,
                    dob: null,
                    sex: null,
                    urn: null,
                    address: null,
                    full_address: null,
                    suburb: null,
                    mobile_phone: null,
                    home_phone: null,
                    phone: null,
                    email: null,
                    medicare_number: null,
                    medicare_ref_number: null,
                    medicare: null,
                    private_health: null,
                    usual_gp: null,
                    referring_doctor: null,
                    ref_clinic: null,
                    ref_address: null,
                    ref_phone: null,
                    ref_email: null,
                    source: src,
                    updated_at: nowIso,
                };

            let changed = !existing;
            for (const key of DIRECTORY_MERGE_KEYS) {
                const rawVal = key === 'address' || key === 'full_address' ? fullAddr : raw[key];
                if (rawVal === undefined) continue;
                const incoming = normalizeText(rawVal);
                if (!incoming) continue;
                if (overwriteNonEmpty) {
                    if (next[key] !== incoming) {
                        next[key] = incoming;
                        changed = true;
                    }
                } else if (!normalizeText(next[key])) {
                    next[key] = incoming;
                    changed = true;
                }
            }

            if (changed) {
                next.source = overwriteNonEmpty ? src : existing?.source || src;
                next.updated_at = nowIso;
                upsertStmt.run(
                    next.id,
                    next.canonical_patient_id,
                    next.name,
                    next.firstname,
                    next.surname,
                    next.dob,
                    next.sex,
                    next.urn,
                    next.address,
                    next.full_address,
                    next.suburb,
                    next.mobile_phone,
                    next.home_phone,
                    next.phone,
                    next.email,
                    next.medicare_number,
                    next.medicare_ref_number,
                    next.medicare,
                    next.private_health,
                    next.usual_gp,
                    next.referring_doctor,
                    next.ref_clinic,
                    next.ref_address,
                    next.ref_phone,
                    next.ref_email,
                    next.source,
                    next.updated_at
                );
                if (existing) updated++;
                else inserted++;
            }

            if (next.canonical_patient_id) {
                localSyncQueue.push({
                    canonicalId: next.canonical_patient_id,
                    patch: {
                        date_of_birth: next.dob,
                        medicare_number: next.medicare_number || next.medicare,
                        medicare_ref_number: next.medicare_ref_number,
                        address: next.full_address || next.address,
                        private_health_number: next.private_health,
                        mobile: next.mobile_phone || next.phone,
                        home_phone: next.home_phone,
                        email: next.email,
                        sex: next.sex,
                        usual_gp: next.usual_gp || next.referring_doctor,
                        urn: next.urn,
                        source: next.source,
                    },
                });
            }
        }
        db.exec('COMMIT');
    } catch (err) {
        try {
            db.exec('ROLLBACK');
        } catch {
            // ignore
        }
        console.warn('[local-demographics] upsertDirectoryPatients failed:', err);
        return { inserted: 0, updated: 0, syncedLocal: 0 };
    }

    let syncedLocal = 0;
    for (const item of localSyncQueue) {
        if (upsertLocalPatientDemographics(item.canonicalId, item.patch, { overwriteNonEmpty })) {
            syncedLocal++;
        }
    }

    return { inserted, updated, syncedLocal };
}

export function upsertDirectoryDoctors(
    doctors: Array<{ name: string; email?: string | null; clinic?: string | null }>
): number {
    const db = getDb();
    if (!db || doctors.length === 0) return 0;
    const nowIso = new Date().toISOString();
    const stmt = db.prepare(`
        INSERT INTO directory_doctors (id, name, email, clinic, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            email = COALESCE(excluded.email, directory_doctors.email),
            clinic = COALESCE(excluded.clinic, directory_doctors.clinic),
            updated_at = excluded.updated_at
    `);
    let count = 0;
    try {
        db.exec('BEGIN');
        for (const doc of doctors) {
            const name = normalizeText(doc.name);
            if (!name) continue;
            stmt.run(
                makeDoctorId(name),
                name,
                normalizeText(doc.email),
                normalizeText(doc.clinic),
                nowIso
            );
            count++;
        }
        db.exec('COMMIT');
    } catch (err) {
        try {
            db.exec('ROLLBACK');
        } catch {
            // ignore
        }
        console.warn('[local-demographics] upsertDirectoryDoctors failed:', err);
    }
    return count;
}

export function listDirectoryDoctors(query = '', limit = 50): DirectoryDoctor[] {
    const db = getDb();
    if (!db) return [];
    const safeLimit = Math.max(1, Math.min(200, limit));
    const trimmed = query.trim();
    try {
        if (!trimmed) {
            return db
                .prepare('SELECT * FROM directory_doctors ORDER BY name COLLATE NOCASE ASC LIMIT ?')
                .all(safeLimit) as DirectoryDoctor[];
        }
        const pattern = `%${trimmed}%`;
        return db
            .prepare(`
                SELECT * FROM directory_doctors
                WHERE name LIKE ? OR clinic LIKE ? OR email LIKE ?
                ORDER BY
                    CASE WHEN name LIKE ? THEN 0 ELSE 1 END,
                    name COLLATE NOCASE ASC
                LIMIT ?
            `)
            .all(pattern, pattern, pattern, `${trimmed}%`, safeLimit) as DirectoryDoctor[];
    } catch (err) {
        console.warn('[local-demographics] listDirectoryDoctors failed:', err);
        return [];
    }
}

export function insertGeneratedForm(record: Omit<GeneratedFormRecord, 'id' | 'created_at'> & { id?: string; created_at?: string }): GeneratedFormRecord | null {
    const db = getDb();
    if (!db) return null;
    const id = record.id || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const createdAt = record.created_at || new Date().toISOString();
    try {
        db.prepare(`
            INSERT INTO generated_forms (
                id, canonical_patient_id, directory_patient_id, patient_name,
                form_type, title, filename, relative_path, mime_type, payload_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            id,
            normalizeText(record.canonical_patient_id),
            normalizeText(record.directory_patient_id),
            record.patient_name,
            record.form_type,
            normalizeText(record.title),
            record.filename,
            record.relative_path,
            record.mime_type,
            record.payload_json ?? null,
            createdAt
        );
        return {
            id,
            canonical_patient_id: normalizeText(record.canonical_patient_id),
            directory_patient_id: normalizeText(record.directory_patient_id),
            patient_name: record.patient_name,
            form_type: record.form_type,
            title: normalizeText(record.title),
            filename: record.filename,
            relative_path: record.relative_path,
            mime_type: record.mime_type,
            payload_json: record.payload_json ?? null,
            created_at: createdAt,
        };
    } catch (err) {
        console.warn('[local-demographics] insertGeneratedForm failed:', err);
        return null;
    }
}

export function listGeneratedForms(options?: { canonicalPatientId?: string; limit?: number }): GeneratedFormRecord[] {
    const db = getDb();
    if (!db) return [];
    const safeLimit = Math.max(1, Math.min(200, options?.limit ?? 50));
    try {
        if (options?.canonicalPatientId) {
            return db
                .prepare('SELECT * FROM generated_forms WHERE canonical_patient_id = ? ORDER BY created_at DESC LIMIT ?')
                .all(options.canonicalPatientId, safeLimit) as GeneratedFormRecord[];
        }
        return db
            .prepare('SELECT * FROM generated_forms ORDER BY created_at DESC LIMIT ?')
            .all(safeLimit) as GeneratedFormRecord[];
    } catch (err) {
        console.warn('[local-demographics] listGeneratedForms failed:', err);
        return [];
    }
}

export function getGeneratedFormById(id: string): GeneratedFormRecord | null {
    const db = getDb();
    if (!db || !id) return null;
    try {
        const row = db
            .prepare('SELECT * FROM generated_forms WHERE id = ?')
            .get(id) as GeneratedFormRecord | undefined;
        return row ?? null;
    } catch (err) {
        console.warn('[local-demographics] getGeneratedFormById failed:', err);
        return null;
    }
}
