const storeName = "readings";
const maxReadings = 24;
const maxReadingBytes = 1024 * 1024;
export const preferenceCookie = /^(?:horas(?:p|g[ocp]?)|missa(?:p|pc|g[oc]?)|completed)$/;
type SavedReading = {html: string; cookies?: string[]};

function openCache(): Promise<IDBDatabase | undefined> {
  return new Promise(resolve => {
    const request = indexedDB.open("pp-officium-readings", 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const readings = request.result.createObjectStore(storeName, {keyPath:"key"});
      readings.createIndex("savedAt", "savedAt");
    };
    request.onblocked = () => {
      blocked = true;
      resolve(undefined);
    };
    request.onerror = () => resolve(undefined);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      if (blocked) db.close();
      else resolve(db);
    };
  });
}

export function readingDay() {
  const now = new Date();
  // The CGI uses the runtime's day and the original page also checks the user's day.
  return [now.toISOString().slice(0, 10), now.getFullYear(), now.getMonth(), now.getDate()].join("/");
}

export function hasSetup(page: string, query: string) {
  const value = new URLSearchParams(query).get(page.startsWith("horas/") ? "setup" : "setupm");
  return /(?:^|;;;)(?:generalc?|parameters);;;\$/.test(value ?? "");
}

export function readingPreferences(page: string, query: string, cookies: string) {
  // CGI reads cookies by name. Preserve the order of a repeated name while
  // allowing the browser to reorder distinct names when saving preferences.
  const office = page.startsWith("horas/");
  // An explicit setup replaces the general and parameter cookies in CGI.
  const names = hasSetup(page, query) ? (office ? ["completed"] : []) : office
    ? ["horasp", "horasg" + page.slice(6, 7).toLowerCase(), "completed"]
    : page === "missa/Cmissa.pl" ? ["missapc", "missagc"] : ["missap", "missag"];
  return cookies.split(/;\s*/).filter(cookie => names.includes(cookie.split("=", 1)[0])).sort((first, second) => {
    const a = first.split("=", 1)[0];
    const b = second.split("=", 1)[0];
    return a < b ? -1 : a > b ? 1 : 0;
  }).join("; ");
}

export async function readingKey(cache: {account: string; version: string}, page: string, query: string, day: string, preferences: string) {
  try {
    const input = new TextEncoder().encode(JSON.stringify([cache.account, cache.version, page, query, day, preferences]));
    const digest = await crypto.subtle.digest("SHA-256", input);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return undefined;
  }
}

export async function cachedReading(key: string): Promise<SavedReading | undefined> {
  let db: IDBDatabase | undefined;
  try {
    db = await openCache();
    if (!db) return undefined;
    const request = db.transaction(storeName).objectStore(storeName).get(key);
    return await new Promise(resolve => {
      request.onsuccess = () => resolve(typeof request.result?.html === "string" ? request.result : undefined);
      request.onerror = () => resolve(undefined);
    });
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

export async function storeReading(key: string, reading: SavedReading) {
  if (new Blob([reading.html, ...(reading.cookies ?? [])]).size > maxReadingBytes) return false;
  let db: IDBDatabase | undefined;
  try {
    db = await openCache();
    if (!db) return false;
    const transaction = db.transaction(storeName, "readwrite");
    const readings = transaction.objectStore(storeName);
    readings.put({key, ...reading, savedAt:Date.now()});
    const keys = readings.index("savedAt").getAllKeys();
    keys.onsuccess = () => {
      for (const old of keys.result.slice(0, Math.max(0, keys.result.length - maxReadings))) readings.delete(old);
    };
    return await new Promise<boolean>(resolve => {
      transaction.oncomplete = () => resolve(true);
      transaction.onabort = () => resolve(false);
    });
  } catch {
    // Browser storage is optional for reading.
    return false;
  } finally {
    db?.close();
  }
}
