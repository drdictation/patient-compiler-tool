import { NextResponse } from 'next/server';
import { isLocalFormsEnabled, runReferralFormsCli } from '@/lib/local-forms-runner';
import {
    countDirectoryDoctors,
    countDirectoryPatients,
    upsertDirectoryDoctors,
    upsertDirectoryPatients,
    type DirectoryPatientInput,
} from '@/lib/local-demographics';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
    if (!isLocalFormsEnabled()) {
        return NextResponse.json({ error: 'Local referral forms are disabled on Vercel.' }, { status: 403 });
    }

    const body = (await request.json().catch(() => ({}))) as { xmlDir?: string };
    const xmlDir = typeof body?.xmlDir === 'string' && body.xmlDir.trim() ? body.xmlDir.trim() : undefined;

    try {
        const res = await runReferralFormsCli(
            { action: 'scan-genie-xml', xmlDir },
            { timeoutMs: 120_000 }
        );
        if (!res.ok) {
            return NextResponse.json({ error: res.error || 'Failed to scan Genie XML folder.' }, { status: 400 });
        }

        const patients = (Array.isArray(res.patients) ? res.patients : []) as DirectoryPatientInput[];
        const doctors = (Array.isArray(res.doctors) ? res.doctors : []) as Array<{
            name: string;
            email?: string | null;
            clinic?: string | null;
        }>;

        // Newer Genie XML exports overwrite existing local fields (e.g., updated address, phone, Medicare)
        const patientStats = upsertDirectoryPatients(patients, {
            overwriteNonEmpty: true,
            source: 'genie_xml',
        });
        const doctorCount = upsertDirectoryDoctors(doctors);

        return NextResponse.json({
            ok: true,
            xmlDir: res.xmlDir,
            filesScanned: res.filesScanned,
            patientsScanned: patients.length,
            patientsInserted: patientStats.inserted,
            patientsUpdated: patientStats.updated,
            localPatientsSynced: patientStats.syncedLocal,
            doctorsUpserted: doctorCount,
            totalDirectoryPatients: countDirectoryPatients(),
            totalDirectoryDoctors: countDirectoryDoctors(),
        });
    } catch (err) {
        return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Genie XML refresh failed.' },
            { status: 500 }
        );
    }
}
