import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getServiceOrderStatusSummary, getWorkOrders, searchServiceOrders } from "../src/api/condominium.js";
import type { ServiceOrder } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import {
  commentLines,
  oneLine,
  serviceOrderDetails,
  serviceOrderRows,
  summaryLine,
} from "../src/commands/serviceOrders.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("service order endpoints", () => {
  let cleanup: () => Promise<void>;
  let mock: ReturnType<typeof mockFetch>;
  let client: PhmClient;
  const urls: URL[] = [];
  const last = () => urls.at(-1)!;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = await tempDir());
    const store = new TokenStore(dir);
    await store.saveTokens({ accessToken: "opaque", refreshToken: null });
    mock = mockFetch();
    const http = new HttpClient({
      baseUrl: "https://phmdigital.se",
      fetch: (input, init) => (urls.push(new URL(String(input))), mock.fetch(input, init)),
    });
    client = new PhmClient(http, new TokenRefresher(http, store));
  });
  afterEach(() => cleanup());

  it("lists the board UI's default types, newest first", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchServiceOrders(client, 1234);
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/so/service-orders");
    expect(p.getAll("filter")).toEqual(["type eq SERVICE_ORDER or type eq ADD_ON_ORDER"]);
    expect([p.get("limit"), p.get("order")]).toEqual(["20", "externalCreatedAt desc"]);
  });

  it("adds search, status, object and a full-timestamp since filter", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchServiceOrders(client, 1234, { text: "fläkt", statuses: "ONGOING", objectId: 5, since: "2026-11-01", types: "RECURING_ORDER" });
    const filters = last().searchParams.getAll("filter");
    expect(filters[0]).toBe("type eq RECURING_ORDER");
    expect(filters[1]).toMatch(/^title ilike %fläkt% or description ilike %fläkt% or .*object\.address ilike %fläkt%$/);
    expect(filters.slice(2)).toEqual(["status eq ONGOING", "objectId eq 5", "externalCreatedAt ge 2026-11-01T00:00:00Z"]);
    expect(() => searchServiceOrders(client, 1234, { since: "2026-13-01" })).toThrow(/yyyy-mm-dd/);
  });

  it("gets work orders and the status summary", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getWorkOrders(client, 1234, 9);
    expect(last().pathname).toBe("/api/condominium/1234/so/service-orders/9/work-orders");
    expect(last().searchParams.get("limit")).toBe("-1");
    mock.reply(200, { COMPLETED: 3, ONGOING: 1, NEW: 0, total: 4 });
    expect(await getServiceOrderStatusSummary(client, 1234)).toMatchObject({ total: 4 });
    expect(last().pathname).toBe("/api/condominium/1234/so/service-orders/status-summary");
  });
});

describe("service order output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const order = {
    id: 9,
    registrationNumber: "900006",
    type: "SERVICE_ORDER",
    status: "ONGOING",
    priority: "MEDIUM",
    title: "Lysrör\ntrasigt",
    externalCreatedAt: "2026-12-03T08:00:00Z",
    objectId: 900007,
    object: { id: 900007, address: "Gatan 1", zip: "12345", city: "Sthlm" },
    appartmentNumber: "1003",
    appartmentDoorCode: "4321",
    appartmentMasterKey: "MASTERKEY-99",
    reporterName: "Anna",
    reporterSsn: "19800101-1234",
    comments: [
      { id: 1, serviceOrderId: 9, text: "Första\nandra rad", salesName: "FN", externalCreatedAt: "2026-12-10T09:00:00Z", isVisible: true },
      { id: 2, serviceOrderId: 9, text: "dold", salesName: "X", isVisible: false },
    ],
  } as ServiceOrder;

  it("formats list rows on one line", () => {
    expect(serviceOrderRows([order]).map((r) => r.map(plain))).toEqual([
      ["9", "900006", "2026-12-03", "ONGOING", "MEDIUM", "Lysrör trasigt", "Gatan 1", "1003"],
    ]);
    expect(oneLine("x".repeat(60), 10)).toBe(`${"x".repeat(9)}…`);
  });

  it("never prints door codes, master keys or the reporter's SSN", () => {
    const text = plain(serviceOrderDetails(order) + commentLines(order));
    expect(text).toContain("Gatan 1, 12345 Sthlm");
    for (const secret of ["4321", "MASTERKEY-99", "19800101"]) expect(text).not.toContain(secret);
  });

  it("shows visible comments in full with indented continuation lines", () => {
    expect(plain(commentLines(order))).toBe("2026-12-10  FN  Första\n                andra rad");
  });

  it("summarises statuses, skipping zero counts", () => {
    expect(plain(summaryLine({ COMPLETED: 361, ONGOING: 5, NEW: 0, total: 366 }))).toBe("COMPLETED 361, ONGOING 5 (total 366)");
  });
});
