import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { matchGeniePatients, type PatientIndexEntry } from './matcher';

const sampleIndex: PatientIndexEntry[] = [
  {
    name: 'Ms Vanessa Lynn',
    surname: 'Lynn',
    firstname: 'Vanessa',
    dob: '1984-05-12',
    sex: 'F',
    urn: '1001',
    phone: '0400000001',
    suburb: 'FITZROY',
    file: '1_1001.xml',
    filePath: 'drive-id-vanessa',
  },
  {
    name: 'Mr John Smith',
    surname: 'Smith',
    firstname: 'John',
    dob: '1970-01-15',
    sex: 'M',
    urn: '1002',
    phone: '0400000002',
    suburb: 'CARLTON',
    file: '1_1002.xml',
    filePath: 'drive-id-john-1',
  },
  {
    name: 'Mr John Smith',
    surname: 'Smith',
    firstname: 'John',
    dob: '1991-09-20',
    sex: 'M',
    urn: '1003',
    phone: '0400000003',
    suburb: 'RICHMOND',
    file: '1_1003.xml',
    filePath: 'drive-id-john-2',
  },
  {
    name: 'Mrs Katherine OConnor',
    surname: 'OConnor',
    firstname: 'Katherine',
    dob: '1965-03-04',
    sex: 'F',
    urn: '1004',
    phone: '0400000004',
    suburb: 'HAWTHORN',
    file: '1_1004.xml',
    filePath: 'drive-id-kate',
  },
];

test('Genie Patient Matcher', async (t) => {
  await t.test('auto-loads unambiguous exact match ignoring honorifics', () => {
    const res = matchGeniePatients('Vanessa Lynn', null, sampleIndex);
    assert.equal(res.linked, null);
    assert.equal(res.autoLoadEntry?.filePath, 'drive-id-vanessa');
    assert.equal(res.candidates[0]?.matchType, 'exact');
  });

  await t.test('boosts score to dob_match when DOB agrees', () => {
    const res = matchGeniePatients('John Smith', '1991-09-20', sampleIndex);
    assert.equal(res.autoLoadEntry?.filePath, 'drive-id-john-2');
    assert.equal(res.candidates[0]?.matchType, 'dob_match');
    assert.equal(res.candidates[1]?.matchType, 'similar');
  });

  await t.test('does not auto-load when multiple exact name matches exist without DOB', () => {
    const res = matchGeniePatients('John Smith', null, sampleIndex);
    assert.equal(res.autoLoadEntry, null);
    assert.equal(res.candidates.length, 2);
  });

  await t.test('downgrades exact name match if DOB mismatches', () => {
    const res = matchGeniePatients('Vanessa Lynn', '1950-01-01', sampleIndex);
    assert.equal(res.autoLoadEntry, null);
    assert.equal(res.candidates[0]?.matchType, 'similar');
  });

  await t.test('finds fuzzy/prefix first-name matches with same surname', () => {
    const res = matchGeniePatients('Kathryn OConnor', null, sampleIndex);
    assert.equal(res.autoLoadEntry, null);
    assert.equal(res.candidates[0]?.entry.filePath, 'drive-id-kate');
    assert.equal(res.candidates[0]?.matchType, 'similar');
  });

  await t.test('respects persisted linkedFileId above name matching', () => {
    const res = matchGeniePatients('Completely Different Name', null, sampleIndex, 'drive-id-john-1');
    assert.equal(res.linked?.filePath, 'drive-id-john-1');
    assert.equal(res.autoLoadEntry?.filePath, 'drive-id-john-1');
    assert.equal(res.candidates[0]?.matchType, 'linked');
  });
});
