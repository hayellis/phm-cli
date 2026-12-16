import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PhmApiError, PhmClient } from "../src/api/client.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { defaultExportDir } from "../src/commands/export.js";
import { fetchAllPages, mapPool, withRetry } from "../src/export/collect.js";
import { DETAILS, LISTS, LOOKUPS, runExport } from "../src/export/export.js";
import type { FetchFn } from "../src/http.js";
import { HttpClient } from "../src/http.js";
import { REDACTED } from "../src/redact.js";
import { tempDir } from "./helpers.js";

/** Answers by path; records every request URL. Unknown paths get 404. */
function routedFetch(routes: (url: URL) => { status?: number; body: unknown } | undefined) {
  const seen: URL[] = [];
  const fetch: FetchFn = async (input) => {
    const url = new URL(String(input));
    seen.push(url);
    const hit = routes(url);
    return new Response(JSON.stringify(hit?.body ?? { message: "not found" }), {
      status: hit ? (hit.status ?? 200) : 404,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { fetch, seen };
}

async function clientWith(fetch: FetchFn, dir: string): Promise<PhmClient> {
  const store = new TokenStore(dir);
  await store.saveTokens({ accessToken: "opaque", refreshToken: null });
  const http = new HttpClient({ baseUrl: "https://phmdigital.se", fetch });
  return new PhmClient(http, new TokenRefresher(http, store));
}

describe("fetchAllPages", () => {
  it("follows offset until a short page, keeping the query", async () => {
    const calls: [string, unknown][] = [];
    const all = Array.from({ length: 230 }, (_, i) => ({ id: i }));
    const get = async <T>(path: string, query?: [string, string][]) => {
      calls.push([path, query]);
      const q = Object.fromEntries(query ?? []);
      const offset = Number(q.offset);
      return { total: all.length, results: all.slice(offset, offset + Number(q.limit)) } as T;
    };
    const { results, total } = await fetchAllPages(get, "v2/x", [["order", "id asc"]]);
    expect([results.length, total]).toEqual([230, 230]);
    expect(calls.map(([, q]) => Object.fromEntries(q as [string, string][]).offset)).toEqual(["0", "100", "200"]);
    expect(calls[0]![1]).toContainEqual(["order", "id asc"]);
  });
});

describe("withRetry and mapPool", () => {
  it("retries server errors, not client errors", async () => {
    let calls = 0;
    const flaky = () => (++calls < 3 ? Promise.reject(new PhmApiError("GET", "/x", 503, "")) : Promise.resolve("ok"));
    expect(await withRetry(flaky, { sleep: async () => {} })).toBe("ok");
    expect(calls).toBe(3);
    let notFound = 0;
    await expect(withRetry(() => (notFound++, Promise.reject(new PhmApiError("GET", "/x", 404, ""))), { sleep: async () => {} })).rejects.toThrow();
    expect(notFound).toBe(1);
  });

  it("bounds concurrency, keeps order and collects failures", async () => {
    let inFlight = 0;
    let peak = 0;
    const { results, failures } = await mapPool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      if (n === 4) throw new Error("boom");
      return n * 10;
    });
    expect(peak).toBe(2);
    expect(results).toEqual([10, 20, 30, undefined, 50, 60]);
    expect(failures.map((f) => f.item)).toEqual([4]);
  });
});

describe("runExport", () => {
  let dir: string;
  let cleanup: () => Promise<void>;
  beforeEach(async () => ({ dir, cleanup } = await tempDir()));
  afterEach(() => cleanup());

  const page = (results: unknown[]) => ({ body: { total: results.length, results } });
  const routes = (url: URL) => {
    const p = url.pathname.replace("/api/condominium/1", "");
    if (p === "") return { body: { id: 1, name: "Brf Test" } };
    if (p === "/v2/contacts") return page([{ id: 7, name: "Anna", ssn: "19800101-1234" }]);
    if (p === "/v2/objects") return page([{ id: 9 }]);
    if (p === "/v2/invoices") return page([{ id: 11 }, { id: 12 }]);
    if (p === "/residents") return page([{ id: 3, orgUserId: 61, organizationNo: "198001011234" }, { id: 4, orgUserId: null }]);
    if (p === "/so/service-orders") return page([{ id: 21, appartmentDoorCode: "4321" }]);
    if (p === "/meetings") return page([{ id: 31 }]);
    if (LISTS.some((l) => `/${l.path}` === p)) return page([]);
    if (Object.values(LOOKUPS).some((l) => `/${l.split("?")[0]}` === p)) return { body: [] };
    if (p === "/v2/objects/9") return { body: { id: 9, rentalObjectRents: [] } };
    if (p === "/v2/objects/9/mortgages") return page([]);
    if (p === "/v2/invoices/11") return { body: { id: 11, rows: [] } };
    if (p === "/v2/invoices/12") return { status: 400, body: { message: "bad" } };
    if (p === "/so/service-orders/21/work-orders") return page([{ id: 1, serviceOrderId: 21 }]);
    if (p === "/members/61") return { body: { id: 61, organizationNo: "198001011234" } };
    if (p === "/meetings/31") return { body: { id: 31, agenda: null, participants: [], attachments: [] } };
    return undefined;
  };

  async function run(opts: { listsOnly?: boolean; includeSensitive?: boolean } = {}) {
    const { fetch, seen } = routedFetch(routes);
    const written: Record<string, unknown> = {};
    const manifest = await runExport(await clientWith(fetch, dir), 1, {
      ...opts,
      write: async (file, data) => void (written[file] = data),
      now: () => new Date("2026-12-11T00:00:00Z"),
    });
    return { manifest, written, seen };
  }

  it("exports every list without the UI's default filters, redacting by default", async () => {
    const { manifest, written, seen } = await run({ listsOnly: true });
    expect(Object.keys(written).sort()).toEqual([...LISTS.map((l) => l.file), "lookups", "manifest"].sort());
    expect(seen.filter((u) => /\/v2\/(contract-holders|objects)$|so\/service-orders$/.test(u.pathname)).every((u) => !u.searchParams.has("filter"))).toBe(true);
    expect(seen.some((u) => /\/\d+$/.test(u.pathname) && !u.pathname.endsWith("/condominium/1"))).toBe(false); // no details
    expect((written.contacts as { ssn: string }[])[0]!.ssn).toBe(REDACTED);
    expect((written.members as { organizationNo: string }[])[0]!.organizationNo).toBe(REDACTED);
    expect((written["service-orders"] as { appartmentDoorCode: string }[])[0]!.appartmentDoorCode).toBe(REDACTED);
    expect(manifest).toMatchObject({ condominium: { id: 1, name: "Brf Test" }, redacted: true, listsOnly: true });
    expect(manifest.files.invoices).toEqual({ count: 2, apiTotal: 2 });
  });

  it("keeps sensitive values when asked", async () => {
    const { written, manifest } = await run({ listsOnly: true, includeSensitive: true });
    expect((written.contacts as { ssn: string }[])[0]!.ssn).toBe("19800101-1234");
    expect(manifest.redacted).toBe(false);
  });

  it("fetches details, skips empty sub-lists and records failures without stopping", async () => {
    const { manifest, written } = await run();
    expect(Object.keys(written)).toEqual(expect.arrayContaining(DETAILS.map((d) => d.file)));
    expect(written["invoice-details"]).toEqual([{ id: 11, rows: [] }]);
    expect(written.mortgages).toEqual([]); // object without mortgages left out
    expect(written["work-orders"]).toEqual([{ serviceOrderId: 21, total: 1, results: [{ id: 1, serviceOrderId: 21 }] }]);
    expect(written["member-portal-users"]).toEqual([{ id: 61, organizationNo: REDACTED }]); // only members with a portal user
    expect(written["meeting-details"]).toEqual([{ id: 31, agenda: null, participants: [], attachments: [] }]);
    expect(manifest.failures).toEqual([{ file: "invoice-details", id: 12, message: expect.stringContaining("HTTP 400") }]);
  });
});

describe("defaultExportDir", () => {
  it("names the directory by condominium and local time", () => {
    expect(defaultExportDir(1234, new Date(2026, 11, 11, 1, 42))).toBe("phm-export-1234-20261211-0142");
  });
});
