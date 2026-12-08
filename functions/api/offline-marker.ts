/**
 * POST /api/offline-marker — sets the long-lived `lexiklar_offline=1` cookie after the
 * web app downloads the offline DB. Server-set so it survives browser storage eviction;
 * see src/utils/offline-marker.ts. Removal is done client-side via document.cookie.
 */

import { OFFLINE_MARKER_COOKIE } from "../../src/utils/db-paths";

// 400 days — the maximum cookie lifetime Chrome allows.
const MAX_AGE = 400 * 24 * 60 * 60;

export async function onRequestPost(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      "Set-Cookie": `${OFFLINE_MARKER_COOKIE}=1; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax; Secure`,
      "Cache-Control": "no-store",
    },
  });
}
