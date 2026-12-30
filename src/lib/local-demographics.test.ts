import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    closeLocalDemographicsDb,
    countDirectoryDoctors,
    countDirectoryPatients,
    getAllLocalPatientDemographics,
    getDirectoryPatientByCanonicalId,
    getGeneratedFormById,
    getLocalAppointmentDemographicsMap,
    getLocalPatientDemographics,
    insertGeneratedForm,
    linkLocalAppointmentDemographics,
    listDirectoryDoctors,
    listGeneratedForms,
    searchDirectoryPatients,
    upsertDirectoryDoctors,
    upsertDirectoryPatients,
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

test('directory_patients overwrites stale address on newer Genie import and tracks generated_forms', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pct-local-dir-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const prevEnv = process.env.LOCAL_DEMOGRAPHICS_DB_PATH;
    process.env.LOCAL_DEMOGRAPHICS_DB_PATH = dbPath;

    try {
        // Seed old XML value
        const seedRes = upsertDirectoryPatients(
            [
                {
                    canonical_patient_id: 'cp-1',
                    name: 'John Smith',
                    firstname: 'John',
                    surname: 'Smith',
                    dob: '1970-05-10',
                    urn: '123456',
                    address: '1 Old St, Fitzroy VIC 3065',
                    full_address: '1 Old St, Fitzroy VIC 3065',
                    mobile_phone: '0400000001',
                    sex: 'M',
                },
            ],
            { overwriteNonEmpty: false, source: 'xml_seed' }
        );
        assert.equal(seedRes.inserted, 1);
        assert.equal(countDirectoryPatients(), 1);
        assert.equal(getDirectoryPatientByCanonicalId('cp-1')?.address, '1 Old St, Fitzroy VIC 3065');

        // Newer Genie export updates address and mobile, preserves URN/sex
        const genieRes = upsertDirectoryPatients(
            [
                {
                    canonical_patient_id: 'cp-1',
                    name: 'John Smith',
                    dob: '1970-05-10',
                    address: '99 New Ave, Carlton VIC 3053',
                    full_address: '99 New Ave, Carlton VIC 3053',
                    mobile_phone: '0499999999',
                    urn: null,
                },
            ],
            { overwriteNonEmpty: true, source: 'genie_xml' }
        );
        assert.equal(genieRes.updated, 1);
        const refreshed = getDirectoryPatientByCanonicalId('cp-1');
        assert.equal(refreshed?.address, '99 New Ave, Carlton VIC 3053');
        assert.equal(refreshed?.mobile_phone, '0499999999');
        assert.equal(refreshed?.urn, '123456');
        assert.equal(refreshed?.source, 'genie_xml');

        // Synced into local_patient_demographics as well
        const localDemo = getLocalPatientDemographics('cp-1');
        assert.equal(localDemo?.address, '99 New Ave, Carlton VIC 3053');
        assert.equal(localDemo?.mobile, '0499999999');
        assert.equal(localDemo?.urn, '123456');

        // Search
        assert.equal(searchDirectoryPatients('Smith').length, 1);
        assert.equal(searchDirectoryPatients('123456').length, 1);

        // Doctors
        assert.equal(upsertDirectoryDoctors([{ name: 'Dr Jane GP', email: 'gp@example.com', clinic: 'Fitzroy Clinic' }]), 1);
        assert.equal(countDirectoryDoctors(), 1);
        assert.equal(listDirectoryDoctors('Fitzroy')[0]?.name, 'Dr Jane GP');

        // Generated forms
        const form = insertGeneratedForm({
            canonical_patient_id: 'cp-1',
            directory_patient_id: refreshed?.id ?? null,
            patient_name: 'John Smith',
            form_type: 'endoscopy',
            title: 'Colonoscopy (Mains, Cat 2)',
            filename: 'John_Smith_SVHM_endoscopy.pdf',
            relative_path: 'endoscopy/John_Smith_SVHM_endoscopy.pdf',
            mime_type: 'application/pdf',
            payload_json: JSON.stringify({ category: '2' }),
        });
        assert.ok(form);
        assert.equal(listGeneratedForms({ canonicalPatientId: 'cp-1' }).length, 1);
        assert.equal(getGeneratedFormById(form!.id)?.filename, 'John_Smith_SVHM_endoscopy.pdf');
    } finally {
        closeLocalDemographicsDb();
        if (prevEnv === undefined) delete process.env.LOCAL_DEMOGRAPHICS_DB_PATH;
        else process.env.LOCAL_DEMOGRAPHICS_DB_PATH = prevEnv;
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
