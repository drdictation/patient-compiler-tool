import fs from 'node:fs';
import path from 'node:path';

export interface LocalPatientDemographics {
    canonical_patient_id: string;
    date_of_birth: string | null;
    medicare_number: string | null;
    address: string | null;
    ihi_number: string | null;
    private_health_number: string | null;
    mobile: string | null;
    email: string | null;
    dva_number: string | null;
    sex: string | null;
    usual_gp: string | null;
    updated_at: string;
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
    'address',
    'ihi_number',
    'private_health_number',
    'mobile',
    'email',
    'dva_number',
    'sex',
    'usual_gp',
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

function ensureSchema(db: SqliteDatabase): void {
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS local_patient_demographics (
            canonical_patient_id TEXT PRIMARY KEY,
            date_of_birth TEXT,
            medicare_number TEXT,
            address TEXT,
            ihi_number TEXT,
            private_health_number TEXT,
            mobile TEXT,
            email TEXT,
            dva_number TEXT,
            sex TEXT,
            usual_gp TEXT,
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
    `);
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
    options?: { overwrite?: boolean }
): boolean {
    const db = getDb();
    if (!db || !patientId) return false;
    const overwrite = Boolean(options?.overwrite);
    const nowIso = new Date().toISOString();

    const existing = getLocalPatientDemographics(patientId);
    const next: LocalPatientDemographics = existing
        ? { ...existing, updated_at: nowIso }
        : {
            canonical_patient_id: patientId,
            date_of_birth: null,
            medicare_number: null,
            address: null,
            ihi_number: null,
            private_health_number: null,
            mobile: null,
            email: null,
            dva_number: null,
            sex: null,
            usual_gp: null,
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
                address,
                ihi_number,
                private_health_number,
                mobile,
                email,
                dva_number,
                sex,
                usual_gp,
                updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(canonical_patient_id) DO UPDATE SET
                date_of_birth = excluded.date_of_birth,
                medicare_number = excluded.medicare_number,
                address = excluded.address,
                ihi_number = excluded.ihi_number,
                private_health_number = excluded.private_health_number,
                mobile = excluded.mobile,
                email = excluded.email,
                dva_number = excluded.dva_number,
                sex = excluded.sex,
                usual_gp = excluded.usual_gp,
                updated_at = excluded.updated_at
        `).run(
            next.canonical_patient_id,
            next.date_of_birth,
            next.medicare_number,
            next.address,
            next.ihi_number,
            next.private_health_number,
            next.mobile,
            next.email,
            next.dva_number,
            next.sex,
            next.usual_gp,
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
