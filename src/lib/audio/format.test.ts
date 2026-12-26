import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getAudioFileExtension } from './format';

describe('getAudioFileExtension', () => {
    it('maps mp4 and iOS codec strings to m4a', () => {
        assert.equal(getAudioFileExtension('audio/mp4'), 'm4a');
        assert.equal(getAudioFileExtension('audio/mp4;codecs=mp4a.40.2'), 'm4a');
        assert.equal(getAudioFileExtension('audio/m4a'), 'm4a');
        assert.equal(getAudioFileExtension('audio/x-m4a'), 'm4a');
        assert.equal(getAudioFileExtension('audio/aac'), 'm4a');
    });

    it('maps webm and opus codec strings to webm', () => {
        assert.equal(getAudioFileExtension('audio/webm;codecs=opus'), 'webm');
        assert.equal(getAudioFileExtension('audio/webm'), 'webm');
    });

    it('maps ogg and wav correctly', () => {
        assert.equal(getAudioFileExtension('audio/ogg'), 'ogg');
        assert.equal(getAudioFileExtension('audio/ogg;codecs=opus'), 'ogg');
        assert.equal(getAudioFileExtension('audio/wav'), 'wav');
    });

    it('defaults empty or unknown MIME types to webm', () => {
        assert.equal(getAudioFileExtension(''), 'webm');
        assert.equal(getAudioFileExtension(undefined), 'webm');
        assert.equal(getAudioFileExtension('application/octet-stream'), 'webm');
    });
});
