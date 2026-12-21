// App base URL used for share links and universal link detection
export const APP_BASE_URL = "https://lexiklar.app";

// CDN manifest — always holds the latest DB version info
export const MANIFEST_URL = "https://cdn.lexiklar.app/manifest.json";

// Report worker endpoint
export const REPORT_URL = "https://reports.lexiklar.app/report";

// Store listings. The same links are hardcoded in index.html (static homepage, smart
// banner, structured data) and src/seo/renderer.ts.
export const APP_STORE_ID = "6761269667";
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=app.lexiklar";
