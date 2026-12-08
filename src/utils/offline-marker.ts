/**
 * Web/PWA only: remembers that the offline DB was downloaded in this browser, so that
 * when the DB later disappears from the Cache API we can tell the user the browser
 * removed it (storage pressure, Safari's 7-day purge of script-writable storage)
 * instead of silently showing the first-run download prompt again.
 *
 * The marker is a cookie set by the server (`functions/api/offline-marker.ts`):
 * script-writable storage (localStorage, IndexedDB, JS-set cookies in Safari) is wiped
 * together with the Cache API, but server-set first-party cookies are not.
 */

import { OFFLINE_MARKER_COOKIE } from "./db-paths.js";

export function hasOfflineDbMarker(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split(";").some((c) => c.trim() === `${OFFLINE_MARKER_COOKIE}=1`);
}

/**
 * Call after a successful DB download. Sets the marker cookie and asks the browser to
 * keep our storage persistent (best effort — the browser decides).
 */
export function markOfflineDbInstalled(): void {
  fetch("/api/offline-marker", { method: "POST" }).catch(() => {
    // Offline or dev server without Pages Functions — eviction notice just won't show.
  });
  navigator.storage?.persist?.().catch(() => {});
}

/** Call when the app itself removes the DB (user action, corruption, schema bump). */
export function clearOfflineDbMarker(): void {
  if (typeof document === "undefined") return;
  document.cookie = `${OFFLINE_MARKER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}
