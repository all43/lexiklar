/**
 * Native in-app review prompt (iOS SKStoreReviewController / Android Play In-App Review).
 *
 * Asks for a rating only after the user has clearly found the app useful:
 * at least REVIEW_MIN_WORD_VIEWS word pages opened across REVIEW_MIN_DAYS
 * distinct days. Fires at most once per native app version, never on web/PWA,
 * and only while the user is calmly reading a word page (no focused search
 * field, no toast/dialog/sheet on screen).
 *
 * The OS decides whether the sheet is actually shown (iOS caps it at 3 per year),
 * so a request is recorded as "done for this version" as soon as it is sent.
 */
import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";
import { AppReview } from "@capawesome/capacitor-app-review";
import { getCached, setItem, REVIEW_STATE_KEY } from "./storage.js";
import { REVIEW_PROMPT_DELAY_MS } from "./time-constants.js";

/** Engagement threshold before asking for a rating. */
const REVIEW_MIN_WORD_VIEWS = 15;
const REVIEW_MIN_DAYS = 3;

/** Apple ID of the App Store listing (apps.apple.com/app/id6761269667). */
export const APP_STORE_ID = "6761269667";

interface ReviewState {
  /** Total word page opens. */
  views: number;
  /** Distinct local dates (YYYY-MM-DD) with at least one word page open. */
  days: string[];
  /** Native app version a review was last requested for. */
  requestedVersion: string | null;
}

function readState(): ReviewState {
  try {
    const raw = JSON.parse(getCached(REVIEW_STATE_KEY) || "{}");
    return {
      views: typeof raw.views === "number" ? raw.views : 0,
      days: Array.isArray(raw.days) ? raw.days : [],
      requestedVersion: typeof raw.requestedVersion === "string" ? raw.requestedVersion : null,
    };
  } catch {
    return { views: 0, days: [], requestedVersion: null };
  }
}

function writeState(state: ReviewState): void {
  setItem(REVIEW_STATE_KEY, JSON.stringify(state));
}

function localDate(): string {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function isEngaged(state: ReviewState): boolean {
  return state.views >= REVIEW_MIN_WORD_VIEWS && state.days.length >= REVIEW_MIN_DAYS;
}

/** True when the user is reading a word page with nothing else on screen. */
function isCalmMoment(): boolean {
  if (document.visibilityState !== "visible") return false;
  // Searching: focused text field (searchbar, report form, …)
  const active = document.activeElement;
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return false;
  if (document.querySelector(".searchbar-enabled, .searchbar-focused")) return false;
  // Any F7 toast/dialog/sheet/popup/popover, or our own update toasts
  if (document.querySelector(".modal-in, .update-toast")) return false;
  // Still on a word page in the active tab
  return !!document.querySelector(".tab-active .page-current[data-name='word']");
}

let pendingTimer: ReturnType<typeof setTimeout> | null = null;

async function requestIfStillAppropriate(): Promise<void> {
  pendingTimer = null;
  const state = readState();
  if (!isEngaged(state) || !isCalmMoment()) return;
  try {
    const { version } = await App.getInfo();
    if (state.requestedVersion === version) return;
    writeState({ ...state, requestedVersion: version });
    await AppReview.requestReview();
  } catch {
    // Review API unavailable (e.g. no Play Store) — nothing to do
  }
}

/**
 * Record a word page open and, if the engagement threshold is met, schedule a
 * review request a few seconds later (re-checked at fire time).
 */
export function recordWordViewForReview(): void {
  if (!Capacitor.isNativePlatform()) return;
  const state = readState();
  state.views += 1;
  const today = localDate();
  if (!state.days.includes(today)) {
    // Only the count of distinct days matters; keep the list short
    state.days = [...state.days, today].slice(-REVIEW_MIN_DAYS);
  }
  writeState(state);

  if (!isEngaged(state) || pendingTimer) return;
  App.getInfo()
    .then(({ version }) => {
      if (state.requestedVersion === version || pendingTimer) return;
      pendingTimer = setTimeout(requestIfStillAppropriate, REVIEW_PROMPT_DELAY_MS);
    })
    .catch(() => {});
}

/** Open the store listing (Settings → Rate Lexiklar). Native only. */
export async function openStoreListing(): Promise<void> {
  await AppReview.openAppStore({ appId: APP_STORE_ID });
}
