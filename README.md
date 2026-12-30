# Lectura

**Watch or listen to any recorded lecture, pause mid-sentence to ask questions out loud, and resume right where you left off.**

Lectura follows your video or audio sentence by sentence—and automatically captures the paused video frame—so an AI tutor always knows everything spoken *and* shown on screen up to your exact timestamp. No copy-pasting transcripts, taking screenshots, or explaining where you are.

- **Project Site & Walkthrough:** https://jshearin01.github.io/lectura/
- **Works Everywhere:** Responsive web app installable to your iPhone, Android, or desktop home screen.

---

## Screenshots

![Lectura desktop video lecture mode paused at Sentence #4 with slide on screen, shared frame thumbnail, and No-Spoilers AI Tutor reply](docs/screenshots/desktop-video.png)

![Lectura desktop audio workspace paused at Sentence #6 with synced transcript and No-Spoilers AI Tutor reply](docs/screenshots/desktop-study.png)

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/mobile-transcript.png" alt="Lectura mobile transcript and thumb-reach player bar" width="290" /><br />
      <sub><b>Mobile · Follow Along</b><br />Highlighted synced transcript with thumb-reach controls and one-tap <b>Ask AI</b></sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/mobile-tutor.png" alt="Lectura mobile AI tutor with live voice button and Q&A replies" width="290" /><br />
      <sub><b>Mobile · Pause &amp; Ask Out Loud</b><br />Hands-free live voice or text Q&amp;A anchored to your exact sentence, with one-tap <b>Resume</b></sub>
    </td>
  </tr>
</table>

---

## How a Study Session Works

1. **Load a video lecture, audio recording, or podcast:** Drag and drop or select an **MP4 / WebM / MOV / M4V** video, an **MP3 / M4A / WAV / OGG** audio file, paste any podcast RSS feed URL (or search by show name), or bring your own transcript (`.txt`, `.md`, `.srt`, `.vtt`, or `.json`). Large MP4 videos extract their audio track right in the browser for fast parallel auto-transcription, and podcast episodes with published transcripts import in seconds.
2. **Watch or listen & follow along:** Each sentence highlights in real time as the speaker talks. Collapse the transcript for distraction-free cinema viewing, jump to any sentence with a click, scrub smoothly in fullscreen, or control playback with keyboard shortcuts (`Space`, `←`/`→` ±10s, `I` to ask, `F` for fullscreen, and `1`–`5` for speed in fullscreen).
3. **Pause & interrupt anytime (even in fullscreen):** Tap **Ask AI** (or press `I`) the moment a slide, formula, or phrase loses you. In fullscreen, the AI Tutor slides open side-by-side beside the paused video without exiting fullscreen. Talk back and forth out loud (hands-free) or type—your tutor sees the paused video frame, knows everything covered up to that exact second, keeps **No Spoilers** on by default, and can optionally run live **Web Search**.
4. **Resume right where you left off:** Tap **Resume** to pick up playback seamlessly, with your Q&A pinned on the timeline for later review. Reopen the app anytime and it returns straight to your last lecture and timestamp.

---

## Key Features

- **MP4 / WebM / MOV Video Lectures & Paused-Frame AI Vision:**
  - Plays local video lectures natively with a Cinema Watch Mode (collapsible transcript) and Picture-in-Picture support.
  - **Automatic Screen-Frame Vision:** When you pause or seek a video, Lectura captures the paused frame and shares it with both **Live Voice** and **Voice & Text Chat** so the tutor can read slides, equations, code, charts, and diagrams (`Screen: On/Off` toggle, one-click refresh, and full-size frame preview).
  - **Client-Side Streaming MP4 Audio Extraction:** Large MP4/MOV/M4V videos demux their audio stream directly in the browser (no FFmpeg or server upload of gigabyte video files) before parallel chunked transcription.
- **Stay-in-Fullscreen Cinema HUD & Keyboard Shortcuts:**
  - Fullscreen mode includes a scrubbable timeline bar with clickable Q&A pins, live captions, speed chips, and an on-screen display (OSD) badge.
  - Pressing `I`, clicking **Pause & Ask AI**, or clicking a Q&A pin while in fullscreen keeps fullscreen active and opens the AI Tutor side-by-side beside the paused video.
  - Desktop shortcuts: `Space` play/pause, `←`/`→` seek ±10s, `I` pause & ask AI, `F` fullscreen, and `0` (`0.75x`) / `1`–`5` (`1x`–`2x`) playback speed keys in fullscreen.
- **Exact Playback-Anchored AI Context & Spoiler Control:**
  - The tutor always knows the full transcript *and* the exact sentence (`#N` at `MM:SS`) where you paused.
  - **No Spoilers:** Strictly grounds replies in sentences `1..N` (what you've seen/heard so far) and lets you know if the speaker answers your question later.
  - **Full Context:** Connects concepts across the entire lecture.
- **Resilient Live Voice, Voice/Text Chat & Optional Web Search Grounding:**
  - **Live Voice (`gemini-4-live`):** Full-duplex 16 kHz mic capture and 24 kHz spoken responses with natural barge-in interruption, live captions, context window compression, native Gemini session resumption, seamless auto-reconnect, and full conversation history continuity over `/ws/live`.
  - **Voice & Text Chat (`gemini-3.8-flash` + Gemini TTS):** Push-to-talk speech input, typed chat, spoken replies, and switchable tutor styles (**Concise**, **Socratic**, **Deep Dive**).
  - **Optional Web Search Grounding:** Toggle **Web Search** on or off in the tutor panel (persisted across reloads) so Live Voice and Chat can query Google Search for external context, papers, and recent facts—with clickable source chips—while still respecting No Spoilers.
- **Podcast RSS Feeds & Auto-Download/Transcribe:** Search by podcast name or paste any public/private RSS feed URL, subscribe with optional auto-check for new episodes, stream episodes directly to your device, import Podcasting 2.0 `<podcast:transcript>` files instantly when present, or auto-transcribe via Lectura's parallel chunked transcriber.
- **Drag-and-Drop Uploads, Fast Resumable Transcription & Script Import:** Drag and drop video, audio, transcripts, or `.lectura.zip` bundles directly onto the uploader. Long recordings transcribe in parallel with live percentage/ETA progress and checkpoint resume across refreshes—or attach an existing script to skip transcription entirely.
- **Easy Transfer Between Devices + Cloud Sync:** Sync transcripts, subscribed podcast feeds, playback progress, and timeline Q&A bookmarks via Google Sign-In, or export/import a single packaged `.lectura.zip` file to move a recording and transcript between devices.
- **Optional 100% Offline Mode with a Local LLM (Text Only):**
  - By default Lectura runs with Gemini Cloud AI (Live Voice, TTS, Web Search, Cloud Sync). At any time, click **AI Mode / Set AI Key** in the header and switch to **Local LLM (Offline)** to run 100% offline against **Ollama**, **LM Studio**, **llama.cpp**, or any local OpenAI-compatible server on your computer.
  - Streaming text-only Q&A (no voice-to-voice, mic, TTS, Web Search, or Firebase calls), automatic model discovery, strict No-Spoilers transcript withholding, local context window budgeting, optional vision-model slide reading (with automatic text-only fallback), and full on-device storage for lectures and Q&A bookmarks.
- **Auto-Resume on Refresh / Reopen:** Remembers your last played lecture, exact timestamp, playback speed, and tutor preferences automatically.

---

## Quick Start (Local Development)

Requires **Node.js 22+** (or Bun).

```bash
git clone https://github.com/jshearin01/lectura.git
cd lectura
npm install
npm run build
```

Run locally with your Gemini API key (get a free key at [Google AI Studio](https://aistudio.google.com/apikey)):

```bash
GEMINI_API_KEY="your-gemini-api-key" npm start
```

Open **http://localhost:8080** — the bundled spoken demo lecture works immediately, or click **Upload / Import** to drop in any MP4 video or MP3 audio lecture!

> **Optional Cloud Sync (Firebase Auth + Firestore):** To enable Google Sign-In and cross-device sync for transcripts and timeline Q&A markers, copy `firebase-applet-config.example.json` to `firebase-applet-config.json` with your Firebase Web App credentials and rebuild (`npm run build`). Without it, the app still runs cleanly in demo / on-device mode.

---

## 100% Offline Mode Guide (Local LLM, Text Only)

By default, Lectura uses **Cloud AI (Gemini)** with Live Voice, TTS, Web Search, and optional Firebase Cloud Sync. Whenever you want to study with **zero internet access, zero API keys, and zero cloud calls**, you can switch to **Local LLM (Offline)** mode using a model running on your own computer.

### What Changes in Offline Mode
- **Text-only streaming Q&A:** Streams responses directly from your local model (with a **Stop** button and automatic `<think>...</think>` stripping for reasoning models like DeepSeek-R1 or Qwen3). Live Voice, mic input, TTS, Web Search, Podcast RSS feeds, and Firebase Cloud Sync are all turned off.
- **Strict No-Spoilers & Local Context Budgeting:** In **No Spoilers** mode, upcoming sentences are withheld from the prompt completely so smaller local models cannot accidentally spoil later sections. You can tune the transcript window (**Compact**, **Balanced**, **Large**, or **Full**) to match your model's context size.
- **100% On-Device Storage:** Uploaded lectures, media files (`IndexedDB`), playback position, and timeline Q&A bookmarks (`localStorage`) stay strictly on your machine and can still be exported/imported as `.lectura.zip` bundles.
- **Optional Video Slide Vision:** Vision-capable local models (such as `gemma3`, `qwen2.5vl`, or `llava`) can read paused video frames; text-only models automatically fall back to the transcript.

---

### Option A: Run 100% Offline Locally (Recommended — Zero CORS, Airplane-Mode Ready)

Running Lectura's local server on your computer proxies requests to your local LLM on `localhost` with zero browser CORS configuration and works in Chrome, Firefox, and Safari even with Wi-Fi turned off.

#### 1. Start a Local LLM Server

Pick any OpenAI-compatible local model runner:

- **Ollama** (default port `11434`):
  ```bash
  ollama pull llama3.2      # or gemma3 / qwen2.5:7b
  ollama serve
  ```
- **LM Studio** (default port `1234`):
  1. Download and load a model in LM Studio.
  2. Open the **Developer** tab and click **Start Server** (`http://localhost:1234/v1`).
- **llama.cpp (`llama-server`)** (use port `8081` so it doesn't collide with Lectura's `8080`):
  ```bash
  llama-server -m /path/to/model.gguf --port 8081
  ```

#### 2. Start Lectura Locally (No API Key Required)

```bash
git clone https://github.com/jshearin01/lectura.git
cd lectura
npm install
npm run build
npm start
```

*(Optional: boot directly into Offline Mode with environment variables—no UI click needed:)*
```bash
LECTURA_OFFLINE=true LOCAL_LLM_BASE_URL="http://localhost:11434/v1" LOCAL_LLM_MODEL="llama3.2" npm start
```

#### 3. Enable Offline Mode in Lectura

1. Open **http://localhost:8080**.
2. Click **Set AI Key** (or **AI Mode**) in the top-right header.
3. Select **Local LLM (Offline)**.
4. Click a preset (**Ollama**, **LM Studio**, or **llama.cpp**), or enter your custom `http://localhost:<port>/v1` URL.
5. Click **Load Models**, pick your model from the dropdown (or type its exact name), and choose a **Transcript Context Window** (**Balanced** works well for most 8K–16K models).
6. Click **Use 100% Offline Mode**.

The header will switch to **Offline · `<model>`** and your preference will persist across refreshes. To return to the default Gemini experience at any time, click the **Offline** pill in the header → **Cloud AI (Gemini)** → **Switch to Cloud AI (Default)**.

---

### Option B: Use the Hosted App / Installed PWA with a Local LLM

If you use the hosted Cloud Run URL (or installed PWA) in Chrome or Firefox and want to talk to a local LLM running on your laptop without running `npm start`, enable CORS on your local LLM server:

- **Ollama:**
  ```bash
  OLLAMA_ORIGINS="*" ollama serve
  ```
- **LM Studio:** Enable **CORS** in the Local Server settings panel before starting the server.
- Then open **AI Mode / Set AI Key** → **Local LLM (Offline)** → enter `http://localhost:11434/v1` (or `http://localhost:1234/v1`) → **Load Models** → **Use 100% Offline Mode**.

> **Note:** For Safari or guaranteed zero-CORS airplane-mode use, use **Option A** (`npm start` locally).

---

### Adding Lectures & Transcripts Offline

When in Offline Mode, click **Upload / Import** to add local recordings:

1. **Audio/Video + Existing Transcript (Fastest):** Drop an MP4/WebM/MOV video or MP3/M4A/WAV audio file along with an `.srt`, `.vtt`, `.txt`, `.md`, or `.json` transcript (the modal defaults to **Attach / Paste** while offline).
2. **Portable Bundles:** Import any `.lectura.zip` bundle exported from another device to restore media, synced sentences, and Q&A markers in one click.
3. **Optional Local Whisper Auto-Transcription:** If you run a local OpenAI-compatible Whisper server (such as `speaches`, `faster-whisper-server`, or `whisper.cpp` exposing `/v1/audio/transcriptions`), open **AI Mode → Local LLM (Offline) → Advanced** and enter your **Local Whisper URL** (e.g. `http://localhost:8000/v1`) and model name (`whisper-1`). Lectura will then auto-transcribe local recordings completely offline.

---

## Deploy Free on Google Cloud Run (Serverless)

Lectura runs serverlessly on **Google Cloud Run** (free Starter Tier or standard GCP project) with zero Dockerfile needed.

### 1. Create a Free Google Cloud Starter Tier Project (or use your own GCP project)

```bash
gcloud alpha express projects create --no-write-metadata
PROJECT_ID=$(gcloud config get project)
REGION="us-east1"
```

### 2. Provision Firebase Web App, Firestore Enterprise DB & Google Sign-In

```bash
# Register Web App and fetch SDK config
APP_ID=$(gcloud alpha firebase apps create \
  --project="${PROJECT_ID}" --platform=web --display-name="Lectura" \
  --format="value(appId)")

gcloud alpha firebase apps sdk-config "${APP_ID}" --project="${PROJECT_ID}" \
  > firebase-applet-config.json

# Create named Firestore Enterprise database (add --free-tier-limited on Starter Tier)
gcloud firestore databases create \
  --project="${PROJECT_ID}" --database="lectura-db" --location="${REGION}" \
  --edition=enterprise --enable-firestore-data-access --enable-realtime-updates \
  --free-tier-limited

# Add "firestoreDatabaseId": "lectura-db" to firebase-applet-config.json
python3 -c "import json; p='firebase-applet-config.json'; d=json.load(open(p)); d['firestoreDatabaseId']='lectura-db'; json.dump(d,open(p,'w'),indent=2)"

# Deploy audited owner-only Firestore Security Rules
gcloud alpha firebase security-rules release "cloud.firestore/lectura-db" \
  --source=firestore.rules --project="${PROJECT_ID}"
```

### 3. Build & Deploy to Cloud Run

```bash
npm install
npm run build
npm prune --omit=dev

gcloud alpha run deploy lectura \
  --project="${PROJECT_ID}" \
  --source . --no-build --base-image=nodejs22 --run-upload \
  --region="${REGION}" --allow-unauthenticated \
  --max=1 --no-cpu-boost
```

*(On a standard billed GCP project, omit `--max=1 --no-cpu-boost` and mount your Gemini key securely from Cloud Secret Manager with `--set-secrets=GEMINI_API_KEY=gemini-api-key:latest`. On free Starter Tier where Secret Manager is unavailable, open the deployed app and tap **Set AI Key** to store your key strictly on your own device.)*

### 4. Authorize Your Cloud Run URL for Google Sign-In

```bash
SERVICE_URLS=$(gcloud run services describe lectura \
  --project="${PROJECT_ID}" --region="${REGION}" \
  --format='value(metadata.annotations."run.googleapis.com/urls")' | tr -d '[]" ')

gcloud alpha firebase auth providers enable \
  --project="${PROJECT_ID}" --app="${APP_ID}" --display-name="Lectura" \
  --support-email="$(gcloud config get account)" \
  --redirect-uris="${SERVICE_URLS},http://localhost"
```

---

## Installing as a Mobile PWA

- **iPhone / iPad (Safari):** Open your Cloud Run URL → tap **Share** → **Add to Home Screen**.
- **Android (Chrome):** Open your Cloud Run URL → tap **Install App** (or Chrome menu → **Add to Home screen**).

---

## Architecture

```text
Browser PWA (React + TypeScript + AudioWorklet + Streaming MP4 Demuxer + IndexedDB Media Cache)
  ├── Static Shell, Video/Audio Player, Canvas Frame Capture & Service Worker (/sw.js)
  ├── REST /api/chat (multimodal frame + transcript), /api/tts, /api/transcribe-chunk ──▶ Cloud Run (Express) ──▶ Gemini API
  ├── WSS  /ws/live (16kHz PCM + frame in / 24kHz PCM out + session resumption)       ──▶ Cloud Run WS Proxy  ──▶ Gemini 4 Live
  └── Firebase Web SDK (Google Sign-In + Firestore)                                   ──▶ Firestore Enterprise (lectura-db)
```

## Security

- Strict least-privilege [firestore.rules](firestore.rules): owner-only reads/writes (`ownerId == request.auth.uid`), full create/update schema and size bounds, parent lecture ownership checks on Q&A threads, server-timestamp enforcement, and default-deny catch-all.
- Zero plaintext API secrets in repository or Starter Tier env vars.

## License

MIT — see [LICENSE](LICENSE).
