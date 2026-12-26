import test from 'node:test';
import assert from 'node:assert/strict';
import {
    stripAndParsePromises,
    mapPromiseCategoryToTaskCategory,
} from './promises';
import { detectSuggestedHandoutSlugs, DEFAULT_HANDOUTS } from '../handouts';

test('stripAndParsePromises strips footer cleanly and parses valid JSON', () => {
    const raw = `**Interval History**\n* Stable.\n\n**Plan**\n1. Start nortriptyline 10 mg nightly.\n\n<!-- POST_CALL_PROMISES_JSON\n[\n  {"description": "Send e-script for nortriptyline 10 mg", "category": "script", "quote": "I'll send the script to your phone"},\n  {"description": "Email compounded rifaximin pharmacy info", "category": "email_patient"},\n  {"description": "Book 3-year colonoscopy recall", "category": "recall"}\n]\nPOST_CALL_PROMISES_JSON -->`;

    const { cleanNote, promises } = stripAndParsePromises(raw);
    assert.ok(!cleanNote.includes('POST_CALL_PROMISES_JSON'));
    assert.ok(!cleanNote.includes('<!--'));
    assert.ok(cleanNote.endsWith('1. Start nortriptyline 10 mg nightly.'));
    assert.equal(promises.length, 3);
    assert.equal(promises[0].description, 'Send e-script for nortriptyline 10 mg');
    assert.equal(promises[0].category, 'script');
    assert.equal(promises[0].quote, "I'll send the script to your phone");
    assert.equal(mapPromiseCategoryToTaskCategory(promises[0].category), 'clinical');
    assert.equal(mapPromiseCategoryToTaskCategory(promises[1].category), 'administrative');
    assert.equal(mapPromiseCategoryToTaskCategory(promises[2].category), 'follow_up');
});

test('stripAndParsePromises handles fenced JSON and deduplicates entries', () => {
    const raw = `Note body.\n\n<!-- POST_CALL_PROMISES_JSON\n\`\`\`json\n[\n  {"description": "Send blood test form", "category": "test_form"},\n  {"description": "send   blood test form", "category": "test_form"},\n  {"description": "Write GP letter", "category": "referral"}\n]\n\`\`\`\nPOST_CALL_PROMISES_JSON -->`;

    const { cleanNote, promises } = stripAndParsePromises(raw);
    assert.equal(cleanNote, 'Note body.');
    assert.equal(promises.length, 2);
});

test('stripAndParsePromises handles malformed JSON, unclosed marker, empty array, and no marker', () => {
    const malformed = `Clean body.\n<!-- POST_CALL_PROMISES_JSON\n{broken json}\nPOST_CALL_PROMISES_JSON -->`;
    const r1 = stripAndParsePromises(malformed);
    assert.equal(r1.cleanNote, 'Clean body.');
    assert.deepEqual(r1.promises, []);

    const unclosed = `Clean body.\n<!-- POST_CALL_PROMISES_JSON\n[{"description": "Cut off`;
    const r2 = stripAndParsePromises(unclosed);
    assert.equal(r2.cleanNote, 'Clean body.');
    assert.deepEqual(r2.promises, []);

    const empty = `Clean body.\n<!-- POST_CALL_PROMISES_JSON\n[]\nPOST_CALL_PROMISES_JSON -->`;
    const r3 = stripAndParsePromises(empty);
    assert.equal(r3.cleanNote, 'Clean body.');
    assert.deepEqual(r3.promises, []);

    const none = `Just a normal note.`;
    const r4 = stripAndParsePromises(none);
    assert.equal(r4.cleanNote, 'Just a normal note.');
    assert.deepEqual(r4.promises, []);
});

test('detectSuggestedHandoutSlugs matches all 9 GI handouts including phonetic variants', () => {
    assert.equal(DEFAULT_HANDOUTS.length, 9);
    assert.deepEqual(detectSuggestedHandoutSlugs('Started Nortriptyline 5mg at night.'), ['nortriptyline']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Continue amitriptyline 10mg.'), ['amitriptyline']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Consider mirtazapine for nausea.'), ['mirtazapine']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Already on fluoxetine; trial duloxetine.'), ['duloxetine-ssris']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Biopsy positive for Helicobacter pylori.'), ['h-pylori']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Compounded rifaximin course for bloating.'), ['rifaximin']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Try PHGG or Metamucil and two kiwi fruit daily.'), ['fibre-kiwifruit']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Discussed Joveza for EoE.'), ['jorveza']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Mix budesonide oral slurry with Splenda.'), ['budesonide-slurry']);
    assert.deepEqual(detectSuggestedHandoutSlugs('Routine polyp recall in 5 years, feeling well.'), []);
});
