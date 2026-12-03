import { db } from "@chambelli/database";
import { CJConnector, cjConfigured, cjTokenProvider, dbTokenStore } from "@chambelli/cj";

const opts = {
  baseUrl: process.env.CJ_API_BASE_URL ?? "",
  apiKey: process.env.CJ_API_KEY ?? "",
  fallbackToken: process.env.CJ_ACCESS_TOKEN ?? "",
};

/** True when CJ is set up (CJ_API_KEY or CJ_ACCESS_TOKEN, plus CJ_API_BASE_URL). */
export const cjReady = () => cjConfigured(opts);

const token = cjTokenProvider(opts, dbTokenStore(db));

/** A CJ client whose access token renews itself when CJ_API_KEY is set. */
export const cjClient = () => new CJConnector(token, opts.baseUrl);

/** Renews the token ahead of time so a long sync never starts on one about to run out. */
export async function renewCjToken() {
  if (!opts.apiKey || !opts.baseUrl) return;
  try {
    await token();
  } catch (e) {
    console.error("CJ token renewal failed", e);
  }
}
