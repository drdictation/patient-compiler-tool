import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { markdownToGenieHtmlAndPlain } from './letter-format';
import {
    deleteGenieQueueItem,
    enqueueGenieLetter,
    listGenieQueue,
    markGenieQueueItemSent,
} from './outgoing-queue';

test('markdownToGenieHtmlAndPlain produces Arial 10pt HTML and matching plain text', () => {
    const md = [
        '## Plan',
        '',
        'Continue **omeprazole 20mg** daily and *review* in 6 weeks.',
        '- Repeat FBE',
        '- Book gastroscopy',
        '1. First step',
        '2. Second step',
    ].join('\n');

    const { html, plain } = markdownToGenieHtmlAndPlain(md);
    assert.ok(html.includes('font-family: Arial, sans-serif; font-size: 10pt;'));
    assert.ok(html.includes('<strong style="font-family: Arial, sans-serif; font-size: 10pt; font-weight: bold;">omeprazole 20mg</strong>'));
    assert.ok(html.includes('<em>review</em>'));
    assert.ok(html.includes('<ul '));
    assert.ok(html.includes('<li '));
    assert.ok(html.includes('<ol '));
    assert.ok(plain.includes('Plan'));
    assert.ok(plain.includes('• Repeat FBE'));
    assert.ok(plain.includes('1. First step'));
    assert.ok(!plain.includes('**'));
});

test('outgoing-queue enqueue, list, markSent, and delete lifecycle', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'genie-outbox-test-'));
    try {
        const first = await enqueueGenieLetter(
            {
                patientId: 'p1',
                patientName: 'Ms. Jane Smith',
                dob: '1980-05-12',
                urn: '12345',
                medicareNumber: '1234567890',
                referringDoctor: 'Dr Robin Wong',
                gpEdi: 'robinwng',
                gpMatchedInfo: 'East Melbourne Medical',
                encounterId: 'e1',
                encounterDate: '2026-12-31',
                artifactType: 'REFERRER_LETTER',
                title: 'Referrer Letter (2026-12-31)',
                html: '<div><p>Hello</p></div>',
                plain: 'Hello',
            },
            tmpDir
        );

        assert.equal(first.surname, 'Smith');
        assert.equal(first.status, 'pending');
        assert.equal(first.gpEdi, 'robinwng');

        const second = await enqueueGenieLetter(
            {
                patientId: 'p2',
                patientName: 'John Doe',
                dob: null,
                urn: null,
                medicareNumber: null,
                referringDoctor: null,
                gpEdi: null,
                gpMatchedInfo: null,
                encounterId: 'e2',
                encounterDate: null,
                artifactType: 'REFERRAL_LETTER',
                title: 'Referral Letter',
                html: '<div><p>World</p></div>',
                plain: 'World',
            },
            tmpDir
        );

        const initial = await listGenieQueue(tmpDir);
        assert.equal(initial.pending.length, 2);
        assert.equal(initial.pending[0].id, first.id);
        assert.equal(initial.sent.length, 0);

        const sentItem = await markGenieQueueItemSent(first.id, tmpDir);
        assert.ok(sentItem);
        assert.equal(sentItem.status, 'sent');
        assert.ok(sentItem.sentAt);

        const afterSent = await listGenieQueue(tmpDir);
        assert.equal(afterSent.pending.length, 1);
        assert.equal(afterSent.pending[0].id, second.id);
        assert.equal(afterSent.sent.length, 1);
        assert.equal(afterSent.sent[0].id, first.id);

        const deleted = await deleteGenieQueueItem(second.id, tmpDir);
        assert.equal(deleted, true);

        const afterDelete = await listGenieQueue(tmpDir);
        assert.equal(afterDelete.pending.length, 0);
        assert.equal(afterDelete.sent.length, 1);
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
});

test('deleteGenieQueueItem rejects path traversal ids', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'genie-outbox-test-'));
    try {
        await assert.rejects(() => deleteGenieQueueItem('../secret', tmpDir));
        await assert.rejects(() => deleteGenieQueueItem('a/b', tmpDir));
    } finally {
        await fs.rm(tmpDir, { recursive: true, force: true });
    }
});
