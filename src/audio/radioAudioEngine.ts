import { stripVocalTags } from '../../shared/schema.ts';
import type {
  RadioBeat,
  SceneMood,
  TtsSuccessResponse,
  TtsVocalContext,
} from '../../shared/types.ts';

export interface ActiveBeatPointer {
  entryId: string;
  beatIndex: number;
}

interface QueuedBeat {
  entryId: string;
  beatIndex: number;
  beat: RadioBeat;
  useCloudTts: boolean;
  vocalContext?: TtsVocalContext;
}

const AMBIENT_NORMAL_GAIN = 0.3;
const AMBIENT_DUCKED_GAIN = 0.1;

export interface SpeechVoiceCandidate {
  name: string;
  lang: string;
  default?: boolean;
  localService?: boolean;
}

const LEADING_SPEAKER_LABEL_RE = /^(?:overseer|system|runner)\s*[:\-—]\s*/i;
const LEADING_DIRECTION_PREFIX_RE =
  /^(?:say|speak|read|deliver)\s+(?:(?:in\s+(?:a|an)\s+|with\s+)[^:\n]{1,180}|(?:[a-z-]+\s+){1,4}(?:tone|voice|whisper|manner)|cheerfully|urgently|softly|quietly|coldly|calmly|nervously|breathlessly|flatly|ominously|wearily|gravely)\s*:\s*/i;
const LEADING_PAREN_DIRECTION_RE = /^\([^)\n]{1,100}\)\s*:?\s*/;
const BRACKET_DIRECTION_RE = /\[[^\]\n]{1,80}\]/g;
const ASTERISK_DIRECTION_RE = /\*[^*\n]{1,60}\*/g;

const FEMALE_VOICE_NAME_RE =
  /\b(?:aria|jenny|sara|samantha|victoria|karen|moira|tessa|fiona|libby|sonia|natasha|ava|allison|susan|zira|hazel|eva|clara|emma|olivia|michelle|nancy|amy|joanna|kendra|kimberly|salli|ivy|female|woman)\b|google us english|google uk english female/i;
const MALE_VOICE_NAME_RE =
  /\b(?:david|mark|george|daniel|alex|fred|rishi|aaron|guy|ryan|andrew|brian|christopher|eric|roger|steffan|thomas|oliver|matthew|joey|justin|male)\b|google uk english male/i;
const NATURAL_VOICE_HINT_RE = /\b(?:natural|neural|online|enhanced|premium)\b|google/i;

/**
 * Strips speaker labels, stage-direction prefixes, bracketed/asterisk cues, and
 * inline TTS vocal tags so Web Speech fallback reads only clean spoken dialogue.
 */
export function sanitizeSpeechFallbackText(rawText: string): string {
  let text = rawText
    .replace(BRACKET_DIRECTION_RE, ' ')
    .replace(ASTERISK_DIRECTION_RE, ' ');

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

  return stripVocalTags(text);
}

/**
 * Selects a natural English female voice for Overseer Web Speech fallback.
 */
export function selectEnglishFemaleVoice<T extends SpeechVoiceCandidate>(
  voices: readonly T[]
): T | null {
  const englishVoices = voices.filter((v) => /^en(?:[-_]|$)/i.test(v.lang));
  if (englishVoices.length === 0) return null;

  let best: T | null = null;
  let bestScore = -Infinity;

  for (const voice of englishVoices) {
    let score = 0;
    const name = voice.name;
    const isFemale = FEMALE_VOICE_NAME_RE.test(name);
    const isMale = MALE_VOICE_NAME_RE.test(name);

    if (isFemale) score += 50;
    if (isMale) score -= 50;
    if (NATURAL_VOICE_HINT_RE.test(name)) score += 15;
    if (/^en[-_]US$/i.test(voice.lang)) score += 6;
    else if (/^en[-_]GB$/i.test(voice.lang)) score += 4;
    if (voice.localService === false) score += 2;

    if (score > bestScore) {
      bestScore = score;
      best = voice;
    }
  }

  return bestScore >= 0 ? best : null;
}

function makeSoftClipCurve(amount = 18): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export class RadioAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private voiceBusInput: GainNode | null = null;
  private ambientGain: GainNode | null = null;

  private ambientMood: SceneMood = 'tense';
  private ambientSource: AudioNode | null = null;
  private ambientLfo: OscillatorNode | null = null;
  private ambientFilter: BiquadFilterNode | null = null;
  private customAmbientBuffers = new Map<string, AudioBuffer | null>();
  private ambientStarted = false;

  private muted = false;
  private queue: QueuedBeat[] = [];
  private playing = false;
  private activeSource: AudioBufferSourceNode | null = null;
  private skipResolve: (() => void) | null = null;
  private onActiveBeatChange?: (pointer: ActiveBeatPointer | null) => void;
  private tuningOsc: OscillatorNode | null = null;
  private tuningGain: GainNode | null = null;

  public setOnActiveBeatChange(cb: (pointer: ActiveBeatPointer | null) => void): void {
    this.onActiveBeatChange = cb;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(nextMuted: boolean): void {
    this.muted = nextMuted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(
        nextMuted ? 0 : 1,
        this.ctx.currentTime,
        0.03
      );
    }
    if (nextMuted) {
      this.setTuningHum(false);
      this.clearQueueAndStop();
    }
  }

  public setTuningHum(active: boolean): void {
    if (!active || this.muted) {
      try {
        if (this.tuningGain && this.ctx) {
          this.tuningGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
        }
        const osc = this.tuningOsc;
        this.tuningOsc = null;
        this.tuningGain = null;
        if (osc) {
          window.setTimeout(() => {
            try {
              osc.stop();
              osc.disconnect();
            } catch {
              // Ignore
            }
          }, 120);
        }
      } catch {
        // Ignore
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.tuningOsc) return;

    try {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 112;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 240;
      filter.Q.value = 2.4;

      const gain = ctx.createGain();
      gain.gain.value = 0.001;
      gain.gain.setTargetAtTime(0.055, ctx.currentTime, 0.12);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start();

      this.tuningOsc = osc;
      this.tuningGain = gain;
    } catch {
      // Ignore
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 1;
      master.connect(ctx.destination);

      // Physical Walkie-Talkie Voice Chain:
      // voiceBusInput -> DynamicsCompressor(-24dB, 6:1) -> Bandpass(1400Hz, Q=1.2) -> WaveShaper(soft clip) -> Dry + 12% Delay Room -> master
      const voiceInput = ctx.createGain();
      voiceInput.gain.value = 1;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -24;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.15;

      const bandpass = ctx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 1400;
      bandpass.Q.value = 1.2;

      const shaper = ctx.createWaveShaper();
      shaper.curve = makeSoftClipCurve(16);
      shaper.oversample = '2x';

      const dryGain = ctx.createGain();
      dryGain.gain.value = 0.88;

      const delay = ctx.createDelay(0.5);
      delay.delayTime.value = 0.068;

      const delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.22;

      const wetGain = ctx.createGain();
      wetGain.gain.value = 0.12;

      voiceInput.connect(compressor);
      compressor.connect(bandpass);
      bandpass.connect(shaper);

      shaper.connect(dryGain);
      dryGain.connect(master);

      shaper.connect(delay);
      delay.connect(delayFeedback);
      delayFeedback.connect(delay);
      delay.connect(wetGain);
      wetGain.connect(master);

      // Ambient soundbed bus
      const ambientGain = ctx.createGain();
      ambientGain.gain.value = AMBIENT_NORMAL_GAIN;
      ambientGain.connect(master);

      this.ctx = ctx;
      this.masterGain = master;
      this.voiceBusInput = voiceInput;
      this.ambientGain = ambientGain;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }

    return this.ctx;
  }

  public unlockAndStartAmbient(mood: SceneMood): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (!this.ambientStarted) {
      this.ambientStarted = true;
      void this.startAmbientForMood(mood);
    } else if (mood !== this.ambientMood) {
      void this.setMood(mood);
    }
  }

  public async setMood(mood: SceneMood): Promise<void> {
    this.ambientMood = mood;
    if (!this.ambientStarted) return;
    await this.startAmbientForMood(mood);
  }

  private async tryLoadOptionalAudioFile(mood: SceneMood): Promise<AudioBuffer | null> {
    const trackKey = mood === 'ending' ? 'calm' : mood;
    if (this.customAmbientBuffers.has(trackKey)) {
      return this.customAmbientBuffers.get(trackKey) ?? null;
    }

    const ctx = this.ctx;
    if (!ctx) return null;

    const extensions = ['mp3', 'ogg'];
    for (const ext of extensions) {
      try {
        const resp = await fetch(`/audio/${trackKey}.${ext}`);
        const contentType = resp.headers.get('content-type') || '';
        if (!resp.ok || !contentType.startsWith('audio/')) {
          continue;
        }
        const arrayBuffer = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuffer);
        this.customAmbientBuffers.set(trackKey, decoded);
        return decoded;
      } catch {
        // Optional CC0 asset missing or undecodable; procedural synth takes over
      }
    }

    this.customAmbientBuffers.set(trackKey, null);
    return null;
  }

  private stopCurrentAmbient(): void {
    try {
      if (this.ambientSource && 'stop' in this.ambientSource) {
        (this.ambientSource as AudioBufferSourceNode).stop();
      }
      this.ambientSource?.disconnect();
    } catch {
      // Ignore
    }
    try {
      this.ambientLfo?.stop();
      this.ambientLfo?.disconnect();
    } catch {
      // Ignore
    }
    this.ambientFilter?.disconnect();
    this.ambientSource = null;
    this.ambientLfo = null;
    this.ambientFilter = null;
  }

  private async startAmbientForMood(mood: SceneMood): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.ambientGain) return;

    this.ambientMood = mood;
    const customBuffer = await this.tryLoadOptionalAudioFile(mood);
    this.stopCurrentAmbient();

    if (customBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = customBuffer;
      src.loop = true;
      src.connect(this.ambientGain);
      src.start();
      this.ambientSource = src;
      return;
    }

    const bufferSize = ctx.sampleRate * 3;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.06) * 0.35;
    }

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = mood === 'danger' ? 'bandpass' : 'lowpass';
    filter.frequency.value = mood === 'calm' ? 360 : mood === 'danger' ? 680 : 480;
    filter.Q.value = mood === 'danger' ? 1.8 : 0.9;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = mood === 'danger' ? 0.28 : 0.12;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = mood === 'danger' ? 180 : 120;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    src.connect(filter);
    filter.connect(this.ambientGain);

    src.start();
    lfo.start();
    this.ambientSource = src;
    this.ambientLfo = lfo;
    this.ambientFilter = filter;
  }

  private duckAmbient(ducked: boolean): void {
    if (!this.ctx || !this.ambientGain) return;
    const target = ducked ? AMBIENT_DUCKED_GAIN : AMBIENT_NORMAL_GAIN;
    this.ambientGain.gain.cancelScheduledValues(this.ctx.currentTime);
    this.ambientGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.08);
  }

  private playNoiseBurst(params: {
    durationSec: number;
    freqHz: number;
    q: number;
    gainLevel: number;
    envelope: 'open' | 'close' | 'flat';
  }): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.muted) {
      return Promise.resolve();
    }

    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * params.durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const channel = buffer.getChannelData(0);

    for (let i = 0; i < sampleCount; i++) {
      let env = 0.55;
      if (params.envelope === 'open') {
        env = 1 - i / sampleCount;
      } else if (params.envelope === 'close') {
        env = Math.sin((Math.PI * i) / sampleCount);
      }
      channel[i] = (Math.random() * 2 - 1) * env * 0.45;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = params.freqHz;
    filter.Q.value = params.q;

    const clickGain = ctx.createGain();
    clickGain.gain.value = params.gainLevel;

    src.connect(filter);
    filter.connect(clickGain);
    clickGain.connect(this.masterGain);

    return new Promise((resolve) => {
      let resolved = false;
      const finish = () => {
        if (resolved) return;
        resolved = true;
        this.skipResolve = null;
        resolve();
      };
      this.skipResolve = finish;
      src.onended = finish;
      src.start();
    });
  }

  private playSquelchClick(kind: 'open' | 'close'): Promise<void> {
    return this.playNoiseBurst({
      durationSec: kind === 'open' ? 0.055 : 0.075,
      freqHz: kind === 'open' ? 2100 : 1650,
      q: 2.0,
      gainLevel: 0.28,
      envelope: kind,
    });
  }

  private playCarrierDeadAir(durationMs: number): Promise<void> {
    return this.playNoiseBurst({
      durationSec: durationMs / 1000,
      freqHz: 1150,
      q: 0.9,
      gainLevel: 0.065,
      envelope: 'flat',
    });
  }

  private scheduleMicroDropouts(
    durationSec: number,
    vocalContext?: TtsVocalContext
  ): number[] {
    const ctx = this.ctx;
    const voiceInput = this.voiceBusInput;
    if (!ctx || !voiceInput) return [];

    const unstable =
      (typeof vocalContext?.threat === 'number' && vocalContext.threat >= 60) ||
      (typeof vocalContext?.battery === 'number' && vocalContext.battery <= 25);

    if (!unstable || durationSec < 0.7) {
      return [];
    }

    const dropoutCount = durationSec > 2.2 ? 2 : 1;
    const timers: number[] = [];

    for (let i = 0; i < dropoutCount; i++) {
      const windowStart = (durationSec * (i + 1)) / (dropoutCount + 1);
      const jitter = (Math.random() - 0.5) * 0.25;
      const offsetMs = Math.max(220, Math.floor((windowStart + jitter) * 1000));
      const dipMs = 60 + Math.floor(Math.random() * 31); // 60-90ms

      const t = window.setTimeout(() => {
        if (!this.ctx || !this.voiceBusInput || this.muted) return;
        const now = this.ctx.currentTime;
        this.voiceBusInput.gain.setTargetAtTime(0.15, now, 0.008);
        this.voiceBusInput.gain.setTargetAtTime(1.0, now + dipMs / 1000, 0.015);
        void this.playNoiseBurst({
          durationSec: dipMs / 1000,
          freqHz: 2400,
          q: 2.5,
          gainLevel: 0.16,
          envelope: 'flat',
        });
      }, offsetMs);

      timers.push(t);
    }

    return timers;
  }

  public enqueueBeats(
    entryId: string,
    beats: RadioBeat[],
    useCloudTts: boolean,
    vocalContext?: TtsVocalContext
  ): void {
    if (this.muted || beats.length === 0) return;

    this.unlockAndStartAmbient(this.ambientMood);

    beats.forEach((beat, beatIndex) => {
      this.queue.push({
        entryId,
        beatIndex,
        beat,
        useCloudTts,
        vocalContext,
      });
    });

    if (!this.playing) {
      void this.drainQueue();
    }
  }

  public skipCurrent(): void {
    if (!this.playing) return;
    try {
      this.activeSource?.stop();
    } catch {
      // Ignore
    }
    this.activeSource = null;
    if (this.voiceBusInput && this.ctx) {
      this.voiceBusInput.gain.setTargetAtTime(1, this.ctx.currentTime, 0.01);
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    this.skipResolve?.();
    this.skipResolve = null;
  }

  public clearQueueAndStop(): void {
    this.queue = [];
    this.skipCurrent();
    this.duckAmbient(false);
    this.onActiveBeatChange?.(null);
  }

  private async drainQueue(): Promise<void> {
    if (this.playing) return;
    this.playing = true;

    try {
      while (this.queue.length > 0 && !this.muted) {
        const item = this.queue.shift()!;
        this.onActiveBeatChange?.({
          entryId: item.entryId,
          beatIndex: item.beatIndex,
        });

        this.duckAmbient(true);
        await this.playSquelchClick('open');

        // Pre-speech dead air (250-380ms of quiet carrier static before voice begins)
        if (!this.muted) {
          const preAirMs = 250 + Math.floor(Math.random() * 130);
          await this.playCarrierDeadAir(preAirMs);
        }

        if (!this.muted) {
          await this.playSingleBeat(item);
        }

        // Tail static (180ms) before closing squelch click
        if (!this.muted) {
          await this.playCarrierDeadAir(180);
        }

        if (!this.muted) {
          await this.playSquelchClick('close');
        }
      }
    } finally {
      this.playing = false;
      this.duckAmbient(false);
      this.onActiveBeatChange?.(null);
    }
  }

  private async playSingleBeat(item: QueuedBeat): Promise<void> {
    const { beat, useCloudTts, vocalContext } = item;

    if (useCloudTts) {
      try {
        const resp = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: beat.text,
            speaker: beat.speaker,
            tone: beat.tone,
            vocal_context: vocalContext,
          }),
        });

        if (resp.ok) {
          const payload = (await resp.json()) as TtsSuccessResponse;
          if (payload.audioBase64) {
            await this.playEncodedBuffer(payload.audioBase64, vocalContext);
            return;
          }
        }
      } catch {
        // Seamlessly fall back to Web Speech API without error toasts
      }
    }

    await this.playWebSpeech(beat, vocalContext);
  }

  private async playEncodedBuffer(
    base64: string,
    vocalContext?: TtsVocalContext
  ): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx || !this.voiceBusInput || this.muted) return;

    const rawBuffer = base64ToArrayBuffer(base64);
    const audioBuffer = await ctx.decodeAudioData(rawBuffer);
    const dropoutTimers = this.scheduleMicroDropouts(
      audioBuffer.duration,
      vocalContext
    );

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        dropoutTimers.forEach((t) => window.clearTimeout(t));
        if (this.voiceBusInput && this.ctx) {
          this.voiceBusInput.gain.setTargetAtTime(1, this.ctx.currentTime, 0.01);
        }
        this.activeSource = null;
        this.skipResolve = null;
        resolve();
      };

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.voiceBusInput!);
      source.onended = done;

      this.activeSource = source;
      this.skipResolve = done;
      source.start();
    });
  }

  private playWebSpeech(
    beat: RadioBeat,
    vocalContext?: TtsVocalContext
  ): Promise<void> {
    if (
      this.muted ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      let settled = false;
      const cleanText = sanitizeSpeechFallbackText(beat.text);
      const approxDurationSec = Math.max(1.2, cleanText.split(/\s+/).length * 0.42);
      const dropoutTimers = this.scheduleMicroDropouts(
        approxDurationSec,
        vocalContext
      );

      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(safetyTimer);
        dropoutTimers.forEach((t) => window.clearTimeout(t));
        this.skipResolve = null;
        resolve();
      };

      if (!cleanText) {
        done();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(cleanText);
      const availableVoices =
        typeof window.speechSynthesis.getVoices === 'function'
          ? window.speechSynthesis.getVoices()
          : [];

      if (beat.speaker === 'Overseer') {
        const femaleVoice = selectEnglishFemaleVoice(availableVoices);
        if (femaleVoice) {
          utterance.voice = femaleVoice;
          utterance.lang = femaleVoice.lang;
        } else {
          utterance.lang = 'en-US';
        }
        utterance.pitch = 1.0;
        utterance.rate = 0.94;
      } else {
        utterance.lang = 'en-US';
        utterance.pitch = 0.95;
        utterance.rate = 1.02;
      }
      utterance.volume = 0.9;
      utterance.onend = done;
      utterance.onerror = done;

      const safetyTimer = window.setTimeout(done, 15000);
      this.skipResolve = done;

      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
      } catch {
        done();
      }
    });
  }
}

export const radioAudioEngine = new RadioAudioEngine();
