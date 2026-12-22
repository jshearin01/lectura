# Lectura

**Listen to any recorded lecture, pause mid-sentence to ask questions out loud, and resume right where you left off.**

Lectura follows your audio sentence by sentence so an AI tutor always knows everything spoken up to your exact timestamp—no copy-pasting transcripts or explaining where you are.

- **Project Site & Walkthrough:** https://jshearin01.github.io/lectura/
- **Works Everywhere:** Mobile-first web app installable to your iPhone, Android, or desktop home screen.

---

## Screenshots

![Lectura desktop workspace paused at Sentence #6 with synced transcript and No-Spoilers AI Tutor reply](docs/screenshots/desktop-study.png)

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

1. **Load a lecture or podcast:** Pick an MP3, paste any podcast RSS feed URL (or search by show name), or bring your own transcript (`.txt`, `.md`, `.srt`, `.vtt`, or `.json`). Podcast episodes with published transcripts import in seconds; others download and auto-transcribe in parallel with live progress.
2. **Listen & follow along:** Each sentence highlights in real time. Tap any sentence to rehear a tricky point, or adjust playback speed on the fly.
3. **Pause & interrupt anytime:** Tap **Ask AI** the moment something loses you. Talk back and forth out loud (hands-free) or type—your tutor already knows everything covered up to that exact second, keeps **No Spoilers** on by default, and can optionally use live **Web Search** to verify outside facts and papers.
4. **Resume right where you left off:** Tap **Resume** to pick up playback seamlessly, with your Q&A pinned on the timeline for later review. Reopen the app anytime and it returns straight to your last lecture and timestamp.

---

## Key Features

- **Exact Playback-Anchored AI Context:** The tutor always knows the full transcript *and* the exact sentence (`#N` at `MM:SS`) where you paused.
- **No Spoilers vs. Full Context Toggle:**
  - **No Spoilers:** Strictly grounds replies in sentences `1..N` (what you've heard so far) and lets you know if the speaker answers your question later.
  - **Full Context:** Connects concepts across the entire lecture.
- **Live Voice, Voice/Text Chat & Optional Web Search Grounding:**
  - **Live Voice (`gemini-4-live`):** Full-duplex 16 kHz mic capture and 24 kHz spoken responses with natural barge-in interruption and live captions over `/ws/live`.
  - **Voice & Text Chat (`gemini-3.8-flash` + Gemini TTS):** Push-to-talk speech input, typed chat, spoken replies, and switchable tutor styles (**Concise**, **Socratic**, **Deep Dive**).
  - **Optional Web Search Grounding:** Toggle **Web Search** on or off in the tutor panel (persisted across reloads) so Live Voice and Chat can query Google Search for external context, papers, and recent facts—with clickable source chips—while still respecting No Spoilers.
- **Podcast RSS Feeds & Auto-Download/Transcribe:** Search by podcast name or paste any public/private RSS feed URL, subscribe with optional auto-check for new episodes, stream episodes directly to your device, import Podcasting 2.0 `<podcast:transcript>` files instantly when present, or auto-transcribe via Lectura's parallel chunked transcriber.
- **Fast Resumable Transcription & Script Import:** Long MP3s transcribe in parallel with live percentage/ETA progress, modal lock, and checkpoint resume across refreshes—or attach an existing script to skip transcription entirely.
- **Easy Transfer Between Devices + Cloud Sync:** Sync transcripts, subscribed podcast feeds, listening progress, and timeline Q&A bookmarks via Google Sign-In, or export/import a single packaged `.lectura.zip` file to move an MP3 and transcript straight to your phone.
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

Open **http://localhost:8080** — the bundled spoken demo lecture works immediately!

> **Optional Cloud Sync (Firebase Auth + Firestore):** To enable Google Sign-In and cross-device sync for transcripts and timeline Q&A markers, copy `firebase-applet-config.example.json` to `firebase-applet-config.json` with your Firebase Web App credentials and rebuild (`npm run build`). Without it, the app still runs cleanly in demo / on-device mode.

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
Browser PWA (React + TypeScript + AudioWorklet + IndexedDB MP3 Cache)
  ├── Static Shell, Demo MP3 & Service Worker (/sw.js)
  ├── REST /api/chat, /api/tts, /api/transcribe-chunk  ──▶ Cloud Run (Node.js/Express) ──▶ Gemini API
  ├── WSS  /ws/live (16kHz PCM in / 24kHz PCM out)     ──▶ Cloud Run WebSocket Proxy   ──▶ Gemini 4 Live
  └── Firebase Web SDK (Google Sign-In + Firestore)    ──▶ Firestore Enterprise (lectura-db, owner-only rules)
```

## Security

- Strict least-privilege [firestore.rules](firestore.rules): owner-only reads/writes (`ownerId == request.auth.uid`), full create/update schema and size bounds, parent lecture ownership checks on Q&A threads, server-timestamp enforcement, and default-deny catch-all.
- Zero plaintext API secrets in repository or Starter Tier env vars.

## License

MIT — see [LICENSE](LICENSE).
