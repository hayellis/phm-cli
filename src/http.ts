import dns from "node:dns";

// phmdigital.se publishes two IPv6 addresses and one of them blackholes TCP connections.
// Resolve IPv4 first (IPv6 stays as fallback) so requests don't hang on the dead peer.
dns.setDefaultResultOrder("ipv4first");

export type FetchFn = typeof fetch;

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD";

export interface RequestOptions {
  method?: HttpMethod;
  body?: unknown;
  bearerToken?: string;
  cookies?: Map<string, string>;
  timeoutMs?: number;
  accept?: string;
}

export interface HttpClientOptions {
  baseUrl: string;
  fetch?: FetchFn;
  verbose?: boolean;
  log?: (line: string) => void;
}

/** Thin fetch wrapper: base URL, JSON bodies, `Accept-Language: se`, manual cookie jar, timeouts. */
export class HttpClient {
  private readonly fetchFn: FetchFn;
  private readonly log: (line: string) => void;

  constructor(private readonly opts: HttpClientOptions) {
    this.fetchFn = opts.fetch ?? fetch;
    this.log = opts.log ?? ((line) => process.stderr.write(`${line}\n`));
  }

  async request(path: string, options: RequestOptions = {}): Promise<Response> {
    const method = options.method ?? (options.body === undefined ? "GET" : "POST");
    const headers = new Headers({ "Accept-Language": "se", Accept: options.accept ?? "application/json" });
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    if (options.bearerToken) headers.set("Authorization", `Bearer ${options.bearerToken}`);
    if (options.cookies && options.cookies.size > 0) {
      headers.set("Cookie", [...options.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    }

    const url = new URL(path, this.opts.baseUrl);
    if (url.origin !== new URL(this.opts.baseUrl).origin) {
      // Never send PHM credentials to another host.
      throw new Error(`Refusing to call ${url.origin}: only ${this.opts.baseUrl} is allowed.`);
    }
    if (this.opts.verbose) this.log(`[phm] ${method} ${url.pathname}${url.search}`);
    const started = performance.now();
    const response = await this.fetchFn(url, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
    });
    if (this.opts.verbose) {
      this.log(`[phm]   -> ${response.status} in ${Math.round(performance.now() - started)}ms`);
    }
    if (options.cookies) captureCookies(response, options.cookies);
    return response;
  }
}

export function captureCookies(response: Response, cookies: Map<string, string>): void {
  for (const setCookie of response.headers.getSetCookie()) {
    const pair = setCookie.split(";", 1)[0] ?? "";
    const sep = pair.indexOf("=");
    if (sep <= 0) continue;
    cookies.set(pair.slice(0, sep).trim(), pair.slice(sep + 1).trim());
  }
}
