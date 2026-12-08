// Database file paths (relative to app root or native storage)
export const DB_VERSION_FILE = "/data/db-version.txt";
export const DB_BUILT_AT_FILE = "/data/db-built-at.txt";
export const BUNDLED_DB_FILE = "/data/lexiklar.db";
// Cache API bucket holding the downloaded DB on web/PWA. Also read by SSR word pages
// (src/seo/renderer.ts) to detect that offline mode is already set up.
export const WEB_DB_CACHE_NAME = "lexiklar-db-v1";
// Cache key of the DB bytes inside WEB_DB_CACHE_NAME. The service worker (vite.config.ts)
// checks it to decide whether /word/* navigations open the offline app or the SSR page.
export const WEB_DB_CACHE_KEY = "/cache/lexiklar.db";
// Server-set cookie marking "the offline DB was downloaded in this browser". Unlike
// localStorage it survives Safari's 7-day script-storage purge and quota eviction, so a
// missing DB plus this cookie means the browser removed it (see offline-marker.ts).
export const OFFLINE_MARKER_COOKIE = "lexiklar_offline";
