import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAupdNameSearchUrl, normalizeDoctorKey } from './healthlink-shared';

test('normalizeDoctorKey strips honorifics and handles Surname, First', () => {
    assert.equal(normalizeDoctorKey('Dr Robin Wong'), 'ROBIN|WONG|');
    assert.equal(normalizeDoctorKey('A/Prof Shane Nanayakkara'), 'SHANE|NANAYAKKARA|');
    assert.equal(normalizeDoctorKey('DR. Jeremy Gale'), 'JEREMY|GALE|');
    assert.equal(normalizeDoctorKey('Wong, Robin'), 'ROBIN|WONG|');
    assert.equal(normalizeDoctorKey(''), '');
});

test('buildAupdNameSearchUrl encodes provider query', () => {
    assert.equal(
        buildAupdNameSearchUrl('Dr Robin Wong'),
        'https://aupd.healthlink.net/providers_list.php?q=(ProviderFirstName~startswith~Robin)(ProviderLastName~equals~Wong)'
    );
    assert.equal(
        buildAupdNameSearchUrl(''),
        'https://aupd.healthlink.net/providers_list.php'
    );
});
