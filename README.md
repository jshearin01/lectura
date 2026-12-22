# Lectura

**Listen to recorded MP3 lectures with a synced interactive transcript, pause at any sentence, and have a live voice or text conversation with an AI tutor anchored to your exact playback timestamp.**

- **Project Site & Deploy Guide:** https://jshearin01.github.io/lectura/
- **Built-in Demo & Mobile PWA:** Works on iOS Safari, Android Chrome, and Desktop — installable directly to your home screen.

---

## Key Features

- **Exact Playback-Anchored AI Context:** The tutor always knows the full transcript *and* the exact sentence (`#N` at `MM:SS`) where you paused.
- **No Spoilers vs. Full Context Toggle:**
  - **No Spoilers:** Strictly grounds replies in sentences `1..N` (what you've heard so far) and warns before revealing upcoming conclusions.
  - **Full Context:** Synthesizes concepts across the entire lecture.
- **Two Voice & Chat Modes:**
  - **Live Voice (`gemini-4-live`):** Full-duplex 16 kHz mic capture (`AudioWorklet`) and 24 kHz audio playback with natural barge-in interruption and live captions over `/ws/live`.
  - **Voice & Text Chat (`gemini-3.8-flash` + Gemini TTS):** Push-to-talk speech recognition (with server-side audio transcription fallback for every browser), typed chat, spoken replies, and switchable tutor styles (**Concise**, **Socratic**, **Deep Dive**).
- **Fast Parallel Resumable MP3 Transcription:** Long MP3s are sliced cleanly on MPEG frame-sync boundaries and transcribed across parallel workers with live percentage/ETA progress, modal lock, and automatic checkpoint resume across page refreshes.
- **Multi-Format Transcript Import:** Skip transcription entirely by attaching `.json`, `.srt`, `.vtt`, `.txt`, or `.md` lecture scripts (auto-scales timestamps to match your MP3's exact duration).
- **Zero-Cost Local Audio + Portable `.lectura.zip` Bundles:** Large MP3 files stay fast in on-device IndexedDB while transcripts, playback bookmarks, and timeline Q&A threads sync via Google Sign-In + Firestore. Export any lecture as a single standard `.lectura.zip` (MP3 + transcript + Q&As) to AirDrop/share to your phone and re-import in one tap.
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
