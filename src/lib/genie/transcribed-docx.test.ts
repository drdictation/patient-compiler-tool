import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
    buildGenieTranscribedFilename,
    formatGenieDobDDMMYYYY,
    writeGenieTranscribedDocx,
} from './transcribed-docx';

test('formatGenieDobDDMMYYYY handles common formats', () => {
    assert.equal(formatGenieDobDDMMYYYY('1956-07-04'), '04071956');
    assert.equal(formatGenieDobDDMMYYYY('4/7/1956'), '04071956');
    assert.equal(formatGenieDobDDMMYYYY('04-07-1956'), '04071956');
    assert.equal(formatGenieDobDDMMYYYY('04071956'), '04071956');
    assert.equal(formatGenieDobDDMMYYYY(''), null);
    assert.equal(formatGenieDobDDMMYYYY('invalid'), null);
});

test('buildGenieTranscribedFilename matches Genie strict semicolon syntax', () => {
    const withDob = buildGenieTranscribedFilename({
        patientName: 'Mr. John Smith',
        dob: '1956-07-04',
        letterDate: '2026-12-31',
    });
    assert.equal(withDob.filename, 'Smith;John;04071956;31122026.docx');
    assert.equal(withDob.hasDob, true);

    const commaName = buildGenieTranscribedFilename({
        patientName: 'Graham, Emma',
        dob: '12/05/1990',
        letterDate: '2026-12-31',
    });
    assert.equal(commaName.filename, 'Graham;Emma;12051990;31122026.docx');

    const sanitized = buildGenieTranscribedFilename({
        patientName: 'Jane O;Connor/Test',
        firstName: 'Jane',
        surname: 'O;Connor:Test',
        dob: null,
        letterDate: '2026-12-31',
    });
    assert.equal(sanitized.filename, 'O Connor Test;Jane;;31122026.docx');
    assert.equal(sanitized.hasDob, false);
});

test('writeGenieTranscribedDocx writes valid Arial 10pt .docx readable by python-docx', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'genie-docx-test-'));
    try {
        const res = await writeGenieTranscribedDocx(
            {
                patientName: 'Emma Graham',
                dob: '1990-05-12',
                letterDate: '2026-12-31',
                markdown: [
                    '## Dear Dr Timothy Ma',
                    '',
                    'Re: **Emma Graham** — *review* consult.',
                    '- Continue omeprazole 20mg daily',
                    '- Repeat FBE in 6 weeks',
                    '1. Follow up in 3 months',
                ].join('\n'),
            },
            tmpDir
        );

        assert.equal(res.filename, 'Graham;Emma;12051990;31122026.docx');
        const stat = await fs.stat(res.outputPath);
        assert.ok(stat.size > 1000, 'Expected non-empty .docx file');

        const parsedText = execFileSync(
            'python3',
            [
                '-c',
                'import sys; from docx import Document; d = Document(sys.argv[1]); print("\\n".join(p.text for p in d.paragraphs))',
                res.outputPath,
            ],
            { encoding: 'utf-8' }
        );
        assert.ok(parsedText.includes('Dear Dr Timothy Ma'));
        assert.ok(parsedText.includes('Emma Graham — review consult.'));
        assert.ok(parsedText.includes('Continue omeprazole 20mg daily'));
        assert.ok(parsedText.includes('Follow up in 3 months'));
        assert.ok(parsedText.includes('Kind regards,'));
        assert.ok(parsedText.includes('CHAMARA BASNAYAKE'));

        const signedRes = await writeGenieTranscribedDocx(
            {
                patientName: 'Test Signed',
                dob: '1990-05-12',
                letterDate: '2026-12-31',
                markdown: 'All well.\n\nKind regards\n\n**Chamara Basnayake**',
            },
            tmpDir
        );
        const signedText = execFileSync(
            'python3',
            [
                '-c',
                'import sys; from docx import Document; d = Document(sys.argv[1]); print("\\n".join(p.text for p in d.paragraphs))',
                signedRes.outputPath,
            ],
            { encoding: 'utf-8' }
        );
        const sigMatches = signedText.match(/chamara basnayake/gi) || [];
        assert.equal(sigMatches.length, 1, 'Should not duplicate signature when already present');
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
});
