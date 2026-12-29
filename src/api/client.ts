import type { HttpClient, HttpMethod } from "../http.js";
import { PhmAuthError } from "../auth/errors.js";
import type { TokenRefresher } from "../auth/tokenRefresher.js";

export class PhmApiError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly body: string,
  ) {
    const detail = errorDetail(body);
    super(`${method} ${path} failed with HTTP ${status}${detail ? ` (${detail})` : ""}`);
    this.name = "PhmApiError";
  }
}

/** PHM errors are JSON like {"message": "..."} or {"errors": {...}}; show them decoded. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { message?: unknown; errors?: unknown };
    if (typeof parsed.message === "string") return parsed.message;
    if (parsed.errors) return JSON.stringify(parsed.errors).slice(0, 300);
  } catch {
    // not JSON
  }
  return body.trim().slice(0, 300);
}

export type QueryValue = string | number | boolean;

export interface ApiRequest {
  method?: HttpMethod;
  /** Appended as query parameters; repeated keys (e.g. several `filter`s) use an array. */
  query?: Record<string, QueryValue | QueryValue[] | undefined> | [string, string][];
  body?: unknown;
  timeoutMs?: number;
  accept?: string;
}

/**
 * Authenticated PHM Digital API client: attaches the access token (refreshing it when it is about
 * to expire) and, on a 401, forces one refresh and retries the request once.
 */
export class PhmClient {
  constructor(
    private readonly http: HttpClient,
    private readonly refresher: TokenRefresher,
  ) {}

  /** Sends the request and returns the raw response, whatever its status. */
  async request(path: string, req: ApiRequest = {}): Promise<Response> {
    const url = withQuery(path, req.query);
    const token = await this.refresher.getValidAccessToken();
    if (!token) throw new PhmAuthError("Not logged in. Run 'phm-cli login'.");

    const send = (bearerToken: string) =>
      this.http.request(url, {
        method: req.method,
        body: req.body,
        bearerToken,
        timeoutMs: req.timeoutMs ?? 60_000,
        accept: req.accept,
      });

    const response = await send(token);
    if (response.status !== 401) return response;

    const refreshed = await this.refresher.getValidAccessToken({ forceRefresh: true, failedAccessToken: token });
    if (!refreshed || refreshed === token) return response;
    await response.body?.cancel();
    return send(refreshed);
  }

  /** Sends the request and parses the JSON response; throws PhmApiError on a non-2xx status. */
  async json<T>(path: string, req: ApiRequest = {}): Promise<T> {
    const response = await this.request(path, req);
    const text = await response.text();
    if (!response.ok) throw new PhmApiError(req.method ?? (req.body === undefined ? "GET" : "POST"), path, response.status, text);
    return (text ? JSON.parse(text) : null) as T;
  }

  get<T>(path: string, query?: ApiRequest["query"]): Promise<T> {
    return this.json<T>(path, { query });
  }
}

export function withQuery(path: string, query: ApiRequest["query"]): string {
  if (!query) return path;
  const entries: [string, string][] = Array.isArray(query)
    ? query
    : Object.entries(query).flatMap(([k, v]) =>
        v === undefined ? [] : (Array.isArray(v) ? v : [v]).map((x): [string, string] => [k, String(x)]),
      );
  if (entries.length === 0) return path;
  const sep = path.includes("?") ? "&" : "?";
  return path + sep + new URLSearchParams(entries).toString();
}
