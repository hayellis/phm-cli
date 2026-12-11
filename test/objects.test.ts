import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getObjectHolders, getObjectMortgages, searchObjects } from "../src/api/condominium.js";
import type { ContractHolderSummary, RentalObject } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { formatSize, holderRows, objectDetails, objectRows } from "../src/commands/objects.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("object endpoints", () => {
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

  it("searches objects like the board UI, with contacts", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchObjects(client, 1234, { text: "Gatan", objectTypes: "Parkering", limit: 5 });
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/v2/objects");
    expect([p.get("showContacts"), p.get("limit"), p.get("order")]).toEqual(["True", "5", "id asc"]);
    const filters = p.getAll("filter");
    expect(filters[0]).toMatch(/^externalId ilike %Gatan% or address\.address1 ilike %Gatan% or .*governmentApartmentNo ilike %Gatan%$/);
    expect(filters[1]).toBe("objectTypeName eq Parkering");
  });

  it("gets an object's holders and mortgages", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getObjectHolders(client, 1234, 9);
    expect(last().pathname).toBe("/api/condominium/1234/v2/contract-holders");
    expect(last().searchParams.getAll("filter")).toEqual(["rentalObject.id eq 9"]);
    expect(last().searchParams.get("order")).toBe("contractFromDate desc");
    mock.reply(200, { total: 0, results: [] });
    await getObjectMortgages(client, 1234, 9);
    expect(last().pathname).toBe("/api/condominium/1234/v2/objects/9/mortgages");
  });
});

describe("object output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const object = {
    id: 900001,
    externalId: "1001",
    apartmentNo: "12",
    governmentApartmentNo: "1103",
    address: { address1: "Gatan 1", zip: "12345", city: "Sthlm" },
    objectTypeName: "Bostadsrätt",
    apartmentTypeName: "3 RoK brf",
    size: "73.0000",
    transferFee: "1500.00",
    contacts: [
      { id: 1, name: "Anna" },
      { id: 2, name: "Bo" },
    ],
  } as RentalObject;

  it("formats list rows with holder names", () => {
    expect(objectRows([object])).toEqual([["900001", "12", "Gatan 1", "Bostadsrätt", "3 RoK brf", "73 m²", "Anna, Bo"]]);
    expect(objectRows([{ id: 1 } as RentalObject])[0]).toEqual(["1", "-", "-", "-", "-", "-", "-"]);
    expect(formatSize("n/a")).toBe("n/a m²");
    expect(formatSize("0.0000")).toBe("-");
  });

  it("shows details", () => {
    const text = plain(objectDetails(object));
    expect(text).toContain("12 (1103)");
    expect(text).toContain("Gatan 1, 12345 Sthlm");
    expect(text).not.toContain("Distrained");
  });

  it("formats holders without SSN", () => {
    const holder = {
      id: 5,
      contractRelation: "Kontraktsinnehavare",
      contractStatus: "VALID",
      contractFromDate: "2020-01-01",
      contractToDate: null,
      ownedShare: "50.00",
      rentalContact: { id: 1, name: "Anna", ssn: "19800101-1234" },
    } as unknown as ContractHolderSummary;
    const row = holderRows([holder])[0]!.map(plain);
    expect(row).toEqual(["5", "Anna", "Kontraktsinnehavare", "VALID", "2020-01-01", "-", "50 %"]);
    expect(row.join(" ")).not.toContain("19800101");
  });
});
