import { useCallback, useEffect, useRef, useState } from 'react';
import type { CompactGameState, TurnEnvelope } from '../../shared/types.ts';

export type MicPermissionState = 'prompt' | 'granted' | 'denied' | 'unsupported';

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
  permissionState: MicPermissionState;
  statusHint: string | null;
  liveTranscript: string;
  secondsLeft: number;
  elapsedSeconds: number;
  startPtt: () => void;
  stopPtt: () => void;
  togglePtt: () => void;
}

const MAX_RECORDING_SECONDS = 8;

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
  const activeHoldRef = useRef(false);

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
                capturedSpeech ? `"${capturedSpeech}"` : '[VOICE PTT TRANSMISSION]'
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
          setStatusHint('Voice transcribed locally via SpeechRecognition');
          handleTextFallback(text);
        } else {
          setStatusHint(
            'Audio link offline & no speech captured. Type or retry handset.'
          );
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

  const startPtt = useCallback(() => {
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

    activeHoldRef.current = true;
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
          const mime = recorder.mimeType || preferredMime || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: mime });
          const capturedSpeech = transcriptRef.current;
          cleanupTimersAndStream();
          void submitCapturedAudio(blob, mime, capturedSpeech);
        };

        // Parallel SpeechRecognition so fallback has instant transcript if /api/turn-audio returns 503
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
            };
            rec.onerror = () => {};
            rec.start();
            recognitionRef.current = rec;
          } catch {
            // Ignore if browser restricts concurrent recognition
          }
        }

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
          stopPtt();
        }, MAX_RECORDING_SECONDS * 1000);
      } catch (err) {
        activeHoldRef.current = false;
        cleanupTimersAndStream();
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setPermissionState('denied');
          setStatusHint('Microphone permission denied. Text & choice buttons remain active.');
        } else {
          setPermissionState('unsupported');
          setStatusHint('Microphone unavailable. Use text input or numbered choices.');
        }
      }
    })();
  }, [
    disabled,
    recording,
    processing,
    permissionState,
    cleanupTimersAndStream,
    submitCapturedAudio,
    stopPtt,
  ]);

  const togglePtt = useCallback(() => {
    if (activeHoldRef.current || recording) {
      stopPtt();
    } else {
      startPtt();
    }
  }, [recording, startPtt, stopPtt]);

  return {
    recording,
    processing,
    permissionState,
    statusHint,
    liveTranscript,
    secondsLeft,
    elapsedSeconds,
    startPtt,
    stopPtt,
    togglePtt,
  };
}
