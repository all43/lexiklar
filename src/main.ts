import { createApp } from "vue";
import { Capacitor } from "@capacitor/core";

// Mark web context early so CSS can scope the dvh keyboard fix to web-only.
// On native (Capacitor), dvh tracks the WKWebView visual viewport which shrinks
// when the keyboard pushes content, breaking the layout differently.
if (!Capacitor.isNativePlatform()) {
  document.documentElement.classList.add("is-web");
}

// Framework7 CSS
import "framework7/css/bundle";

// Framework7 icons
import "framework7-icons/css/framework7-icons.css";

// Custom app styles
import "./css/app.css";

// Framework7 core + Vue plugin
import Framework7 from "framework7/lite-bundle";
// @ts-expect-error — framework7-vue bundle exports registerComponents but its .d.ts doesn't declare it
import Framework7Vue, { registerComponents } from "framework7-vue/bundle";

// Init Framework7 Vue plugin
Framework7.use(Framework7Vue);

// Persistent storage (Capacitor Preferences with sync cache)
import { initStorage, getCached, setItem, AUTO_CHECK_UPDATES_KEY, LAST_UPDATE_CHECK_KEY } from "./utils/storage.js";
import { initLocale } from "./js/i18n.js";
import { initDevice } from "./utils/device.js";

// Database
import { initDb, checkForUpdates, getDbDownloadSize } from "./utils/db.js";
import { pendingDbUpdate, dbReady, dbDownloadNeeded, dbDownloadSize, dbEvicted } from "./utils/db-update-state.js";
import { hasOfflineDbMarker } from "./utils/offline-marker.js";

// Live update (Capawesome — native only)
import { notifyReady, checkAppUpdate, pendingAppUpdate } from "./utils/live-update.js";

// Import root App component
import App from "./App.vue";

// Wrap initialization in async IIFE to avoid top-level await.
// Top-level await in main.ts causes a circular dependency deadlock in Chrome:
// index.js (TLA paused) ← web-*.js (Capacitor) ← index.js (still paused).
(async () => {
  await initStorage();
  initLocale();
  await initDevice();
  try {
    await initDb();
    dbReady.value = true;
  } catch (err) {
    if (err instanceof Error && err.message === "download-needed") {
      dbDownloadNeeded.value = true;
      dbEvicted.value = hasOfflineDbMarker();
      getDbDownloadSize().then(size => { dbDownloadSize.value = size; });
    } else {
      console.error("Database initialization failed:", err);
    }
    // App still mounts — SearchPage shows a download prompt
  }

  // Deep-link support: seed browser history with "/" so the back button
  // returns to home instead of leaving the app.
  // Also handles `/?launch=/word/...` handoff from SSR word pages and strips
  // the `/de` SSR locale prefix (`/de/word/...` -> `/word/...`) before F7 routes.
  const stripDeWordPrefix = (p: string) => (p.startsWith("/de/word/") ? p.slice(3) : p);
  const searchParams = new URLSearchParams(window.location.search);
  const rawLaunch = searchParams.get("launch");
  const launchParam = rawLaunch !== null ? stripDeWordPrefix(rawLaunch) : null;
  const isValidLaunch =
    launchParam !== null &&
    !launchParam.startsWith("//") &&
    (launchParam.startsWith("/word/") ||
      launchParam.startsWith("/search/") ||
      launchParam.startsWith("/grammar/"));

  const useLaunch =
    isValidLaunch && (dbReady.value || launchParam.startsWith("/grammar/"));

  const path = useLaunch ? launchParam.split("?")[0] : stripDeWordPrefix(window.location.pathname);
  const fullUrl = useLaunch ? launchParam : path + window.location.search;
  if (path.startsWith("/word/") || path.startsWith("/search/") || path.startsWith("/grammar/")) {
    window.history.replaceState(null, "", "/");
    // For grammar subpages, insert the /grammar/ index as an intermediate history entry
    // so that pressing back from e.g. /grammar/noun-gender/ lands on /grammar/ (not /).
    if (path.startsWith("/grammar/") && path !== "/grammar/") {
      window.history.pushState(null, "", "/grammar/");
    }
    window.history.pushState(null, "", fullUrl);
  }

  const app = createApp(App);
  registerComponents(app);
  app.mount("#app");

  // Notify Capawesome that current bundle is stable (prevents rollback)
  notifyReady();

  // Non-blocking background check for updates (throttled to once per 24h)
  const autoCheck = getCached(AUTO_CHECK_UPDATES_KEY) !== "0"; // on by default
  if (autoCheck) {
    const UPDATE_CHECK_INTERVAL = 24 * 60 * 60 * 1000; // 24 hours
    const lastCheck = Number(getCached(LAST_UPDATE_CHECK_KEY)) || 0;
    if (Date.now() - lastCheck > UPDATE_CHECK_INTERVAL) {
      checkForUpdates().then((info) => {
        setItem(LAST_UPDATE_CHECK_KEY, String(Date.now()));
        if (info?.available) pendingDbUpdate.value = info;
      }).catch(() => { /* silent — network may be unavailable */ });
    }

    // Non-blocking check for app shell updates (native only)
    checkAppUpdate().then((info) => {
      if (info?.available) pendingAppUpdate.value = info;
    }).catch(() => { /* silent */ });
  }
})();
