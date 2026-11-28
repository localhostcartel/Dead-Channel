import {
  GEMINI_3_8_FLASH_LITE_TTS,
  GEMINI_3_8_FLASH_TTS,
} from '../shared/models.ts';
import type {
  Speaker,
  TtsRequest,
  TtsSuccessResponse,
  TtsVocalContext,
} from '../shared/types.ts';

export const PRIMARY_TTS_MODEL = GEMINI_3_8_FLASH_TTS;
export const FALLBACK_TTS_MODEL = GEMINI_3_8_FLASH_LITE_TTS;
export const TTS_TIMEOUT_MS = 7000;
export const TTS_MAX_OUTPUT_TOKENS = 4096;

const GEMINI_REST_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export const SPEAKER_VOICES: Record<Speaker, string> = {
  Overseer: 'Gacrux',
  System: 'Charon',
};

const LEADING_SPEAKER_LABEL_RE = /^(?:overseer|mara|system|runner)\s*[:\-—]\s*/i;
const LEADING_DIRECTION_PREFIX_RE =
  /^(?:say|speak|read|deliver)\s+(?:(?:in\s+(?:a|an)\s+|with\s+)[^:\n]{1,180}|(?:[a-z-]+\s+){1,4}(?:tone|voice|whisper|manner)|cheerfully|urgently|softly|quietly|coldly|calmly|nervously|breathlessly|flatly|ominously|wearily|gravely)\s*:\s*/i;
const LEADING_PAREN_DIRECTION_RE = /^\([^)\n]{1,100}\)\s*:?\s*/;
const BRACKET_DIRECTION_RE = /\[[^\]\n]{1,80}\]/g;
const ASTERISK_DIRECTION_RE = /\*[^*\n]{1,60}\*/g;
const ALLOWED_VOCAL_CUE_RE = /^<(sigh|short pause|gasp)>$/i;

/**
 * Strips speaker prefixes, leaked stage directions, and unsupported markup so
 * only verbatim spoken dialogue (plus restrained <sigh>, <short pause>, <gasp> cues)
 * reaches Gemini TTS.
 */
export function sanitizeTtsText(rawText: string): string {
  let text = rawText.trim();

  // Remove bracketed/asterisked stage directions anywhere in the line.
  text = text.replace(BRACKET_DIRECTION_RE, ' ').replace(ASTERISK_DIRECTION_RE, ' ');

  // Strip unknown angle-bracket tags while preserving supported inline vocal cues.
  text = text.replace(/<[^>\n]{1,40}>/g, (tag) => {
    const match = tag.match(ALLOWED_VOCAL_CUE_RE);
    return match ? `<${match[1].toLowerCase()}>` : ' ';
  });

  // Iteratively strip leading speaker labels, parenthetical cues, and "Say in..." prefixes.
  for (let i = 0; i < 4; i++) {
    const prev = text;
    text = text
      .trim()
      .replace(LEADING_SPEAKER_LABEL_RE, '')
      .replace(LEADING_PAREN_DIRECTION_RE, '')
      .replace(LEADING_DIRECTION_PREFIX_RE, '')
      .replace(/^[:\-—]+\s*/, '')
      .trim();
    if (text === prev) break;
  }

  return text
    .replace(/\s+([,.;!?—])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function buildVocalDirection(
  speaker: Speaker,
  tone = 'tense',
  vocalContext?: TtsVocalContext
): string {
  const cleanTone = tone.trim() || 'tense';
  if (speaker === 'System') {
    return `cold, flat, ominous automated radio telemetry voice (${cleanTone})`;
  }

  const threat = vocalContext?.threat;
  const trust = vocalContext?.trust;
  const battery = vocalContext?.battery;

  if (typeof threat === 'number' && threat >= 65) {
    return 'quiet, bone-chilling female whisper close to the mic, flat eerie stillness, tense and genuinely unnerved as if something is right outside';
  }
  if (typeof battery === 'number' && battery <= 25) {
    return 'shaky, urgent realistic female voice, slightly breathless and clipped, dropping all composure to keep you on the line before the signal dies';
  }
  if (typeof trust === 'number' && trust <= 35) {
    return 'cool, eerily calm female voice, detached and guarded, quiet unnerving edge that makes her motives hard to read';
  }
  if (typeof trust === 'number' && trust >= 65) {
    return 'soft, warm, low female voice, guard lowered, subtly affectionate and intimate with quiet late-night sincerity';
  }

  return 'natural, grounded female voice on a late-night radio, calm, slightly weathered and realistic, observant with understated warmth';
}

export interface GeminiTtsRestBody {
  contents: Array<{
    role: 'user';
    parts: Array<{
      text: string;
      speech_metadata: {
        style: string;
      };
    }>;
  }>;
  generationConfig: {
    responseModalities: ['AUDIO'];
    maxOutputTokens: number;
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: string;
        };
      };
    };
  };
}

/**
 * Builds the direct v1beta REST payload for Gemini 3.8 TTS models so style
 * cues live strictly in `part.speech_metadata.style` and never leak into `part.text`.
 */
export function buildTtsRequestBody(params: {
  text: string;
  style: string;
  voiceName: string;
}): GeminiTtsRestBody {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: params.text,
            speech_metadata: {
              style: params.style,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseModalities: ['AUDIO'],
      maxOutputTokens: TTS_MAX_OUTPUT_TOKENS,
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: params.voiceName,
          },
        },
      },
    },
  };
}

/**
 * Wraps raw PCM16 (audio/L16 or audio/pcm) from Gemini TTS into a playable RIFF/WAV buffer.
 */
export function ensurePlayableAudio(
  base64Data: string,
  mimeType: string
): { audioBase64: string; mimeType: string } {
  const lower = mimeType.toLowerCase();
  if (!lower.includes('pcm') && !lower.includes('l16')) {
    return { audioBase64: base64Data, mimeType };
  }

  const rateMatch = lower.match(/rate=(\d+)/);
  const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
  const pcmBuffer = Buffer.from(base64Data, 'base64');

  const header = Buffer.alloc(44);
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  header.writeUInt16LE(1, 20); // AudioFormat (1 = PCM)
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);

  const wavBuffer = Buffer.concat([header, pcmBuffer]);
  return {
    audioBase64: wavBuffer.toString('base64'),
    mimeType: 'audio/wav',
  };
}

export function isRetryableTtsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return true;
  const e = err as { status?: number; code?: number; message?: string };
  const status = e.status ?? e.code;
  if (status === 429 || status === 503 || status === 500 || status === 504) {
    return true;
  }
  const msg = String(e.message ?? err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('unavailable') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overloaded') ||
    msg.includes('not found')
  );
}

export type TtsModelCaller = (params: {
  model: string;
  text: string;
  style: string;
  voiceName: string;
  signal: AbortSignal;
}) => Promise<{ data: string; mimeType: string }>;

/**
 * Calls Gemini v1beta REST `generateContent` directly because `@google/genai`
 * strips `speechMetadata` / `speech_metadata` from Part and GenerateContentConfig.
 */
export function createGeminiTtsCaller(
  apiKey: string,
  fetchImpl: typeof fetch = fetch
): TtsModelCaller {
  return async ({ model, text, style, voiceName, signal }) => {
    const url = `${GEMINI_REST_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`;
    const body = buildTtsRequestBody({ text, style, voiceName });

    const resp = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal,
    });

    if (!resp.ok) {
      const errorText = await resp.text().catch(() => '');
      const err = new Error(
        `Gemini TTS REST ${resp.status} (${model}): ${errorText.slice(0, 300) || resp.statusText}`
      ) as Error & { status: number };
      err.status = resp.status;
      throw err;
    }

    const json = (await resp.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { data?: string; mimeType?: string };
          }>;
        };
      }>;
    };

    const parts = json.candidates?.[0]?.content?.parts ?? [];
    for (const part of parts) {
      if (part.inlineData?.data) {
        return {
          data: part.inlineData.data,
          mimeType: part.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000',
        };
      }
    }
    throw new Error(`No audio inlineData returned by ${model}`);
  };
}

async function callWithTimeout(
  caller: TtsModelCaller,
  model: string,
  text: string,
  style: string,
  voiceName: string,
  timeoutMs: number
): Promise<{ data: string; mimeType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => reject(new Error(`TTS timeout after ${timeoutMs}ms`)),
        { once: true }
      );
    });

    return await Promise.race([
      caller({ model, text, style, voiceName, signal: controller.signal }),
      timeoutPromise,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function generateSpeechAudio(
  req: TtsRequest,
  caller: TtsModelCaller,
  timeoutMs = TTS_TIMEOUT_MS
): Promise<TtsSuccessResponse> {
  const voiceName = SPEAKER_VOICES[req.speaker];
  const cleanText = sanitizeTtsText(req.text);
  if (!cleanText) {
    const err = new Error('TTS text is empty after sanitization') as Error & {
      status: number;
    };
    err.status = 400;
    throw err;
  }

  const style = buildVocalDirection(req.speaker, req.tone, req.vocal_context);

  try {
    const raw = await callWithTimeout(
      caller,
      PRIMARY_TTS_MODEL,
      cleanText,
      style,
      voiceName,
      timeoutMs
    );
    const playable = ensurePlayableAudio(raw.data, raw.mimeType);
    return {
      ...playable,
      voice: voiceName,
      model: PRIMARY_TTS_MODEL,
    };
  } catch (primaryErr) {
    if (!isRetryableTtsError(primaryErr)) {
      throw primaryErr;
    }

    const rawFallback = await callWithTimeout(
      caller,
      FALLBACK_TTS_MODEL,
      cleanText,
      style,
      voiceName,
      timeoutMs
    );
    const playableFallback = ensurePlayableAudio(
      rawFallback.data,
      rawFallback.mimeType
    );
    return {
      ...playableFallback,
      voice: voiceName,
      model: FALLBACK_TTS_MODEL,
    };
  }
}
