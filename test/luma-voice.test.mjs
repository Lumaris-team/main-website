import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
const { announcementFor, requestedSpeech, speakWithBrowser } = await import('../src/frontend/lib/luma-voice.js');

test('Luma announces an analysis only when the request looks long', () => {
  assert.equal(announcementFor('Quelle est ma moyenne ce trimestre ?'), 'Je vais analyser tes notes, un instant.');
  assert.equal(announcementFor('Quels sont ses devoirs pour demain ?', 'parent'), 'Je vais analyser les devoirs, un instant.');
  assert.equal(announcementFor('Compare la Révolution et l’Empire'), 'Je vais analyser ça, un instant.');
  for (const text of ['Bonjour Luma', 'Merci !', 'C’est quoi une fraction ?', 'Quelle heure est-il ?']) {
    assert.equal(announcementFor(text), '', text);
  }
});

test('a failed local voice is requested only once, then the browser speaks', async () => {
  let calls = 0;
  const request = async body => { calls++; assert.deepEqual(body, { text: 'Bonjour' }); throw new Error('unavailable'); };
  assert.equal(await requestedSpeech(request, 'Bonjour'), '');
  assert.equal(await requestedSpeech(request, 'Encore'), '');
  assert.equal(calls, 1);

  const spoken = [];
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.speechSynthesis = {
    getVoices: () => [{ name: 'Alex', lang: 'en-US' }, { name: 'Audrey', lang: 'fr-FR' }],
    speak(utterance) { spoken.push(utterance); queueMicrotask(() => utterance.onend()); },
    cancel() {},
  };
  await speakWithBrowser('Bonjour. Tu as deux devoirs.');
  assert.equal(spoken.map(item => item.text).join(''), 'Bonjour. Tu as deux devoirs.');
  assert.equal(spoken[0].voice.name, 'Audrey');
});
