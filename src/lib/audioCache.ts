const DB_NAME = 'LecturaAudioCache';
const STORE_NAME = 'audioBlobs';
const DB_VERSION = 1;

// In-memory session fallback so very large MP4 videos still play immediately
// even if browser IndexedDB quota is exceeded.
const memoryBlobs = new Map<string, Blob>();

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local media cache'));
  });
}

/**
 * Store a local audio or video Blob in memory and attempt persistent IndexedDB caching.
 * Returns true if persisted to IndexedDB, or false if kept in memory for this session only.
 */
export async function saveAudioBlob(lectureId: string, blob: Blob): Promise<boolean> {
  memoryBlobs.set(lectureId, blob);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(blob, lectureId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return true;
  } catch (err) {
    console.warn('Could not persist media file in IndexedDB (kept in session memory):', err);
    return false;
  }
}

export async function getAudioBlob(lectureId: string): Promise<Blob | null> {
  const mem = memoryBlobs.get(lectureId);
  if (mem) return mem;
  try {
    const db = await openDb();
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(lectureId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return blob;
  } catch {
    return null;
  }
}

export async function deleteAudioBlob(lectureId: string): Promise<void> {
  memoryBlobs.delete(lectureId);
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(lectureId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export async function listCachedAudioIds(): Promise<Set<string>> {
  const result = new Set<string>();
  for (const key of memoryBlobs.keys()) {
    if (!key.startsWith('__pending_')) result.add(key);
  }
  try {
    const db = await openDb();
    const keys = await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map(String));
      req.onerror = () => reject(req.error);
    });
    db.close();
    for (const k of keys) {
      if (!k.startsWith('__pending_')) result.add(k);
    }
  } catch {
    // ignore
  }
  return result;
}
