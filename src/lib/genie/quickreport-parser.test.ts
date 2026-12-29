import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
    computeDemographicBackfill,
    matchGenieRowToPatient,
    parseGenieDate,
    parseGenieTime,
    parseQuickReportText,
    type CanonicalPatientMatchCandidate,
} from './quickreport-parser';

test('parseGenieDate handles Australian, ISO, and Genie sentinel dates', () => {
    assert.equal(parseGenieDate('2/01/2027'), '2027-01-02');
    assert.equal(parseGenieDate('14/01/2027'), '2027-01-14');
    assert.equal(parseGenieDate('4/09/1984'), '1984-09-04');
    assert.equal(parseGenieDate('2027-01-27'), '2027-01-27');
    assert.equal(parseGenieDate('00/00/00'), null);
    assert.equal(parseGenieDate('00/00/0000'), null);
    assert.equal(parseGenieDate(''), null);
    assert.equal(parseGenieDate('31/02/2027'), null);
});

test('parseGenieTime normalizes times to HH:MM:SS', () => {
    assert.equal(parseGenieTime('09:00:00'), '09:00:00');
    assert.equal(parseGenieTime('9:15'), '09:15:00');
    assert.equal(parseGenieTime('2:30 pm'), '14:30:00');
    assert.equal(parseGenieTime('12:00 am'), '00:00:00');
    assert.equal(parseGenieTime(''), '00:00:00');
});

test('parseQuickReportText parses CRLF tab-delimited Genie export and leave blocks', () => {
    const sample = [
        '\uFEFFStartDate\tStartTime\tName\tFirstName\tSurname\tDOB\tReferringDoctor\tUsualGP\tMedicareNum\tEmailAddress',
        '27/01/2027\t09:00:00\tSTOKES Brayden\tBrayden\tStokes\t2/04/2001\tDr Hany Daoud\t\t3253331461\tbraydenite@gmail.com',
        '14/01/2027\t10:00:00\tMARCHESAN Maximilian\tMaximilian\tMarchesan\t16/09/2003\tDr Ozge Tanrikut\tDr Ozge Tanrikut\t3570113572\tmax@example.com',
        '2/01/2027\t07:20:00\tA.Prof Basnayake on leave 25 Dec 2026 - 09Jan2027\t\t\t00/00/00\t\t\t\t',
        '',
    ].join('\r\n');

    const result = parseQuickReportText(sample);
    assert.equal(result.rows.length, 3);
    assert.equal(result.minDate, '2027-01-02');
    assert.equal(result.maxDate, '2027-01-27');
    assert.equal(result.skippedLines, 0);

    // Sorted chronologically by date then time
    const leaveBlock = result.rows[0];
    assert.equal(leaveBlock.isNonPatientBlock, true);
    assert.equal(leaveBlock.appointmentDate, '2027-01-02');
    assert.equal(leaveBlock.startTime, '07:20:00');
    assert.equal(leaveBlock.dob, null);
    assert.match(leaveBlock.dedupeKey, /\|block\|/);

    const marchesan = result.rows[1];
    assert.equal(marchesan.isNonPatientBlock, false);
    assert.equal(marchesan.firstName, 'Maximilian');
    assert.equal(marchesan.surname, 'Marchesan');
    assert.equal(marchesan.dob, '2003-09-16');
    assert.equal(marchesan.usualGp, 'Dr Ozge Tanrikut');
    assert.equal(marchesan.dedupeKey, '2027-01-14|10:00:00|maximilian|marchesan|2003-09-16');

    const stokes = result.rows[2];
    assert.equal(stokes.dob, '2001-04-02');
    assert.equal(stokes.referringDoctor, 'Dr Hany Daoud');
    assert.equal(stokes.usualGp, null);
});

test('parseQuickReportText handles optional columns and CSV format in arbitrary order', () => {
    const csv = [
        'Surname,FirstName,StartTime,StartDate,MobilePhone,Sex,ApptType,MedicareNumber',
        '"Smith, Jr",Alice,8:30,5/02/2027,0412 345 678,F,New Consult,2123456781',
    ].join('\n');

    const result = parseQuickReportText(csv);
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].firstName, 'Alice');
    assert.equal(result.rows[0].surname, 'Smith, Jr');
    assert.equal(result.rows[0].appointmentDate, '2027-02-05');
    assert.equal(result.rows[0].startTime, '08:30:00');
    assert.equal(result.rows[0].mobile, '0412 345 678');
    assert.equal(result.rows[0].sex, 'F');
    assert.equal(result.rows[0].reason, 'New Consult');
    assert.equal(result.rows[0].medicareNumber, '2123456781');
});

test('matchGenieRowToPatient never matches family members sharing Medicare number', () => {
    const patients: CanonicalPatientMatchCandidate[] = [
        {
            id: 'p-mum',
            display_name: 'Jane Doe',
            normalized_name: 'jane doe',
            date_of_birth: '1975-03-10',
            medicare_number: '2123456781',
        },
        {
            id: 'p-son',
            display_name: 'Tom Doe',
            normalized_name: 'tom doe',
            date_of_birth: '2005-08-22',
            medicare_number: '2123456781',
        },
    ];

    const parsed = parseQuickReportText([
        'StartDate\tStartTime\tName\tFirstName\tSurname\tDOB\tMedicareNum',
        '10/01/2027\t09:00:00\tDOE Lucy\tLucy\tDoe\t12/05/2008\t2123456781',
        '10/01/2027\t09:30:00\tDOE Jane\tJane\tDoe\t10/03/1975\t2123456781',
        '10/01/2027\t10:00:00\tDOE Jane\tJane\tDoe\t01/01/1990\t2123456781',
    ].join('\n'));

    // Different name sharing family Medicare number -> must NOT match
    assert.equal(matchGenieRowToPatient(parsed.rows[0], patients), null);
    // Exact name + DOB -> matches
    assert.equal(matchGenieRowToPatient(parsed.rows[1], patients)?.id, 'p-mum');
    // Same name but conflicting DOB -> must NOT match
    assert.equal(matchGenieRowToPatient(parsed.rows[2], patients), null);
});

test('matchGenieRowToPatient disambiguates duplicate names by DOB then Medicare', () => {
    const patients: CanonicalPatientMatchCandidate[] = [
        {
            id: 'p-1',
            display_name: 'John Smith',
            normalized_name: 'john smith',
            date_of_birth: '1960-01-01',
            medicare_number: '2222222222',
        },
        {
            id: 'p-2',
            display_name: 'John Smith',
            normalized_name: 'john smith',
            date_of_birth: '1985-06-15',
            medicare_number: '3333333333',
        },
    ];

    const parsed = parseQuickReportText([
        'StartDate\tStartTime\tName\tFirstName\tSurname\tDOB\tMedicareNum',
        '10/01/2027\t09:00:00\tSMITH John\tJohn\tSmith\t15/06/1985\t',
        '10/01/2027\t09:30:00\tSMITH John\tJohn\tSmith\t\t2222 22222 2',
        '10/01/2027\t10:00:00\tSMITH John\tJohn\tSmith\t\t',
    ].join('\n'));

    assert.equal(matchGenieRowToPatient(parsed.rows[0], patients)?.id, 'p-2');
    assert.equal(matchGenieRowToPatient(parsed.rows[1], patients)?.id, 'p-1');
    assert.equal(matchGenieRowToPatient(parsed.rows[2], patients), null);
});

test('computeDemographicBackfill fills empty fields only and never overwrites', () => {
    const existing: CanonicalPatientMatchCandidate = {
        id: 'p-1',
        display_name: 'Jane Doe',
        normalized_name: 'jane doe',
        date_of_birth: '1975-03-10',
        medicare_number: '  ',
        email: 'existing@example.com',
        referring_doctor: null,
        mobile: '',
    };

    const patch = computeDemographicBackfill(existing, {
        dob: '1999-01-01',
        medicareNumber: '2123456781',
        email: 'new@example.com',
        referringDoctor: 'Dr New Ref',
        mobile: '0400 111 222',
    });

    assert.deepEqual(patch, {
        medicare_number: '2123456781',
        referring_doctor: 'Dr New Ref',
        mobile: '0400 111 222',
    });
});
