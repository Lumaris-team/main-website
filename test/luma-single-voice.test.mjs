import { test } from 'node:test';
import assert from 'node:assert/strict';

const saved = new Map();
const played = [];
globalThis.window = {
  location: { origin: 'https://lumaris.test' },
  localStorage: { getItem: key => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
  Audio: class {
    paused = true;
    play() { played.push(this.src); queueMicrotask(() => this.onended?.()); return Promise.resolve(); }
    pause() {}
  },
  SpeechSynthesisUtterance: class { constructor() { throw new Error('the browser voice must stay silent'); } },
  speechSynthesis: { getVoices: () => [] },
};
const { announcementFor, playSpeech, prepareSpeech } = await import('../src/frontend/lib/luma-voice.js');

test('once Luma has her own voice, a failure stays silent instead of changing voice', async () => {
  const asked = [];
  const works = async body => { asked.push(body.text); return { audio: 'UklGRg==', mime: 'audio/wav' }; };
  assert.equal(await playSpeech(prepareSpeech(works, 'Tu as **15** en maths.')), true);
  assert.deepEqual(asked, ['Tu as 15 en maths.']);
  assert.equal(played.length, 1);
  const fails = async () => { throw new Error('quota'); };
  assert.equal(await playSpeech(prepareSpeech(fails, 'Et 12 en anglais.')), false);
  assert.equal(played.length, 1);
});

test('an announcement that arrives after the answer is not spoken', async () => {
  let started = false;
  const clip = prepareSpeech(async () => ({ audio: 'UklGRg==', mime: 'audio/wav' }), 'Un instant.');
  assert.equal(await playSpeech(clip, { isStale: () => true, onStart: () => { started = true; } }), false);
  assert.equal(started, false);
});

test('an order never triggers an analysis sentence', () => {
  assert.equal(announcementFor('Ajoute un devoir de maths'), '');
  assert.equal(announcementFor('Montre mon planning'), 'Je vais analyser ton planning, un instant.');
});
