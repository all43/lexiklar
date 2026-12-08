/**
 * Reactive global state for DB update availability and readiness.
 * Shared between main.ts (sets it) and DbUpdatePrompt.vue / SearchPage (reads it).
 */

import { ref } from "vue";
import type { UpdateInfo } from "./db.js";

export const pendingDbUpdate = ref<UpdateInfo | null>(null);

/** True once initDb() completes successfully. */
export const dbReady = ref(false);

/** True when DB is not bundled/cached and needs user-confirmed download. */
export const dbDownloadNeeded = ref(false);

/**
 * Web only: the offline DB had been downloaded in this browser but is gone now —
 * the browser evicted it. Drives the "your offline dictionary was removed" notice.
 */
export const dbEvicted = ref(false);

/** Compressed download size in bytes from manifest, null until fetched. */
export const dbDownloadSize = ref<number | null>(null);

/** True when a new service worker is waiting to activate. */
export const swUpdatePending = ref(false);
