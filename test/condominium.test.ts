import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getInvoice, getInvoices, getObjectAddresses, searchContractHolders } from "../src/api/condominium.js";
import type { ContractHolderDetail, ContractHolderSummary, InvoiceDetail } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { addressRows } from "../src/commands/addresses.js";
import { invoiceDetails, invoiceLineRows, invoiceRows, resolveInvoiceFilter } from "../src/commands/invoices.js";
import { rentRows, residentDetails, residentRows } from "../src/commands/residents.js";
import { formatAmount, pageFooter } from "../src/commands/shared.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

const plain = (s: string) => stripVTControlCharacters(s);

describe("condominium endpoints", () => {
  let cleanup: () => Promise<void>;
  let mock: ReturnType<typeof mockFetch>;
  let client: PhmClient;
  let lastUrl: () => URL;

  beforeEach(async () => {
    let dir: string;
    ({ dir, cleanup } = await tempDir());
    const store = new TokenStore(dir);
    await store.saveTokens({ accessToken: "opaque-access", refreshToken: null });
    const urls: URL[] = [];
    const inner = mockFetch();
    mock = inner;
    const http = new HttpClient({
      baseUrl: "https://phmdigital.se",
      fetch: (input, init) => {
        urls.push(new URL(String(input)));
        return inner.fetch(input, init);
      },
    });
    lastUrl = () => urls.at(-1)!;
    client = new PhmClient(http, new TokenRefresher(http, store));
  });
  afterEach(() => cleanup());

  const params = (url: URL) => url.searchParams;

  it("gets all addresses in one page", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getObjectAddresses(client, 1234);
    expect(lastUrl().pathname).toBe("/api/condominium/1234/so/object-addresses");
    expect(params(lastUrl()).get("limit")).toBe("-1");
  });

  it("searches contract holders with the C# defaults", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchContractHolders(client, 1234, { text: "Ann" });
    const p = params(lastUrl());
    expect(lastUrl().pathname).toBe("/api/condominium/1234/v2/contract-holders");
    expect(p.get("limit")).toBe("20");
    expect(p.get("offset")).toBeNull();
    expect(p.get("order")).toBe("contractFromDate desc");
    const filters = p.getAll("filter");
    expect(filters).toContain("contractRelation eq Kontraktsinnehavare");
    expect(filters).toContain("contractStatus eq VALID");
    expect(filters.at(-1)).toMatch(/^rentalContact\.name ilike %Ann% or .*rentalObject\.apartmentIdentityNumber ilike %Ann%$/);
  });

  it("drops the status filter for --all-statuses and adds facets and date range", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchContractHolders(client, 1, {
      allStatuses: true,
      objectTypes: "Bostadsrätt,Parkering",
      fromDate: "2020-01-01",
      toDate: "2020-12-31",
      limit: 5,
      offset: 10,
    });
    const p = params(lastUrl());
    expect(p.getAll("filter").some((f) => f.startsWith("contractStatus"))).toBe(false);
    expect(p.getAll("filter")).toEqual(
      expect.arrayContaining([
        "rentalObject.objectTypeName eq Bostadsrätt or rentalObject.objectTypeName eq Parkering",
        "contractFromDate ge 2020-01-01",
        "contractFromDate le 2020-12-31",
      ]),
    );
    expect([p.get("limit"), p.get("offset")]).toEqual(["5", "10"]);
  });

  it("lists invoices newest first, filtered by contract", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getInvoices(client, 1234, { rentalContractId: 7, limit: 3 });
    const p = params(lastUrl());
    expect(lastUrl().pathname).toBe("/api/condominium/1234/v2/invoices");
    expect(p.getAll("filter")).toEqual(["rentalContractId eq 7"]);
    expect([p.get("limit"), p.get("order")]).toEqual(["3", "dueDate desc"]);
  });

  it("searches invoices with the board UI's fields, combined with other filters", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getInvoices(client, 1234, { text: "4381%", rentalContractId: 7 });
    const filters = params(lastUrl()).getAll("filter");
    expect(filters[0]).toBe("rentalContractId eq 7");
    expect(filters[1]).toBe(
      "contact.name ilike %4381\\%% or contact.ssn ilike %4381\\%% or contact.externalId ilike %4381\\%% or " +
        "externalInvoiceNo ilike %4381\\%% or ocr ilike %4381\\%% or rentalContractExternalId ilike %4381\\%%",
    );
  });

  it("gets one invoice", async () => {
    mock.reply(200, { id: 9 });
    await getInvoice(client, 1234, 9);
    expect(lastUrl().pathname).toBe("/api/condominium/1234/v2/invoices/9");
  });

  it("--resident resolves to the holder's contract only", async () => {
    mock.reply(200, { id: 5, contact: { id: 11 }, rentalContract: { id: 22 } });
    expect(await resolveInvoiceFilter(client, 1234, { resident: 5 })).toEqual({ rentalContractId: 22 });
    expect(lastUrl().pathname).toBe("/api/condominium/1234/v2/contract-holders/5");
    await expect(resolveInvoiceFilter(client, 1234, { resident: 5, contract: 1 })).rejects.toThrow(/either --resident/);
  });

  it("decodes PHM error messages", async () => {
    mock.reply(403, { message: "Användaren saknar behörighet" });
    await expect(getObjectAddresses(client, 1)).rejects.toThrow("failed with HTTP 403 (Användaren saknar behörighet)");
  });
});

const contact = { id: 11, name: "Anna Andersson", email: "anna@example.se", phone: null, mobilePhone: "0701", ssn: "19800101-1234" };

describe("table rows", () => {
  it("formats addresses", () => {
    expect(addressRows([{ address: "Gatan 1", city: "Sthlm", objects: [{ objectId: 1, projectId: 2 }, { objectId: 3, projectId: 2 }] }])).toEqual([
      ["Gatan 1", "Sthlm", "1, 3"],
    ]);
    expect(addressRows([{ address: "Gatan 2", city: "Sthlm", objects: [] }])[0]![2]).toBe("-");
  });

  it("formats residents without SSN, tolerating missing fields", () => {
    const holder = {
      id: 1,
      contractFromDate: "2020-01-01",
      contractRelation: "Kontraktsinnehavare",
      contractStatus: "VALID",
      rentalContact: contact,
      rentalContract: { id: 22 },
      rentalObject: { id: 3, apartmentNo: "12", address1: "Gatan 1", objectTypeName: "Bostadsrätt" },
    } as unknown as ContractHolderSummary;
    expect(residentRows([holder])).toEqual([["1", "12", "Gatan 1", "Anna Andersson", "Bostadsrätt", "VALID", "2020-01-01"]]);
    expect(residentRows([{ ...holder, rentalObject: {} } as unknown as ContractHolderSummary])[0]![1]).toBe("-");
  });

  const detail = {
    id: 1,
    contact,
    contractFromDate: "2020-01-01",
    contractToDate: null,
    contractRelation: "Kontraktsinnehavare",
    contractStatus: "VALID",
    ownedShare: "50.00",
    rentalContract: {
      id: 22,
      contractType: "TRANSFER_AGREEMENT",
      rentalObject: {
        id: 3,
        apartmentNo: "12",
        size: "73.0000",
        address: { address1: "Gatan 1", zip: "12345", city: "Sthlm" },
        rentalObjectRents: [
          { id: 1, type: "BASE", text: "Årsavgift", amount: "5000.00", fromDate: "2026-01-01", toDate: null },
          { id: 2, type: "ADDON", text: "Gammal", amount: "100.00", fromDate: "2020-01-01", toDate: "2021-01-01" },
        ],
      },
    },
  } as unknown as ContractHolderDetail;

  it("shows resident details without SSN", () => {
    const text = plain(residentDetails(detail));
    expect(text).toContain("Anna Andersson");
    expect(text).toContain("Phone:");
    expect(text).toContain("73 m²");
    expect(text).toContain("Gatan 1, 12345 Sthlm");
    expect(text).not.toContain("19800101");
  });

  it("sums only current rent components", () => {
    const { rows, total } = rentRows(detail.rentalContract.rentalObject.rentalObjectRents, "2026-12-11");
    expect(total).toBe(5000);
    expect(rows[1]![4]).toBe("2021-01-01 (ended)");
  });

  const invoice = {
    id: 9,
    externalInvoiceNo: "438",
    ocr: "4381",
    total: "4272.00",
    balance: "0.00",
    vat: "0.00",
    dueDate: "2026-11-30",
    periodFrom: "2026-12-01",
    periodTo: "2026-12-31",
    regulationStatus: "PAID",
    contact: { id: 11, name: "Anna Andersson", ssn: "19800101-1234" },
    rentalContract: { rentalObject: { id: 3, apartmentNo: "12", address1: "Gatan 1" } },
    rows: [{ id: 1, text: "Årsavgift", total: "4150.00", vatPercentage: "0.00" }],
  } as unknown as InvoiceDetail;

  it("formats invoices, adding name and apartment when unfiltered", () => {
    expect(invoiceRows([invoice], false).map((r) => r.map(plain))).toEqual([
      ["9", "438", "2026-11-30", "2026-12-01 – 2026-12-31", formatAmount("4272.00"), formatAmount("0.00"), "PAID", "4381"],
    ]);
    expect(invoiceRows([invoice], true)[0]!.slice(2, 4)).toEqual(["Anna Andersson", "12"]);
  });

  it("shows invoice details and rows without SSN", () => {
    const text = plain(invoiceDetails(invoice));
    expect(text).toContain("Period:");
    expect(text).not.toContain("19800101");
    expect(invoiceLineRows(invoice)).toEqual([["Årsavgift", "0 %", formatAmount("4150.00")]]);
  });
});

describe("formatting", () => {
  it("formats SEK amounts the Swedish way", () => {
    expect(formatAmount("4075.5").replace(/\s/g, " ")).toBe("4 075,50 kr");
    expect(formatAmount(null)).toBe("-");
    expect(formatAmount("n/a")).toBe("n/a");
  });

  it("describes the current page", () => {
    expect(plain(pageFooter(261, 0, 20))).toBe("Showing 1–20 of 261 (next page: --offset 20)");
    expect(plain(pageFooter(21, 20, 1))).toBe("Showing 21–21 of 21");
    expect(pageFooter(5, 10, 0)).toBe("No results at offset 10 (total 5).");
  });
});
