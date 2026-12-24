import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cleanPatientDisplayName, normalizePatientName } from '@/lib/patient-name';
import { appendReferral, guessReferralIdentity, mergeEncounterReferralNotes, parseReferralDob, readEncounterNotes, referralHighlights } from '@/lib/referral-text';

describe('Patient Name Normalization & Honorific Stripping', () => {
    it('strips honorifics and titles case-insensitively', () => {
        assert.equal(cleanPatientDisplayName('Ms. Vanessa Lynn'), 'Vanessa Lynn');
        assert.equal(cleanPatientDisplayName('Ms Vanessa Lynn'), 'Vanessa Lynn');
        assert.equal(cleanPatientDisplayName('Mr. John Smith'), 'John Smith');
        assert.equal(cleanPatientDisplayName('Mrs Mary Jane'), 'Mary Jane');
        assert.equal(cleanPatientDisplayName('Dr. Gregory House'), 'Gregory House');
        assert.equal(cleanPatientDisplayName('Prof. Albus Dumbledore'), 'Albus Dumbledore');
        assert.equal(cleanPatientDisplayName('Miss Sarah Connor'), 'Sarah Connor');
        assert.equal(cleanPatientDisplayName('Master Bruce Wayne'), 'Bruce Wayne');
    });

    it('handles multiple spaces and preserves names without titles', () => {
        assert.equal(cleanPatientDisplayName('  Vanessa   Lynn  '), 'Vanessa Lynn');
        assert.equal(cleanPatientDisplayName('Jane Doe'), 'Jane Doe');
        assert.equal(cleanPatientDisplayName(''), 'Unknown Patient');
    });

    it('normalizes names for database matching', () => {
        assert.equal(normalizePatientName('Ms. Vanessa Lynn'), 'vanessa lynn');
        assert.equal(normalizePatientName('Vanessa Lynn'), 'vanessa lynn');
        assert.equal(normalizePatientName('Dr. JOHN SMITH'), 'john smith');
        assert.equal(
            normalizePatientName('Ms. Vanessa Lynn'),
            normalizePatientName('Vanessa Lynn')
        );
    });
});

describe('Incoming referral intake', () => {
    it('keeps source text and existing notes intact, appending each mode once', () => {
        const incoming = { mode: 'general' as const, text: '  Referral\r\nPR bleeding.\n', importedAt: '2026-12-01T03:00:00Z' };
        const first = appendReferral('existing note', incoming);
        assert.equal(appendReferral(first, incoming), first);
        const second = { ...incoming, mode: 'endoscopy' as const, text: 'Prior polyps.' };
        assert.deepEqual(readEncounterNotes(appendReferral(first, second)), { notes: 'existing note', referrals: [incoming, second] });
        assert.deepEqual(readEncounterNotes(null), { notes: null, referrals: [] });
    });

    it('preserves referrals during same-day encounter merges without duplicating text', () => {
        const consult = { mode: 'general' as const, text: 'Abdominal pain.', importedAt: '2026-12-01T03:00:00Z' };
        const scope = { ...consult, mode: 'endoscopy' as const, text: 'Prior polyps.' };
        const target = appendReferral('Target note', consult);
        const source = appendReferral(appendReferral('Source note', consult), scope);
        assert.deepEqual(readEncounterNotes(mergeEncounterReferralNotes(target, source)), {
            notes: 'Target note\n\nSource note', referrals: [consult, scope],
        });
    });

    it('protects unfamiliar or damaged storage instead of replacing it', () => {
        assert.throws(() => appendReferral('patient-compiler:referrals:v1\nnot JSON',
            { mode: 'endoscopy', text: 'fake referral', importedAt: '2026-12-01T03:00:00Z' }));
    });

    it('suggests only labelled, non-conflicting identity fields and rejects invalid DOBs', () => {
        assert.deepEqual(guessReferralIdentity('Patient name: Sage O’Fake-Sample\nDOB: 2/8/1982'),
            { name: 'Sage O’Fake-Sample', dob: '1982-08-02' });
        assert.deepEqual(guessReferralIdentity('Name: Sample Patient\nName: Another Patient\nDOB 1/2/1980 & DOB 4/5/1986'),
            { name: '', dob: '' });
        assert.equal(parseReferralDob('31/02/1980'), '');
    });

    it('highlights exact phrases, not negated or uncertain mentions', () => {
        const text = 'Family history: bowel cancer. Past polyps. No PR bleeding or diarrhoea. Possible abdominal pain.\nChief concern: Abdominal pain. Bleeding per rectum. DIARRHOEA.';
        assert.deepEqual(referralHighlights(text).map(({ start, end }) => text.slice(start, end)),
            ['Family history: bowel cancer', 'Past polyps', 'Abdominal pain', 'Bleeding per rectum', 'DIARRHOEA']);
        assert.deepEqual(referralHighlights('Rectal bleeding: denied. Family history negative for bowel cancer. Diarrhoea?'), []);
        assert.deepEqual(referralHighlights('PR bleeding and abdominal pain.'), [{start: 0,end: 11}, {start: 16,end: 30}]);
    });

    it('does not carry qualifiers into a separate line, bullet, or contrast', () => {
        const cases: [string, string[]][] = [
            ['No PR bleeding\nDiarrhoea for 6 weeks.', ['Diarrhoea']],
            ['Nil PR bleeding\r\nFather had bowel cancer.', ['Father had bowel cancer']],
            ['No polyps; PR bleeding.', ['PR bleeding']],
            ['No PR bleeding, but diarrhoea.', ['diarrhoea']],
            ['No PR bleeding or\ndiarrhoea.', []],
            ['No\nPR bleeding.', []],
            ['No PR bleeding or\n• Diarrhoea for 6 weeks.', ['Diarrhoea']],
            ['Abdominal pain.\n? PR bleeding', ['Abdominal pain']],
            ['Possible abdominal pain? PR bleeding.', ['PR bleeding']],
        ];
        for (const [text, expected] of cases) {
            assert.deepEqual(referralHighlights(text).map(({ start, end }) => text.slice(start, end)), expected, text);
        }
    });

    it('does not emphasise leading questions or trailing denials', () => {
        const cases = ['? PR bleeding', 'Symptoms: ? PR bleeding', '(? PR bleeding)', 'PR bleeding not present.',
            'PR bleeding: was not noted.', 'PR bleeding (not reported).', 'Diarrhoea: uncertain.', 'PR bleeding?'];
        for (const text of cases) assert.deepEqual(referralHighlights(text), [], text);
    });

});
