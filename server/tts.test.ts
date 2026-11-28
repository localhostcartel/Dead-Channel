import test from 'node:test';
import assert from 'node:assert/strict';
import { isValidAudioTurnRequest, isValidTtsRequest } from '../shared/schema.ts';
import {
  RadioAudioEngine,
  sanitizeSpeechFallbackText,
  selectEnglishFemaleVoice,
} from '../src/audio/radioAudioEngine.ts';
import {
  FALLBACK_TTS_MODEL,
  PRIMARY_TTS_MODEL,
  TTS_MAX_OUTPUT_TOKENS,
  buildTtsRequestBody,
  buildVocalDirection,
  createGeminiTtsCaller,
  ensurePlayableAudio,
  generateSpeechAudio,
  sanitizeTtsText,
  type TtsModelCaller,
} from './tts.ts';

test('isValidTtsRequest & isValidAudioTurnRequest validate payloads', () => {
  assert.equal(
    isValidTtsRequest({ text: 'Stay low, Runner.', speaker: 'Overseer', tone: 'urgent' }),
    true
  );
  assert.equal(isValidTtsRequest({ text: '', speaker: 'Overseer' }), false);
  assert.equal(isValidTtsRequest({ text: 'Ping', speaker: 'Unknown' }), false);

  assert.equal(
    isValidAudioTurnRequest({
      state: {
        turn: 0,
        act: 1,
        location: 'Sector 04 — Lookout Ridge',
        stats: { scrap: 20, rations: 65, battery: 78, trust: 45, threat: 22 },
        inventory: ['Handheld Transceiver'],
        memory_facts: [],
        scene_mood: 'tense',
      },
      last_summary: 'Start',
      audio: { data: 'AAAA', mimeType: 'audio/webm' },
    }),
    true
  );
  assert.equal(
    isValidAudioTurnRequest({
      state: {
        turn: 0,
        act: 1,
        location: 'Sector 04 — Lookout Ridge',
        stats: { scrap: 20, rations: 65, battery: 78, trust: 45, threat: 22 },
        inventory: [],
        memory_facts: [],
        scene_mood: 'tense',
      },
      last_summary: 'Start',
      audio: { data: 'AAAA', mimeType: 'text/plain' },
    }),
    false
  );
});

test('generateSpeechAudio selects Gacrux for Overseer and Charon for System with zero style leak in text', async () => {
  const seen: Array<{ model: string; voiceName: string; text: string; style: string }> = [];
  const caller: TtsModelCaller = async ({ model, voiceName, text, style }) => {
    seen.push({ model, voiceName, text, style });
    return {
      data: Buffer.from([1, 2, 3, 4]).toString('base64'),
      mimeType: 'audio/wav',
    };
  };

  const overseerRes = await generateSpeechAudio(
    { text: '<sigh> Copy, Runner.', speaker: 'Overseer', tone: 'tense' },
    caller
  );
  assert.equal(overseerRes.voice, 'Gacrux');
  assert.equal(overseerRes.model, PRIMARY_TTS_MODEL);

  const systemRes = await generateSpeechAudio(
    { text: 'Battery 40%.', speaker: 'System', tone: 'cold' },
    caller
  );
  assert.equal(systemRes.voice, 'Charon');
  assert.equal(systemRes.model, PRIMARY_TTS_MODEL);
  assert.equal(seen.length, 2);
  assert.equal(seen[0].voiceName, 'Gacrux');
  assert.equal(seen[0].text, '<sigh> Copy, Runner.');
  assert.doesNotMatch(seen[0].text, /Say in/i);
  assert.match(seen[0].style, /natural, grounded female voice/i);
  assert.equal(seen[1].voiceName, 'Charon');
  assert.equal(seen[1].text, 'Battery 40%.');
});

test('buildTtsRequestBody and createGeminiTtsCaller send speech_metadata.style and cap maxOutputTokens', async () => {
  const payload = buildTtsRequestBody({
    text: '<short pause> Stay off the ridge.',
    style: 'hushed, urgent whisper',
    voiceName: 'Gacrux',
  });

  assert.equal(payload.contents[0].parts[0].text, '<short pause> Stay off the ridge.');
  assert.deepEqual(payload.contents[0].parts[0].speech_metadata, {
    style: 'hushed, urgent whisper',
  });
  assert.equal(payload.generationConfig.maxOutputTokens, TTS_MAX_OUTPUT_TOKENS);
  assert.equal(payload.generationConfig.maxOutputTokens, 4096);
  assert.deepEqual(payload.generationConfig.responseModalities, ['AUDIO']);
  assert.equal(
    payload.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    'Gacrux'
  );

  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody = '';
  const fakeFetch: typeof fetch = async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    capturedBody = String(init?.body ?? '');
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    data: Buffer.from([1, 2, 3, 4]).toString('base64'),
                    mimeType: 'audio/L16;codec=pcm;rate=24000',
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const caller = createGeminiTtsCaller('test-key', fakeFetch);
  const res = await generateSpeechAudio(
    {
      text: 'Overseer: Say in a cold voice: [whispering] Hold position.',
      speaker: 'Overseer',
      tone: 'guarded',
      vocal_context: { trust: 20 },
    },
    caller
  );

  assert.equal(
    capturedUrl,
    `https://generativelanguage.googleapis.com/v1beta/models/${PRIMARY_TTS_MODEL}:generateContent`
  );
  assert.equal(capturedHeaders['x-goog-api-key'], 'test-key');
  const parsedBody = JSON.parse(capturedBody);
  assert.equal(parsedBody.contents[0].parts[0].text, 'Hold position.');
  assert.match(parsedBody.contents[0].parts[0].speech_metadata.style, /cool, eerily calm female voice/);
  assert.equal(parsedBody.generationConfig.maxOutputTokens, 4096);
  assert.equal(res.voice, 'Gacrux');
  assert.equal(res.mimeType, 'audio/wav');
});

test('sanitizeTtsText strips speaker labels and accidental stage directions while keeping valid cues', () => {
  assert.equal(sanitizeTtsText('Overseer: Stay low, Runner.'), 'Stay low, Runner.');
  assert.equal(sanitizeTtsText('Mara: Stay low.'), 'Stay low.');
  assert.equal(sanitizeTtsText('System: Battery 18%.'), 'Battery 18%.');
  assert.equal(
    sanitizeTtsText(
      'Overseer: Say in a hushed, urgent whisper: [whispering] *kssshh* <sigh> Stay down... <short pause> don’t move.'
    ),
    '<sigh> Stay down... <short pause> don’t move.'
  );
  assert.equal(
    sanitizeTtsText('(tense, out of breath): <gasp> Behind you!'),
    '<gasp> Behind you!'
  );
  assert.equal(
    sanitizeTtsText('Say again, Runner? Did you hear that?'),
    'Say again, Runner? Did you hear that?'
  );
  assert.equal(sanitizeTtsText('[whispering] *kssshh*'), '');
});

test('generateSpeechAudio rejects empty text after sanitization without invoking fallback', async () => {
  let called = 0;
  const caller: TtsModelCaller = async () => {
    called++;
    return { data: '', mimeType: 'audio/wav' };
  };

  await assert.rejects(
    () =>
      generateSpeechAudio(
        { text: 'Overseer: [whispering] *kssshh*', speaker: 'Overseer' },
        caller
      ),
    /empty after sanitization/
  );
  assert.equal(called, 0);
});

test('generateSpeechAudio falls back to gemini-3.8-flash-lite-tts on 429/503', async () => {
  const modelsTried: string[] = [];
  const caller: TtsModelCaller = async ({ model }) => {
    modelsTried.push(model);
    if (model === PRIMARY_TTS_MODEL) {
      const err = new Error('Resource exhausted') as Error & { status: number };
      err.status = 429;
      throw err;
    }
    return {
      data: Buffer.from([10, 20, 30, 40]).toString('base64'),
      mimeType: 'audio/mp3',
    };
  };

  const res = await generateSpeechAudio(
    { text: 'Stalkers ahead.', speaker: 'Overseer', tone: 'urgent' },
    caller
  );
  assert.deepEqual(modelsTried, [PRIMARY_TTS_MODEL, FALLBACK_TTS_MODEL]);
  assert.equal(res.model, FALLBACK_TTS_MODEL);
  assert.equal(res.mimeType, 'audio/mp3');
});

test('generateSpeechAudio falls back to lite TTS on timeout and rejects when both fail', async () => {
  const modelsTried: string[] = [];
  const caller: TtsModelCaller = async ({ model, signal }) => {
    modelsTried.push(model);
    if (model === PRIMARY_TTS_MODEL) {
      return await new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true,
        });
      });
    }
    const err = new Error('Service unavailable') as Error & { status: number };
    err.status = 503;
    throw err;
  };

  await assert.rejects(
    () =>
      generateSpeechAudio(
        { text: 'Signal fading.', speaker: 'System', tone: 'static' },
        caller,
        25
      ),
    /Service unavailable/
  );
  assert.deepEqual(modelsTried, [PRIMARY_TTS_MODEL, FALLBACK_TTS_MODEL]);
});

test('ensurePlayableAudio wraps raw PCM L16 into RIFF/WAV header', () => {
  const pcm = Buffer.from([0x00, 0x10, 0xff, 0x7f]).toString('base64');
  const wrapped = ensurePlayableAudio(pcm, 'audio/L16;codec=pcm;rate=24000');
  assert.equal(wrapped.mimeType, 'audio/wav');
  const buf = Buffer.from(wrapped.audioBase64, 'base64');
  assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(buf.length, 48);
});

test('buildVocalDirection adapts acting style to hidden threat, battery, and trust', () => {
  const highThreat = buildVocalDirection('Overseer', 'urgent', {
    threat: 72,
    trust: 20,
    battery: 15,
  });
  assert.match(highThreat, /bone-chilling female whisper/);

  const lowBattery = buildVocalDirection('Overseer', 'clipped', {
    threat: 30,
    trust: 20,
    battery: 18,
  });
  assert.match(lowBattery, /shaky, urgent realistic female voice/);

  const lowTrust = buildVocalDirection('Overseer', 'guarded', {
    threat: 20,
    trust: 28,
    battery: 65,
  });
  assert.match(lowTrust, /cool, eerily calm female voice/);

  const highTrust = buildVocalDirection('Overseer', 'warm', {
    threat: 20,
    trust: 75,
    battery: 70,
  });
  assert.match(highTrust, /subtly affectionate and intimate/);

  const defaultOverseer = buildVocalDirection('Overseer', 'steady', {
    threat: 20,
    trust: 50,
    battery: 80,
  });
  assert.match(defaultOverseer, /natural, grounded female voice/);
});

test('isValidTtsRequest validates optional vocal_context', () => {
  assert.equal(
    isValidTtsRequest({
      text: '<gasp> Watch out.',
      speaker: 'Overseer',
      tone: 'urgent',
      vocal_context: { mood: 'danger', threat: 75, trust: 50, battery: 40 },
    }),
    true
  );
  assert.equal(
    isValidTtsRequest({
      text: 'Test',
      speaker: 'Overseer',
      vocal_context: { threat: 'high' },
    }),
    false
  );
});

test('Web Speech fallback selects natural English female voice at pitch 1.0, rate 0.94 with zero stage-direction leak', async () => {
  assert.equal(
    sanitizeSpeechFallbackText(
      'Overseer: Say in a hushed voice: [whispering] *kssshh* <sigh> Stay down... <short pause> hold.'
    ),
    'Stay down... hold.'
  );

  const voices = [
    { name: 'Microsoft David - English (United States)', lang: 'en-US', localService: true },
    { name: 'Google Deutsch', lang: 'de-DE', localService: false },
    { name: 'Microsoft Aria Online (Natural) - English (United States)', lang: 'en-US', localService: false },
  ];
  const chosen = selectEnglishFemaleVoice(voices);
  assert.equal(chosen?.name, 'Microsoft Aria Online (Natural) - English (United States)');

  const spoken: Array<{
    text: string;
    pitch: number;
    rate: number;
    voiceName?: string;
    lang: string;
  }> = [];

  class FakeUtterance {
    text: string;
    pitch = 1;
    rate = 1;
    volume = 1;
    lang = '';
    voice: { name: string; lang: string } | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) {
      this.text = text;
    }
  }

  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevUtterance = (globalThis as { SpeechSynthesisUtterance?: unknown })
    .SpeechSynthesisUtterance;

  try {
    (globalThis as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      FakeUtterance;
    (globalThis as { window: unknown }).window = {
      setTimeout,
      clearTimeout,
      speechSynthesis: {
        getVoices: () => voices,
        cancel: () => {},
        speak: (u: FakeUtterance) => {
          spoken.push({
            text: u.text,
            pitch: u.pitch,
            rate: u.rate,
            voiceName: u.voice?.name,
            lang: u.lang,
          });
          u.onend?.();
        },
      },
    };

    const engine = new RadioAudioEngine();
    await (
      engine as unknown as {
        playWebSpeech: (beat: {
          speaker: 'Overseer' | 'System';
          tone: string;
          text: string;
        }) => Promise<void>;
      }
    ).playWebSpeech({
      speaker: 'Overseer',
      tone: 'tense',
      text: 'Overseer: Say in a tense whisper: [whispering] <sigh> Keep moving.',
    });

    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].text, 'Keep moving.');
    assert.equal(spoken[0].pitch, 1.0);
    assert.equal(spoken[0].rate, 0.94);
    assert.equal(
      spoken[0].voiceName,
      'Microsoft Aria Online (Natural) - English (United States)'
    );
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window: unknown }).window = prevWindow;
    }
    if (prevUtterance === undefined) {
      delete (globalThis as { SpeechSynthesisUtterance?: unknown })
        .SpeechSynthesisUtterance;
    } else {
      (globalThis as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
        prevUtterance;
    }
  }
});
