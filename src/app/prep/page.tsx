import { getAllPreConsultPreps } from '@/lib/pre-consult-prep';
import { getGenieAppointments } from '@/app/actions/genie-schedule';
import { getMelbourneDate } from '@/lib/date-time';
import { formatTimeHHMM } from '@/lib/genie/quickreport-parser';
import { PrepReaderView, type PrepReaderEntry } from '@/components/prep-reader-view';

export const dynamic = 'force-dynamic';

export default async function PrepPage() {
    const today = getMelbourneDate();
    const [{ records, tableMissing }, apptResult] = await Promise.all([
        getAllPreConsultPreps(),
        getGenieAppointments({ startDate: today, includeCancelled: false }),
    ]);

    const earliestApptByPatient = new Map<
        string,
        { appointmentDate: string; startTime: string; reason: string | null }
    >();
    for (const appt of apptResult.appointments || []) {
        if (appt.is_non_patient_block || !appt.canonical_patient_id) continue;
        if (!earliestApptByPatient.has(appt.canonical_patient_id)) {
            earliestApptByPatient.set(appt.canonical_patient_id, {
                appointmentDate: appt.appointment_date,
                startTime: formatTimeHHMM(appt.start_time),
                reason: appt.reason || null,
            });
        }
    }

    const entries: PrepReaderEntry[] = records.map((record) => {
        const appt = earliestApptByPatient.get(record.patient_id);
        return {
            record,
            appointmentDate: appt?.appointmentDate ?? null,
            startTime: appt?.startTime ?? null,
            reason: appt?.reason ?? null,
        };
    });

    return <PrepReaderView initialEntries={entries} tableMissing={tableMissing} />;
}
