import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  getFirestore,
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  LectureRecord,
  PodcastFeedRecord,
  QaMessage,
  QaThreadRecord,
  TranscriptSentence,
} from '../types';

interface FirebaseAppletConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
}

const configModules = import.meta.glob('../../firebase-applet-config.json', { eager: true }) as Record<
  string,
  { default?: FirebaseAppletConfig } | FirebaseAppletConfig
>;
const firstMod = Object.values(configModules)[0];
const firebaseConfig: FirebaseAppletConfig | null = firstMod
  ? ('default' in firstMod && firstMod.default ? firstMod.default : (firstMod as FirebaseAppletConfig))
  : null;

export const isFirebaseConfigured = Boolean(firebaseConfig?.apiKey && firebaseConfig?.projectId);

let app: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

function isOfflineModeStored(): boolean {
  try {
    const raw = window.localStorage.getItem('lectura_ai_settings_v1');
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { provider?: string };
    return parsed.provider === 'local';
  } catch {
    return false;
  }
}

export function ensureFirebaseInitialized(): { auth: Auth | null; db: Firestore | null } {
  if (!isFirebaseConfigured || !firebaseConfig) {
    return { auth: null, db: null };
  }
  if (!app) {
    app = initializeApp(firebaseConfig);
    dbInstance = firebaseConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
      : getFirestore(app);
    authInstance = getAuth(app);
  }
  return { auth: authInstance, db: dbInstance };
}

export function getFirebaseAuth(): Auth | null {
  return ensureFirebaseInitialized().auth;
}

if (isFirebaseConfigured && firebaseConfig && !isOfflineModeStored()) {
  ensureFirebaseInitialized();
}

export const db = dbInstance as unknown as Firestore;
export const auth = authInstance as unknown as Auth;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: { providerId?: string | null; email?: string | null }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const u = authInstance?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid,
      email: u?.email,
      emailVerified: u?.emailVerified,
      isAnonymous: u?.isAnonymous,
      tenantId: u?.tenantId,
      providerInfo:
        u?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function getStandaloneAuthUrl(): string {
  const u = new URL(window.location.href);
  if (u.hostname === '127.0.0.1') {
    u.hostname = 'localhost';
  }
  return u.toString();
}

export function isEmbeddedIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function normalizeLocalhostForAuth(): boolean {
  if (window.location.hostname === '127.0.0.1') {
    const target = getStandaloneAuthUrl();
    window.location.replace(target);
    return true;
  }
  return false;
}

export interface SignInResult {
  user: User | null;
  needsStandaloneBrowser?: boolean;
  errorMessage?: string;
}

export async function signInWithGoogle(): Promise<SignInResult> {
  const { auth: activeAuth } = ensureFirebaseInitialized();
  if (!isFirebaseConfigured || !activeAuth) {
    return {
      user: null,
      errorMessage: 'Cloud sync requires firebase-applet-config.json. See README to connect Firebase.',
    };
  }
  if (normalizeLocalhostForAuth()) {
    return { user: null };
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(activeAuth, provider);
    return { user: result.user };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain'
    ) {
      return {
        user: null,
        needsStandaloneBrowser: true,
        errorMessage:
          code === 'auth/unauthorized-domain'
            ? 'This domain is still propagating for Google Sign-In. Wait a moment and reload, or open in a standalone browser tab.'
            : 'Sign-in popup could not complete here. Open Lectura in a browser tab to sign in.',
      };
    }
    return {
      user: null,
      errorMessage: err instanceof Error ? err.message : 'Google Sign-In failed.',
    };
  }
}

export async function signOutUser(): Promise<void> {
  if (!authInstance) return;
  await fbSignOut(authInstance);
}

function tsToMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof (val as { toMillis?: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export function subscribeUserLectures(
  uid: string,
  onData: (lectures: LectureRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const q = query(collection(activeDb, 'lectures'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: LectureRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        let sentences: TranscriptSentence[] = [];
        try {
          const parsed = JSON.parse(String(d.transcriptJson || '[]'));
          if (Array.isArray(parsed)) sentences = parsed;
        } catch {
          sentences = [];
        }
        items.push({
          id: docSnap.id,
          ownerId: String(d.ownerId || ''),
          title: String(d.title || 'Untitled Lecture'),
          speaker: String(d.speaker || ''),
          description: String(d.description || ''),
          audioFileName: String(d.audioFileName || ''),
          durationSec: Number(d.durationSec || 0),
          sentenceCount: Number(d.sentenceCount || sentences.length),
          sentences,
          lastPositionSec: Number(d.lastPositionSec || 0),
          lastSentenceIndex: Number(d.lastSentenceIndex || 0),
          createdAtMs: tsToMs(d.createdAt),
          updatedAtMs: tsToMs(d.updatedAt),
        });
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'lectures');
      } catch (e) {
        onError?.(e as Error);
      }
    }
  );
}

export function subscribeUserThreads(
  uid: string,
  onData: (threads: QaThreadRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const q = query(collection(activeDb, 'qaThreads'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: QaThreadRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        let messages: QaMessage[] = [];
        try {
          const parsed = JSON.parse(String(d.messagesJson || '[]'));
          if (Array.isArray(parsed)) messages = parsed;
        } catch {
          messages = [];
        }
        items.push({
          id: docSnap.id,
          ownerId: String(d.ownerId || ''),
          lectureId: String(d.lectureId || ''),
          anchorTimeSec: Number(d.anchorTimeSec || 0),
          anchorSentenceIndex: Number(d.anchorSentenceIndex || 0),
          anchorSentenceText: String(d.anchorSentenceText || ''),
          title: String(d.title || 'Q&A Bookmark'),
          spoilerMode: d.spoilerMode === 'full-context' ? 'full-context' : 'no-spoilers',
          tutorStyle:
            d.tutorStyle === 'socratic' || d.tutorStyle === 'deep-dive' ? d.tutorStyle : 'concise',
          interactionMode: d.interactionMode === 'live' ? 'live' : 'chat',
          messages,
          messageCount: Number(d.messageCount || messages.length),
          createdAtMs: tsToMs(d.createdAt),
          updatedAtMs: tsToMs(d.updatedAt),
        });
      });
      items.sort((a, b) => a.anchorTimeSec - b.anchorTimeSec || b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'qaThreads');
      } catch (e) {
        onError?.(e as Error);
      }
    }
  );
}

export async function createLectureDoc(
  uid: string,
  lecture: {
    id: string;
    title: string;
    speaker: string;
    description: string;
    audioFileName: string;
    durationSec: number;
    sentences: TranscriptSentence[];
  }
): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'lectures', lecture.id);
  const transcriptJson = JSON.stringify(lecture.sentences).slice(0, 699000);
  const cleanTitle = lecture.title.trim().slice(0, 200) || 'Untitled Lecture';
  try {
    await setDoc(ref, {
      ownerId: uid,
      title: cleanTitle,
      speaker: lecture.speaker.trim().slice(0, 120),
      description: lecture.description.trim().slice(0, 1000),
      audioFileName: lecture.audioFileName.trim().slice(0, 255),
      durationSec: Math.max(0, Math.min(43200, Number(lecture.durationSec) || 0)),
      sentenceCount: Math.max(1, Math.min(5000, Math.floor(lecture.sentences.length))),
      transcriptJson,
      lastPositionSec: 0,
      lastSentenceIndex: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lectures/${lecture.id}`);
  }
}

export async function updateLectureProgress(
  lectureId: string,
  lastPositionSec: number,
  lastSentenceIndex: number
): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'lectures', lectureId);
  try {
    await updateDoc(ref, {
      lastPositionSec: Math.max(0, Math.min(43200, Number(lastPositionSec.toFixed(2)))),
      lastSentenceIndex: Math.max(0, Math.min(5000, Math.floor(lastSentenceIndex))),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `lectures/${lectureId}`);
  }
}

export async function deleteLectureDoc(lectureId: string): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'lectures', lectureId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `lectures/${lectureId}`);
  }
}

export async function saveQaThreadDoc(
  uid: string,
  thread: {
    id: string;
    lectureId: string;
    anchorTimeSec: number;
    anchorSentenceIndex: number;
    anchorSentenceText: string;
    title: string;
    spoilerMode: 'no-spoilers' | 'full-context';
    tutorStyle: 'concise' | 'socratic' | 'deep-dive';
    interactionMode: 'live' | 'chat';
    messages: QaMessage[];
  },
  isNew: boolean
): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'qaThreads', thread.id);
  const messagesJson = JSON.stringify(thread.messages).slice(0, 299000);
  const basePayload = {
    title: thread.title.slice(0, 200) || 'Q&A Bookmark',
    spoilerMode: thread.spoilerMode,
    tutorStyle: thread.tutorStyle,
    interactionMode: thread.interactionMode,
    messagesJson,
    messageCount: Math.max(0, Math.min(500, thread.messages.length)),
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ...basePayload,
        ownerId: uid,
        lectureId: thread.lectureId.slice(0, 128),
        anchorTimeSec: Math.max(0, Math.min(43200, Number(thread.anchorTimeSec.toFixed(2)))),
        anchorSentenceIndex: Math.max(0, Math.min(5000, Math.floor(thread.anchorSentenceIndex))),
        anchorSentenceText: thread.anchorSentenceText.slice(0, 1000),
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }
  } catch (err) {
    handleFirestoreError(
      err,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `qaThreads/${thread.id}`
    );
  }
}

export async function deleteQaThreadDoc(threadId: string): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'qaThreads', threadId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `qaThreads/${threadId}`);
  }
}

export function subscribeUserPodcastFeeds(
  uid: string,
  onData: (feeds: PodcastFeedRecord[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const q = query(collection(activeDb, 'podcastFeeds'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: PodcastFeedRecord[] = [];
      snap.forEach((docSnap) => {
        const d = docSnap.data();
        let importedGuids: string[] = [];
        try {
          const parsed = JSON.parse(String(d.importedGuidsJson || '[]'));
          if (Array.isArray(parsed)) importedGuids = parsed.map(String);
        } catch {
          importedGuids = [];
        }
        items.push({
          id: docSnap.id,
          ownerId: String(d.ownerId || ''),
          feedUrl: String(d.feedUrl || ''),
          title: String(d.title || 'Podcast'),
          author: String(d.author || ''),
          artworkUrl: String(d.artworkUrl || ''),
          autoCheck: Boolean(d.autoCheck),
          importedGuids,
          lastCheckedAtMs: Number(d.lastCheckedAtMs || 0),
          createdAtMs: tsToMs(d.createdAt),
          updatedAtMs: tsToMs(d.updatedAt),
        });
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'podcastFeeds');
      } catch (e) {
        onError?.(e as Error);
      }
    }
  );
}

export async function createPodcastFeedDoc(
  uid: string,
  feed: {
    id: string;
    feedUrl: string;
    title: string;
    author: string;
    artworkUrl: string;
    autoCheck: boolean;
    importedGuids: string[];
  }
): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'podcastFeeds', feed.id);
  const safeGuids = feed.importedGuids.slice(-200);
  const importedGuidsJson = JSON.stringify(safeGuids).slice(0, 59000);
  const cleanArt = /^https?:\/\/\S+/i.test(feed.artworkUrl.trim()) ? feed.artworkUrl.trim().slice(0, 1000) : '';
  try {
    await setDoc(ref, {
      ownerId: uid,
      feedUrl: feed.feedUrl.trim().slice(0, 1000),
      title: feed.title.trim().slice(0, 200) || 'Podcast',
      author: feed.author.trim().slice(0, 120),
      artworkUrl: cleanArt,
      autoCheck: Boolean(feed.autoCheck),
      importedGuidsJson,
      lastCheckedAtMs: Math.floor(Date.now()),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `podcastFeeds/${feed.id}`);
  }
}

export async function updatePodcastFeedDoc(
  feedId: string,
  patch: {
    title?: string;
    author?: string;
    artworkUrl?: string;
    autoCheck?: boolean;
    importedGuids?: string[];
    lastCheckedAtMs?: number;
  }
): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'podcastFeeds', feedId);
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.title !== undefined) payload.title = patch.title.trim().slice(0, 200) || 'Podcast';
  if (patch.author !== undefined) payload.author = patch.author.trim().slice(0, 120);
  if (patch.artworkUrl !== undefined) {
    payload.artworkUrl = /^https?:\/\/\S+/i.test(patch.artworkUrl.trim())
      ? patch.artworkUrl.trim().slice(0, 1000)
      : '';
  }
  if (patch.autoCheck !== undefined) payload.autoCheck = Boolean(patch.autoCheck);
  if (patch.importedGuids !== undefined) {
    payload.importedGuidsJson = JSON.stringify(patch.importedGuids.slice(-200)).slice(0, 59000);
  }
  if (patch.lastCheckedAtMs !== undefined) {
    payload.lastCheckedAtMs = Math.max(0, Math.floor(patch.lastCheckedAtMs));
  }
  try {
    await updateDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `podcastFeeds/${feedId}`);
  }
}

export async function deletePodcastFeedDoc(feedId: string): Promise<void> {
  const activeDb = ensureFirebaseInitialized().db as Firestore;
  const ref = doc(activeDb, 'podcastFeeds', feedId);
  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `podcastFeeds/${feedId}`);
  }
}
