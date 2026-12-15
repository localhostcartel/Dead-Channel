# Dead Channel

Dead Channel is a diegetic 1980s survival radio adaptive RPG set in ash-choked Sector 04, where you talk over a handheld walkie-talkie with Mara (internal speaker ID `Overseer`), a night-shift forestry lookout at North Ridge Tower. Every turn pairs deterministic state clamping and pre-turn action gating with multi-model Gemini narrative generation, voiced radio acting, and silent local fallback.

## Problem & Solution

Dead Channel is built for narrative RPG players who want unscripted voice and text agency without breaking survival rules, and for engineers building stateful multi-model AI systems that must stay playable under quota limits or offline conditions.

Traditional branching RPGs rely on static dialogue trees that collapse as soon as a player improvises outside pre-authored choices. Conversely, raw LLM wrappers often hallucinate inventory items, ignore resource depletion, leak prompt instructions or stage directions into spoken text, and stall behind error screens when an API call times out or returns 429/503.

Dead Channel separates strict game state from AI acting:
- **Deterministic state authority**: `shared/schema.ts` enforces strict JSON structure, clamps all five survival stats (`scrap`, `rations`, `battery`, `trust`, `threat`) between `0` and `100`, and zeroes out deltas and item gains whenever an action is classified as `IMPOSSIBLE` or `OUT_OF_SCOPE`.
- **Pre-gate before generation**: `gemini-decision-1` classifies player intent (`valid`, `impossible`, `out_of_scope`, `other`) and scores suspicion (`1` to `4`) before the narrative model writes a reply.
- **Spoken-word hygiene and silent resilience**: Style cues are isolated into `speech_metadata.style` rather than inline dialogue text, and failed cloud calls cascade silently down to local WebGPU or a deterministic 3-Act offline engine without interrupting the radio session.

## Key Features

- **Voice-First 1980s Radio UI with Hidden Stats**: The Player Console (`/`) is centered on natural voice conversation with a minimal top waveform/status bar, a spacious transcript, a compact gear strip (with a subtle flickering low-battery light only when battery is low), and a side prompt panel (`Ideas to Say` dynamic replies plus `Push the Story` sparks). Numeric `scrap`, `rations`, `battery`, `trust`, and `threat` values remain hidden from the player.
- **State-Driven Overseer Voice & Web Audio DSP**: `server/tts.ts` sends clean dialogue to Gemini TTS (`Gacrux` for Overseer, `Charon` for System telemetry) via direct `v1beta` REST calls with `speech_metadata.style` dynamically driven by hidden `threat`, `battery`, and `trust` thresholds (wrapping raw PCM16 L16 responses into RIFF/WAV). On the client, `src/audio/radioAudioEngine.ts` processes speech through a Web Audio walkie-talkie chain (dynamics compressor at `-24 dB` / `6:1`, `1400 Hz` bandpass filter, soft-clip waveshaper, dry/wet delay room, open/close squelch clicks, carrier dead air, mood-driven ambient noise bed with ducking, and micro-dropouts during high threat or low battery), falling back cleanly to the browser Web Speech API when cloud TTS is unavailable.
- **Tap, Hold & Auto-Listen Voice + Gamepad Haptics**: Players speak directly to Overseer via a prominent **Talk** button supporting **Tap** (default—tap to start, tap to send), **Hold**, and **Auto** (hands-free auto-listen after Overseer finishes speaking, using Web Audio RMS silence detection at `~1.6s` to auto-send, with instant manual **Send** and **Mute** controls). Audio clips (`MediaRecorder`) post to `/api/turn-audio` with parallel browser `SpeechRecognition` transcript fallback to `/api/turn`. Connected gamepads support reply selection, PTT, voice skip, and `dual-rumble` vibration feedback on danger turns or blocked actions.
- **4-Tier Silent Fallback Chain**: Turns automatically cascade from Gemini 4 cloud models to Gemini 3.x cloud fallbacks, then to an in-browser WebGPU worker (`gemma3-1b-it-q4f16_1-MLC` via `@mlc-ai/web-llm`), and finally to a deterministic 3-Act Sector 04 story engine (`deterministic-sector04-3act-v2`).
- **Live `/director` Judge & Telemetry View**: Visiting `/director` opens a real-time inspection dashboard (polling `/api/sessions` every 1.5 seconds with instant `BroadcastChannel` sync) showing recent runs, exact hidden stats (`0-100`), the `gemini-4-carbon` hidden campaign seed (`overseer_motive`, `sector_twist`, `bunker_secret`), active model tier, fallback reasons, and per-turn `gemini-decision-1` probabilities and suspicion scores.

## Architecture & Gemini Model Stack

| Component / Model ID | Role in Dead Channel | Trigger / Fallback Behavior |
| --- | --- | --- |
| `gemini-decision-1` | Pre-turn action gate (`action_route` choice + `suspicion_risk` score `1-4`) | Calls `v1beta/decisions` with `2000ms` timeout; silently bypasses on failure or missing key |
| `gemini-4-carbon` | Hidden 3-part campaign seed generator (`overseer_motive`, `sector_twist`, `bunker_secret`) | Runs once per new `sessionId` via `POST /api/campaign/seed`; falls back to default seed on timeout/no key |
| `gemini-4-hydrogen` | Primary narrative and dialogue model (`ThinkingLevel.MEDIUM`, strict Gemini 4 config) | Default Tier 1 model for routine turns on `/api/turn` and `/api/turn-audio` |
| `gemini-4-neon` | Escalation narrative model (`ThinkingLevel.HIGH`) | Triggered on act transitions, ending/critical-stat turns, or `gemini-decision-1` confidence `< 0.75` |
| `gemini-3.8-flash` -> `gemini-3.5-flash-lite` | Tier 2 cloud narrative fallback chain | Automatically tried on retryable Tier 1 errors (`429`, `500`, `503`, `504`, timeouts) |
| `gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts` | Voice synthesis (`Gacrux` for Overseer, `Charon` for System) via `speech_metadata.style` | Primary to lite TTS on `429`/`503`/timeout; client falls back silently to Web Speech API |
| `gemma3-1b-it-q4f16_1-MLC` | Tier 3 local browser inference via `@mlc-ai/web-llm` in a Web Worker | Runs silently on client if `/api/turn` fails or returns `503` and `navigator.gpu` has a WebGPU adapter |
| `deterministic-sector04-3act-v2` | Tier 4 zero-fail offline 3-Act story engine | Runs silently on client if cloud and WebGPU are unavailable; supports full 18-turn campaigns |

### Turn Flow Summary

1. The Player Console (`/`) sends a text choice, custom action, or base64 audio clip to the Express proxy (`/api/turn` or `/api/turn-audio`).
2. `server/decisions.ts` runs `gemini-decision-1` (plus a deterministic `OUT_OF_SCOPE` safety-net check and `enforceDecisionGatePolicy`) against compact game state and player input (or audio) to score suspicion and classify action validity.
3. `server/gemini.ts` selects `gemini-4-hydrogen` (`MEDIUM` thinking) or escalates to `gemini-4-neon` (`HIGH` thinking), attaches the session's `gemini-4-carbon` campaign seed and pre-gate signal, and validates the response through `normalizeTurnResponse`. Retryable errors fall through `gemini-3.8-flash` and `gemini-3.5-flash-lite`.
4. If the cloud proxy fails or has no `GEMINI_API_KEY`, `src/engine/turnOrchestrator.ts` routes silently to WebGPU (`gemma3-1b-it-q4f16_1-MLC`) or the offline 3-Act engine (`runOfflineTurn`), and logs the turn to `/api/sessions/log` so `/director` stays current.
5. Each returned `radio_beats` entry is voiced via `/api/tts` (`gemini-3.8-flash-tts` -> `gemini-3.8-flash-lite-tts` -> Web Speech API) and played through the Web Audio walkie-talkie DSP chain.

## Quick Start

### Prerequisites

- Node.js 22+ and `npm`
- Optional: A `GEMINI_API_KEY` for cloud inference, Decisions API gating, and Gemini TTS (without a key, the app runs via WebGPU and the offline 3-Act engine)
- Optional: A WebGPU-capable browser for Tier 3 local model fallback

### Setup & Run

```bash
git clone https://github.com/localhostcartel/Dead-Channel.git
cd Dead-Channel
npm install
cp .env.example .env
```

Edit `.env` and set your key if running cloud mode:

```env
GEMINI_API_KEY=your_gemini_api_key_here
PORT=8080
VITE_USE_MOCK=false
```

Start both the Vite frontend (`5173`) and Express API proxy (`8080`):

```bash
npm run dev
```

Open the local endpoints:
- **Player Console**: `http://localhost:5173/`
- **Director & Judge Telemetry**: `http://localhost:5173/director` (also works at `http://localhost:5173/#/director`)

### Controls

| Input | Action |
| --- | --- |
| `1`, `2`, `3` | Trigger suggested reply chip `1`, `2`, or `3` |
| `/` | Focus the single-line text reply input |
| **Talk** Button (`Tap` / `Hold` / `Auto`) | Tap to talk/send (default), hold to talk, or enable hands-free Auto-Listen with `~1.6s` silence auto-send |
| `V` (hold) | Hold to record Push-to-Talk audio, release to transmit |
| `Space` | Skip the currently playing voice beat |
| Gamepad | D-pad Up/Down or Left Stick Y to highlight replies, `A` to confirm, `B` to skip voice, `X` (hold) for Push-to-Talk |

## Testing & Verification

Run TypeScript typechecking and the Vite production bundle check:

```bash
npm run build:check
```

Run the test suite (`tsx --test`):

```bash
npm test
```

The test suite executes 25 tests across four files:
- `server/schema.test.ts` (5 tests): `TurnRequest` and `AudioTurnRequest` validation, `campaign_seed` sanitization, stat clamping (`0-100`), zero-delta/location-preservation enforcement on non-`VALID` actions, and `stripVocalTags`.
- `server/tts.test.ts` (11 tests): `Gacrux` / `Charon` voice routing, `speech_metadata.style` REST payload hygiene, `sanitizeTtsText` cleanup, `429`/`503`/timeout fallback to `gemini-3.8-flash-lite-tts`, raw PCM L16 to RIFF/WAV wrapping, state-reactive vocal direction, and Web Speech female voice fallback.
- `server/sessions.test.ts` (6 tests): `/api/sessions` and `/api/sessions/:sessionId` timeline logging, sorting and `no-store` cache headers, production SPA fallback routing for `/director` without intercepting `/api/*`, `/api/campaign/seed` caching/fallback, `gemini-decision-1` evaluation/bypass handling, and `OUT_OF_SCOPE` jailbreak gating for text and voice transcripts.
- `src/engine/offlineEngine.test.ts` (3 tests): `OUT_OF_SCOPE` deflection with zero deltas, `IMPOSSIBLE` gating when crafted tools are missing, and a full 18-turn 3-Act campaign progression to `RESCUE`.

## Cloud Run Deployment

`deploy.sh` builds from source using `Dockerfile` and deploys to Google Cloud Run in `us-central1` within free-tier sizing (`--min-instances 0 --max-instances 1 --memory 512Mi --cpu 1`).

With a Gemini API key:

```bash
GEMINI_API_KEY="your-key" ./deploy.sh <gcp-project-id> [service-name]
```

Without a Gemini API key (deploys with offline and WebGPU fallback enabled):

```bash
./deploy.sh <gcp-project-id> [service-name]
```

If `<gcp-project-id>` is omitted, `deploy.sh` reads your active `gcloud config get-value project` setting, and `[service-name]` defaults to `dead-channel`.

**Session Sync Note**: `deploy.sh` intentionally sets `--max-instances 1` because `server/sessions.ts` stores active session timelines and campaign seeds in process memory backed by `/tmp/dead-channel-sessions.json`. Keeping a single Cloud Run instance ensures player turns on `/` and live telemetry polling on `/director` always read from the same session store.

## License & Copyright

Copyright (c) 2026 localhostcartel. All rights reserved. See [LICENSE](./LICENSE).
