import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    closeLocalDemographicsDb,
    getAllLocalPatientDemographics,
    getLocalAppointmentDemographicsMap,
    getLocalPatientDemographics,
    linkLocalAppointmentDemographics,
    upsertLocalAppointmentDemographics,
    upsertLocalPatientDemographics,
} from './local-demographics';

test('local-demographics stores, backfills empty-only, and overwrites explicitly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pct-local-demo-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const prevEnv = process.env.LOCAL_DEMOGRAPHICS_DB_PATH;
    process.env.LOCAL_DEMOGRAPHICS_DB_PATH = dbPath;

    try {
        // Initial fill
        const changed1 = upsertLocalPatientDemographics('p-1', {
            date_of_birth: '1984-09-04',
            medicare_number: '2123456781',
            email: null,
        });
        assert.equal(changed1, true);

        // Fill-empty-only MUST NOT overwrite existing DOB, MUST fill empty email
        const changed2 = upsertLocalPatientDemographics(
            'p-1',
            {
                date_of_birth: '1999-01-01',
                email: 'jane@example.com',
                mobile: '0412345678',
            },
            { overwrite: false }
        );
        assert.equal(changed2, true);

        const afterBackfill = getLocalPatientDemographics('p-1');
        assert.equal(afterBackfill?.date_of_birth, '1984-09-04');
        assert.equal(afterBackfill?.medicare_number, '2123456781');
        assert.equal(afterBackfill?.email, 'jane@example.com');
        assert.equal(afterBackfill?.mobile, '0412345678');

        // Explicit overwrite allows updating and clearing fields
        const changed3 = upsertLocalPatientDemographics(
            'p-1',
            {
                email: 'updated@example.com',
                mobile: null,
            },
            { overwrite: true }
        );
        assert.equal(changed3, true);

        const afterOverwrite = getLocalPatientDemographics('p-1');
        assert.equal(afterOverwrite?.email, 'updated@example.com');
        assert.equal(afterOverwrite?.mobile, null);
        assert.equal(afterOverwrite?.date_of_birth, '1984-09-04');

        // Bulk map
        const allMap = getAllLocalPatientDemographics();
        assert.equal(allMap.size, 1);
        assert.equal(allMap.get('p-1')?.medicare_number, '2123456781');

        // Appointment demographics upsert + link
        const written = upsertLocalAppointmentDemographics([
            {
                dedupe_key: '2027-01-14|09:00:00|jane|doe',
                canonical_patient_id: null,
                appointment_date: '2027-01-14',
                raw_name: 'DOE Jane',
                first_name: 'Jane',
                surname: 'Doe',
                dob: '1984-09-04',
                sex: 'F',
                medicare_number: '2123456781',
                mobile: '0400111222',
                email: 'jane@example.com',
                usual_gp: 'Dr GP',
            },
        ]);
        assert.equal(written, 1);

        linkLocalAppointmentDemographics('2027-01-14|09:00:00|jane|doe', 'p-1');
        const apptMap = getLocalAppointmentDemographicsMap(['2027-01-14|09:00:00|jane|doe']);
        assert.equal(apptMap.get('2027-01-14|09:00:00|jane|doe')?.canonical_patient_id, 'p-1');
        assert.equal(apptMap.get('2027-01-14|09:00:00|jane|doe')?.dob, '1984-09-04');
    } finally {
        closeLocalDemographicsDb();
        if (prevEnv === undefined) delete process.env.LOCAL_DEMOGRAPHICS_DB_PATH;
        else process.env.LOCAL_DEMOGRAPHICS_DB_PATH = prevEnv;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
