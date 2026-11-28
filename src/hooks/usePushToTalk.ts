import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompactGameState, TurnEnvelope } from '../../shared/types.ts';

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface StartPttOptions {
  autoListen?: boolean;
}

interface UsePushToTalkOptions {
  disabled?: boolean;
  getSessionId: () => string;
  getCompactState: () => CompactGameState;
  getLastSummary: () => string;
  onAudioTurnSuccess: (envelope: TurnEnvelope, label: string) => void;
  onFallbackTranscript: (transcript: string) => void;
}

export interface UsePushToTalkResult {
  recording: boolean;
  processing: boolean;
  autoListening: boolean;
  speechDetected: boolean;
  micLevel: number;
  permissionState: MicPermissionState;
  statusHint: string | null;
  liveTranscript: string;
  secondsLeft: number;
  elapsedSeconds: number;
  startPtt: (options?: StartPttOptions) => void;
  stopPtt: () => void;
  cancelPtt: () => void;
  togglePtt: (options?: StartPttOptions) => void;
}

const MAX_RECORDING_SECONDS = 10;
const SILENCE_AUTO_SEND_MS = 1600;
const SPEECH_RMS_ONSET = 0.02;
const SPEECH_RMS_SILENCE = 0.014;
const REQUIRED_SPEECH_FRAMES = 2;

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Failed to read audio blob'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Audio read error'));
    reader.readAsDataURL(blob);
  });
}

function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

export function usePushToTalk({
  disabled = false,
  getSessionId,
  getCompactState,
  getLastSummary,
  onAudioTurnSuccess,
  onFallbackTranscript,
}: UsePushToTalkOptions): UsePushToTalkResult {
  const [recording, setRecording] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [autoListening, setAutoListening] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [permissionState, setPermissionState] = useState<MicPermissionState>(() => {
    if (
      typeof window === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      return 'unsupported';
    }
    return 'prompt';
  });
  const [statusHint, setStatusHint] = useState<string | null>(null);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(MAX_RECORDING_SECONDS);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const transcriptRef = useRef('');
  const maxTimerRef = useRef<number | null>(null);
  const countdownRef = useRef<number | null>(null);
  const rmsPollRef = useRef<number | null>(null);
  const vadCtxRef = useRef<AudioContext | null>(null);
  const activeHoldRef = useRef(false);
  const autoListenRef = useRef(false);
  const speechDetectedRef = useRef(false);
  const discardOnStopRef = useRef(false);

  const callbacksRef = useRef({
    getSessionId,
    getCompactState,
    getLastSummary,
    onAudioTurnSuccess,
    onFallbackTranscript,
  });
  callbacksRef.current = {
    getSessionId,
    getCompactState,
    getLastSummary,
    onAudioTurnSuccess,
    onFallbackTranscript,
  };

  const cleanupTimersAndStream = useCallback(() => {
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    if (countdownRef.current !== null) {
      window.clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
    if (rmsPollRef.current !== null) {
      window.clearInterval(rmsPollRef.current);
      rmsPollRef.current = null;
    }
    if (vadCtxRef.current) {
      void vadCtxRef.current.close().catch(() => {});
      vadCtxRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore
    }
    recognitionRef.current = null;
    setAutoListening(false);
    setSpeechDetected(false);
    setMicLevel(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupTimersAndStream();
    };
  }, [cleanupTimersAndStream]);

  const recognizeFallbackOnce = useCallback((): Promise<string> => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return Promise.resolve('');
    return new Promise((resolve) => {
      let captured = '';
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(captured.trim());
      };

      const rec = new Ctor();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (evt) => {
        const texts: string[] = [];
        for (let i = 0; i < evt.results.length; i++) {
          texts.push(evt.results[i][0]?.transcript ?? '');
        }
        captured = texts.join(' ').trim();
      };
      rec.onerror = done;
      rec.onend = done;
      const timer = window.setTimeout(() => {
        try {
          rec.stop();
        } catch {
          done();
        }
      }, 4500);

      try {
        rec.start();
      } catch {
        done();
      }
    });
  }, []);

  const submitCapturedAudio = useCallback(
    async (audioBlob: Blob, mimeType: string, capturedSpeech: string) => {
      const {
        getSessionId: readSessionId,
        getCompactState: readState,
        getLastSummary: readSummary,
        onAudioTurnSuccess: handleAudioSuccess,
        onFallbackTranscript: handleTextFallback,
      } = callbacksRef.current;

      setProcessing(true);
      try {
        if (audioBlob.size > 0) {
          try {
            const base64 = await blobToBase64(audioBlob);
            const normalizedMime = mimeType.split(';')[0] || 'audio/webm';
            const resp = await fetch('/api/turn-audio', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                sessionId: readSessionId(),
                state: readState(),
                last_summary: readSummary(),
                ...(capturedSpeech.trim()
                  ? { player_transcript: capturedSpeech.trim().slice(0, 500) }
                  : {}),
                audio: {
                  data: base64,
                  mimeType: normalizedMime,
                },
              }),
            });

            if (resp.ok) {
              const envelope = (await resp.json()) as TurnEnvelope;
              handleAudioSuccess(
                envelope,
                capturedSpeech ? `"${capturedSpeech}"` : 'Voice message'
              );
              setStatusHint(null);
              return;
            }
          } catch {
            // Fall through to browser SpeechRecognition -> /api/turn
          }
        }

        let text = capturedSpeech.trim();
        if (!text) {
          text = await recognizeFallbackOnce();
        }

        if (text) {
          setStatusHint(null);
          handleTextFallback(text);
        } else {
          setStatusHint('Did not catch that — tap Talk or type a reply.');
        }
      } finally {
        setProcessing(false);
        setLiveTranscript('');
      }
    },
    [recognizeFallbackOnce]
  );

  const stopPtt = useCallback(() => {
    if (!activeHoldRef.current) return;
    activeHoldRef.current = false;
    setRecording(false);

    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        cleanupTimersAndStream();
      }
    } else {
      cleanupTimersAndStream();
    }
  }, [cleanupTimersAndStream]);

  const cancelPtt = useCallback(() => {
    discardOnStopRef.current = true;
    if (activeHoldRef.current) {
      stopPtt();
    } else {
      cleanupTimersAndStream();
    }
    setStatusHint(null);
    setLiveTranscript('');
  }, [cleanupTimersAndStream, stopPtt]);

  const setupSilenceMonitor = useCallback(
    (stream: MediaStream) => {
      if (typeof window === 'undefined') return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;

      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        vadCtxRef.current = ctx;

        const samples = new Float32Array(analyser.fftSize);
        let speechFrames = 0;
        let silenceStartedAt: number | null = null;

        rmsPollRef.current = window.setInterval(() => {
          if (!activeHoldRef.current) return;
          analyser.getFloatTimeDomainData(samples);

          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            sumSq += samples[i] * samples[i];
          }
          const rms = Math.sqrt(sumSq / samples.length);
          setMicLevel(Math.min(1, rms * 10));

          if (rms >= SPEECH_RMS_ONSET) {
            speechFrames += 1;
            silenceStartedAt = null;
            if (!speechDetectedRef.current && speechFrames >= REQUIRED_SPEECH_FRAMES) {
              speechDetectedRef.current = true;
              setSpeechDetected(true);
            }
          } else if (speechDetectedRef.current && rms < SPEECH_RMS_SILENCE) {
            if (silenceStartedAt === null) {
              silenceStartedAt = Date.now();
            } else if (
              autoListenRef.current &&
              Date.now() - silenceStartedAt >= SILENCE_AUTO_SEND_MS
            ) {
              stopPtt();
            }
          } else if (!speechDetectedRef.current) {
            speechFrames = Math.max(0, speechFrames - 1);
          }
        }, 80);
      } catch {
        // Fallback cleanly to manual stop or max timer if AudioContext is unavailable
      }
    },
    [stopPtt]
  );

  const startPtt = useCallback(
    (options?: StartPttOptions) => {
      if (
        disabled ||
        recording ||
        processing ||
        activeHoldRef.current ||
        permissionState === 'unsupported' ||
        permissionState === 'denied'
      ) {
        return;
      }

      const isAuto = Boolean(options?.autoListen);
      autoListenRef.current = isAuto;
      speechDetectedRef.current = false;
      discardOnStopRef.current = false;
      activeHoldRef.current = true;
      setAutoListening(isAuto);
      setSpeechDetected(false);
      setStatusHint(null);
      setLiveTranscript('');
      transcriptRef.current = '';
      setSecondsLeft(MAX_RECORDING_SECONDS);
      setElapsedSeconds(0);

      void (async () => {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (!activeHoldRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }

          setPermissionState('granted');
          streamRef.current = stream;
          chunksRef.current = [];

          const preferredMime = pickSupportedMimeType();
          const recorder = preferredMime
            ? new MediaRecorder(stream, { mimeType: preferredMime })
            : new MediaRecorder(stream);
          mediaRecorderRef.current = recorder;

          recorder.ondataavailable = (event) => {
            if (event.data && event.data.size > 0) {
              chunksRef.current.push(event.data);
            }
          };

          recorder.onstop = () => {
            const shouldDiscard = discardOnStopRef.current;
            discardOnStopRef.current = false;
            const mime = recorder.mimeType || preferredMime || 'audio/webm';
            const blob = new Blob(chunksRef.current, { type: mime });
            const capturedSpeech = transcriptRef.current;
            cleanupTimersAndStream();
            if (shouldDiscard) {
              return;
            }
            void submitCapturedAudio(blob, mime, capturedSpeech);
          };

          const SpeechRec = getSpeechRecognitionCtor();
          if (SpeechRec) {
            try {
              const rec = new SpeechRec();
              rec.continuous = true;
              rec.interimResults = true;
              rec.lang = 'en-US';
              rec.onresult = (evt) => {
                const parts: string[] = [];
                for (let i = 0; i < evt.results.length; i++) {
                  parts.push(evt.results[i][0]?.transcript ?? '');
                }
                const joined = parts.join(' ').trim();
                transcriptRef.current = joined;
                setLiveTranscript(joined);
                if (joined.length > 0 && !speechDetectedRef.current) {
                  speechDetectedRef.current = true;
                  setSpeechDetected(true);
                }
              };
              rec.onerror = () => {};
              rec.start();
              recognitionRef.current = rec;
            } catch {
              // Ignore if browser restricts concurrent recognition
            }
          }

          setupSilenceMonitor(stream);
          recorder.start(250);
          setRecording(true);

          const startedAt = Date.now();
          countdownRef.current = window.setInterval(() => {
            const elapsed = Math.min(
              MAX_RECORDING_SECONDS,
              Math.floor((Date.now() - startedAt) / 1000)
            );
            setElapsedSeconds(elapsed);
            setSecondsLeft(Math.max(0, MAX_RECORDING_SECONDS - elapsed));
          }, 250);

          maxTimerRef.current = window.setTimeout(() => {
            if (
              autoListenRef.current &&
              !speechDetectedRef.current &&
              !transcriptRef.current.trim()
            ) {
              discardOnStopRef.current = true;
              stopPtt();
              setStatusHint('No speech heard — tap Talk when ready.');
            } else {
              stopPtt();
            }
          }, MAX_RECORDING_SECONDS * 1000);
        } catch (err) {
          activeHoldRef.current = false;
          cleanupTimersAndStream();
          const name = err instanceof DOMException ? err.name : '';
          if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
            setPermissionState('denied');
            setStatusHint('Microphone permission denied — use text input or replies below.');
          } else {
            setPermissionState('unsupported');
            setStatusHint('Microphone unavailable — use text input or replies below.');
          }
        }
      })();
    },
    [
      disabled,
      recording,
      processing,
      permissionState,
      cleanupTimersAndStream,
      setupSilenceMonitor,
      submitCapturedAudio,
      stopPtt,
    ]
  );

  const togglePtt = useCallback(
    (options?: StartPttOptions) => {
      if (activeHoldRef.current || recording) {
        stopPtt();
      } else {
        startPtt(options);
      }
    },
    [recording, startPtt, stopPtt]
  );

  return {
    recording,
    processing,
    autoListening,
    speechDetected,
    micLevel,
    permissionState,
    statusHint,
    liveTranscript,
    secondsLeft,
    elapsedSeconds,
    startPtt,
    stopPtt,
    cancelPtt,
    togglePtt,
  };
}
