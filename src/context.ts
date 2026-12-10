import { PhmClient } from "./api/client.js";
import { TokenRefresher } from "./auth/tokenRefresher.js";
import { TokenStore } from "./auth/tokenStore.js";
import { type PhmOptions, loadOptions } from "./config.js";
import { HttpClient } from "./http.js";

/** Everything a command needs, wired from the environment. */
export interface PhmContext {
  options: PhmOptions;
  store: TokenStore;
  http: HttpClient;
  refresher: TokenRefresher;
  client: PhmClient;
}

export function createContext(options: PhmOptions = loadOptions()): PhmContext {
  const seed = options.accessToken
    ? { accessToken: options.accessToken, refreshToken: options.refreshToken ?? null, condominiumId: options.envCondominiumId ?? null }
    : undefined;
  const store = new TokenStore(options.configDir, seed);
  const http = new HttpClient({ baseUrl: options.baseUrl, verbose: options.verbose });
  const refresher = new TokenRefresher(http, store);
  return { options, store, http, refresher, client: new PhmClient(http, refresher) };
}

/** --condo flag, then $PHM_CONDOMINIUM_ID, then the condominium chosen at login, then 1234. */
export async function resolveCondominiumId(ctx: PhmContext, flag?: number): Promise<number> {
  if (flag !== undefined) return flag;
  if (ctx.options.envCondominiumId !== undefined) return ctx.options.envCondominiumId;
  return (await ctx.store.getTokens())?.condominiumId ?? ctx.options.defaultCondominiumId;
}
