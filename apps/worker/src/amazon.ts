import { db } from "@chambelli/database";
import { cjClient, cjReady } from "./cj.js";
import {
  AmazonService,
  MARKETPLACES,
  SpApiClient,
  settingsFromEnv,
  spapiConfigFromEnv,
} from "@chambelli/amazon";

let running = false;

/**
 * Checks every Amazon marketplace that has live listings against CJ stock and cost.
 * Results show on the Amazon page of the dashboard; nothing is sent to Amazon from here.
 */
export async function checkAmazonListings() {
  if (running || !cjReady()) return;
  running = true;
  try {
    const cj = cjClient();
    const amazon = new AmazonService();
    for (const m of MARKETPLACES) {
      const live = await db.amazonListing.count({ where: { marketplace: m, state: "LIVE" } });
      if (!live) continue;
      const r = await amazon.checkListings(cj, settingsFromEnv(process.env, m));
      console.log(`Amazon ${m} check: ${r.checked} checked, ${r.failed} failed`);
    }
  } catch (e) {
    console.error("Amazon listing check failed", e);
  } finally {
    running = false;
  }
}

let spapi: SpApiClient | null | undefined;
/** Live SP-API client, or null when SPAPI_* is not set or points at the sandbox. */
function liveSpapi() {
  if (spapi === undefined) {
    const cfg = spapiConfigFromEnv(process.env);
    spapi = cfg && !cfg.sandbox ? new SpApiClient(cfg) : null;
  }
  return spapi;
}

let syncing = false;

/** Pulls new and cancelled Amazon orders through SP-API (live keys only). Help: docs/SP-API.md */
export async function syncAmazonOrders() {
  const api = liveSpapi();
  if (syncing || !api) return;
  syncing = true;
  try {
    const amazon = new AmazonService();
    for (const m of MARKETPLACES) {
      const r = await amazon.syncOrdersFromApi(api, m, 3);
      if (r.created || r.cancelled)
        console.log(`Amazon ${m} orders: ${r.created} new, ${r.cancelled} cancelled`);
    }
  } catch (e) {
    console.error("Amazon order sync failed", e);
  } finally {
    syncing = false;
  }
}

/**
 * Sends price/quantity changes from the CJ check to Amazon, only when SPAPI_PUSH_PRICES=true
 * (off by default: until then use the upload file on the Amazon page).
 */
export async function pushAmazonPrices() {
  const api = liveSpapi();
  if (!api || process.env.SPAPI_PUSH_PRICES !== "true") return;
  try {
    const amazon = new AmazonService();
    for (const m of MARKETPLACES) {
      const live = await db.amazonListing.count({ where: { marketplace: m, state: "LIVE" } });
      if (!live) continue;
      const r = await amazon.pushPriceQuantity(api, m, settingsFromEnv(process.env, m).currency);
      console.log(`Amazon ${m} price/qty: ${r.sent} sent, ${r.failed.length} failed`);
    }
  } catch (e) {
    console.error("Amazon price push failed", e);
  }
}
