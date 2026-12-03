import { db } from "@chambelli/database";
import { CJConnector, cjConfigured, cjTokenProvider, dbTokenStore } from "@chambelli/cj";
import { config } from "./config.js";

const opts = {
  baseUrl: config.cj.baseUrl,
  apiKey: config.cj.apiKey,
  fallbackToken: config.cj.accessToken,
};

/** True when CJ is set up on the server (CJ_API_KEY or CJ_ACCESS_TOKEN, plus CJ_API_BASE_URL). */
export const cjReady = () => cjConfigured(opts);

const token = cjTokenProvider(opts, dbTokenStore(db));

/** A CJ client whose access token renews itself when CJ_API_KEY is set. */
export function cjClient(): CJConnector {
  if (!cjReady()) throw new Error("CJ_NOT_CONFIGURED");
  return new CJConnector(token, config.cj.baseUrl);
}
