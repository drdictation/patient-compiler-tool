import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
    compareMedicareNumbers,
    extractHtmlTableText,
    formatNamePartCasing,
    matchScheduleEntries,
    normalizeMedicareNumber,
    normalizeScheduleDob,
    parseScheduleText,
    type PatientMatchOption,
} from './schedule-parser';

test('Schedule Parser - Name casing & identifier normalization', () => {
    assert.equal(formatNamePartCasing('WHITE'), 'White');
    assert.equal(formatNamePartCasing('MCCARTHY'), 'McCarthy');
    assert.equal(formatNamePartCasing("O'BRIEN"), "O'Brien");
    assert.equal(formatNamePartCasing('SMITH-JONES'), 'Smith-Jones');
    assert.equal(formatNamePartCasing('McCarthy'), 'McCarthy');
    assert.equal(formatNamePartCasing('de'), 'de');

    // DOB normalization & calendar validation
    assert.equal(normalizeScheduleDob('12/04/1965'), '1965-04-12');
    assert.equal(normalizeScheduleDob('12.04.65'), '1965-04-12');
    assert.equal(normalizeScheduleDob('5 Sept 1980'), '1980-09-05');
    assert.equal(normalizeScheduleDob('1984-05-12T00:00:00Z'), '1984-05-12');
    assert.equal(normalizeScheduleDob('29/02/2023'), null); // non-leap year
    assert.equal(normalizeScheduleDob('29/02/2020'), '2020-02-29'); // leap year
    assert.equal(normalizeScheduleDob('0000-00-00'), null);

    // Recent year rejection for unlabeled dates
    const currentYear = new Date().getFullYear();
    assert.equal(normalizeScheduleDob(`03/12/${currentYear}`, { allowRecentYear: false }), null);
    assert.equal(normalizeScheduleDob(`03/12/${currentYear}`, { allowRecentYear: true }), `${currentYear}-12-03`);

    // Medicare & IRN comparison
    assert.equal(normalizeMedicareNumber('2123 45678 1'), '2123456781');
    assert.equal(normalizeMedicareNumber('2123 45678 1/2'), '21234567812');
    assert.equal(normalizeMedicareNumber('9123 45678 1'), null); // invalid prefix
    assert.equal(compareMedicareNumbers('2123 45678 1/2', '21234567812'), 'match');
    assert.equal(compareMedicareNumbers('2123 45678 1/2', '21234567813'), 'mismatch'); // different IRN!
    assert.equal(compareMedicareNumbers('2123 45678 1', '21234567812'), 'compatible');
    assert.equal(compareMedicareNumbers('2123 45678 1', '3123456781'), 'mismatch');
});

test('Schedule Parser - Structured text formats, headers, notes, and tables', () => {
    const raw = [
        'CHAMARA',
        'EAST MELB',
        'Endoscopy List - Epworth Freemasons - 03/12/2026',
        'Monday 3 December 2026',
        'Time\tPatient\tDOB\tNotes',
        '09:00',
        'WHITE Christopher $245 rv in 3.5 months',
        "O'BRIEN, Penny (65F) DOB: 12/04/1961 Medicare: 2123 45678 1/2 UR: AB12345",
        'Jennifer BROWN - aged pensioner rate',
        '1. 09:30 am MCCARTHY, Holly 0412 345 678',
        'Dr Robert Jones | 15/08/1972 | Colonoscopy',
        '10:15  SMITH-JONES  Sarah  1980-09-05  Telehealth',
        'TELEHEALTH VIDEO',
    ].join('\n');

    const res = parseScheduleText(raw);
    assert.equal(res.confidence, 'high');
    assert.equal(res.unparsedLines.length, 0);
    assert.equal(res.entries.length, 6);

    assert.equal(res.entries[0].fullDisplayName, 'Christopher White');
    assert.match(res.entries[0].notes || '', /\$245 rv in 3\.5 months/);

    assert.equal(res.entries[1].fullDisplayName, "Penny O'Brien");
    assert.equal(res.entries[1].identifiers?.dob, '1961-04-12');
    assert.equal(res.entries[1].identifiers?.medicare, '21234567812');
    assert.equal(res.entries[1].identifiers?.urn, 'AB12345');

    assert.equal(res.entries[2].fullDisplayName, 'Jennifer Brown');
    assert.match(res.entries[2].notes || '', /aged pensioner rate/);

    assert.equal(res.entries[3].fullDisplayName, 'Holly McCarthy');
    assert.equal(res.entries[3].appointmentTime, '09:30 am');
    assert.equal(res.entries[3].identifiers?.phone, '0412 345 678');

    assert.equal(res.entries[4].fullDisplayName, 'Robert Jones'); // honorific stripped
    assert.equal(res.entries[4].identifiers?.dob, '1972-08-15');

    assert.equal(res.entries[5].fullDisplayName, 'Sarah Smith-Jones');
    assert.equal(res.entries[5].appointmentTime, '10:15');
    assert.equal(res.entries[5].identifiers?.dob, '1980-09-05');
});

test('Schedule Parser - HTML table extraction and low-confidence OCR fallback trigger', () => {
    const html = `
      <table>
        <tr><th>Time</th><th>Patient Name</th><th>DOB</th></tr>
        <tr><td>08:30</td><td>STOKES, Brayden</td><td>1992-11-04</td></tr>
        <tr><td>09:00</td><td>Kant, Florence</td><td>03/06/1958</td></tr>
      </table>
    `;
    const tsv = extractHtmlTableText(html);
    const parsed = parseScheduleText(tsv);
    assert.equal(parsed.confidence, 'high');
    assert.equal(parsed.entries.length, 2);
    assert.equal(parsed.entries[0].fullDisplayName, 'Brayden Stokes');
    assert.equal(parsed.entries[0].identifiers?.dob, '1992-11-04');
    assert.equal(parsed.entries[1].fullDisplayName, 'Florence Kant');

    // Garbled OCR output must mark low confidence so Vision fallback triggers
    const garbled = parseScheduleText([
        'x99 z11 @@@',
        'SingleWordOnly',
        '??? ### 12345',
        'AnotherBad123 Token',
    ].join('\n'));
    assert.equal(garbled.entries.length, 0);
    assert.equal(garbled.confidence, 'low');
    assert.equal(garbled.unparsedLines.length, 3);
    assert.equal(garbled.skippedHeaderLines.length, 1);
});

test('Schedule Matcher - Identifier validation prevents mismatches and disambiguates duplicates', () => {
    const directory: PatientMatchOption[] = [
        {
            id: 'p-john-1970',
            display_name: 'John Smith',
            normalized_name: 'john smith',
            date_of_birth: '1970-01-15',
            medicare_number: '21234567811',
        },
        {
            id: 'p-john-1991',
            display_name: 'John Smith',
            normalized_name: 'john smith',
            date_of_birth: '1991-09-20',
            medicare_number: '21234567812', // same 10-digit card, IRN 2 (family member)
        },
        {
            id: 'p-chris-white',
            display_name: 'Christopher White',
            normalized_name: 'christopher white',
            date_of_birth: '1965-04-12',
            medicare_number: '31112222311',
        },
        {
            id: 'p-holly',
            display_name: 'Holly McCarthy',
            normalized_name: 'holly mccarthy',
            date_of_birth: '1988-07-22',
            medicare_number: null,
        },
    ];

    const resolutions = matchScheduleEntries(
        [
            // 1. Exact unambiguous name without identifiers -> exact
            {
                rawText: 'MCCARTHY, Holly',
                surname: 'McCarthy',
                firstName: 'Holly',
                fullDisplayName: 'Holly McCarthy',
            },
            // 2. Exact name + matching DOB -> verified exact
            {
                rawText: 'WHITE, Christopher DOB: 12/04/1965',
                surname: 'White',
                firstName: 'Christopher',
                fullDisplayName: 'Christopher White',
                identifiers: { dob: '1965-04-12' },
            },
            // 3. Duplicate name disambiguated by DOB -> exact (1991 John Smith)
            {
                rawText: 'SMITH, John DOB: 20/09/1991',
                surname: 'Smith',
                firstName: 'John',
                fullDisplayName: 'John Smith',
                identifiers: { dob: '1991-09-20' },
            },
            // 4. Duplicate name without DOB -> ambiguous (never auto-select)
            {
                rawText: 'SMITH, John',
                surname: 'Smith',
                firstName: 'John',
                fullDisplayName: 'John Smith',
            },
            // 5. Exact name + DOB mismatch -> conflict (never auto-select!)
            {
                rawText: 'WHITE, Christopher DOB: 01/01/1950',
                surname: 'White',
                firstName: 'Christopher',
                fullDisplayName: 'Christopher White',
                identifiers: { dob: '1950-01-01' },
            },
            // 6. Exact name + Medicare mismatch -> conflict
            {
                rawText: 'WHITE, Christopher Med: 4999 88888 1/1',
                surname: 'White',
                firstName: 'Christopher',
                fullDisplayName: 'Christopher White',
                identifiers: { medicare: '49998888811' },
            },
            // 7. Nickname + same surname + DOB -> ambiguous (never auto-select)
            {
                rawText: 'WHITE, Chris DOB: 12/04/1965',
                surname: 'White',
                firstName: 'Chris',
                fullDisplayName: 'Chris White',
                identifiers: { dob: '1965-04-12' },
            },
            // 8. Fuzzy surname typo (1 char, len >= 4) + matching first name -> ambiguous
            {
                rawText: 'Holly McCarthi',
                surname: 'McCarthi',
                firstName: 'Holly',
                fullDisplayName: 'Holly McCarthi',
            },
            // 9. Unknown patient -> new
            {
                rawText: 'Andrew Goldberg',
                surname: 'Goldberg',
                firstName: 'Andrew',
                fullDisplayName: 'Andrew Goldberg',
            },
        ],
        directory
    );

    assert.equal(resolutions[0].status, 'exact');
    assert.equal(resolutions[0].selectedPatientId, 'p-holly');

    assert.equal(resolutions[1].status, 'exact');
    assert.equal(resolutions[1].selectedPatientId, 'p-chris-white');
    assert.match(resolutions[1].matchReason || '', /DOB/);

    assert.equal(resolutions[2].status, 'exact');
    assert.equal(resolutions[2].selectedPatientId, 'p-john-1991');

    assert.equal(resolutions[3].status, 'ambiguous');
    assert.equal(resolutions[3].selectedPatientId, null);
    assert.equal(resolutions[3].candidates.length, 2);

    assert.equal(resolutions[4].status, 'conflict');
    assert.equal(resolutions[4].selectedPatientId, null);
    assert.match(resolutions[4].conflictReason || '', /DOB mismatch/);

    assert.equal(resolutions[5].status, 'conflict');
    assert.equal(resolutions[5].selectedPatientId, null);
    assert.match(resolutions[5].conflictReason || '', /Medicare mismatch/);

    assert.equal(resolutions[6].status, 'ambiguous');
    assert.equal(resolutions[6].selectedPatientId, null);
    assert.equal(resolutions[6].candidates[0].id, 'p-chris-white');

    assert.equal(resolutions[7].status, 'ambiguous');
    assert.equal(resolutions[7].selectedPatientId, null);
    assert.equal(resolutions[7].candidates[0].id, 'p-holly');

    assert.equal(resolutions[8].status, 'new');
    assert.equal(resolutions[8].selectedPatientId, null);

    // 10. Separate test: Single-patient Medicare IRN mismatch (same 10 digits, different 11th digit)
    const irnRes = matchScheduleEntries(
        [
            {
                rawText: 'WHITE, Christopher Med: 3111 22223 1/9',
                surname: 'White',
                firstName: 'Christopher',
                fullDisplayName: 'Christopher White',
                identifiers: { medicare: '31112222319' },
            },
        ],
        directory
    );
    assert.equal(irnRes[0].status, 'conflict');
    assert.equal(irnRes[0].selectedPatientId, null);
    assert.match(irnRes[0].conflictReason || '', /Medicare mismatch/);

    // 11. Partial single-word name must never auto-select
    const partialParse = parseScheduleText('White');
    assert.equal(partialParse.entries.length, 0);
    assert.equal(partialParse.unparsedLines.length, 1);
});
