import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { searchShareTransactions, uniqueTransactions } from "../src/api/condominium.js";
import type { ShareTransaction } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { partyList, partyRows, shareTransactionDetails, shareTransactionRows } from "../src/commands/shareTransactions.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("share transaction endpoints", () => {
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

  it("lists newest first with object, contact, date and heritage filters", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchShareTransactions(client, 1234, { text: "Anna", rentalObjectId: 1, contactId: 2, since: "2025-01-01", heritage: false });
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/v2/share-transactions");
    expect(p.get("order")).toBe("contractDate desc");
    expect(p.getAll("filter")).toEqual([
      "contacts.contact.name ilike %Anna% or rentalObject.apartmentNo ilike %Anna% or externalId ilike %Anna%",
      "rentalObject.id eq 1",
      "contacts.contact.id eq 2",
      "contractDate ge 2025-01-01",
      "isHeritage eq false",
    ]);
  });
});

describe("share transaction output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const inheritance = {
    id: 2,
    externalId: "900005",
    contractDate: "2020-01-15",
    accessionDate: "2020-01-15",
    purchasePrice: "1000000.00",
    isHeritage: true,
    rentalObject: { id: 9, apartmentNo: "72" },
    buyerRentalContract: { id: 5, status: "VALID" },
    sellerRentalContract: { id: 5, status: "VALID" },
    contacts: [
      { type: "SELLER", share: "-50.00", contact: { id: 1, name: "Anna", ssn: "19800101-1234" } },
      { type: "SELLER", share: "50.00", contact: { id: 2, name: "Bo", ssn: "19810101-1234" } },
      { type: "BUYER", share: "100.00", contact: { id: 2, name: "Bo", ssn: "19810101-1234" } },
    ],
  } as ShareTransaction;
  const firstSale = { ...inheritance, id: 1, isHeritage: false, sellerRentalContract: null, contacts: [] } as ShareTransaction;

  it("lists sellers and buyers with their recorded shares", () => {
    expect(partyList(inheritance, "SELLER")).toBe("Anna (-50 %), Bo (50 %)");
    expect(partyList(inheritance, "BUYER")).toBe("Bo (100 %)");
    expect(partyList(firstSale, "SELLER")).toBe("-");
    const row = shareTransactionRows([inheritance])[0]!.map(plain);
    expect(row.slice(0, 5)).toEqual(["2", "2020-01-15", "2020-01-15", "72", "inheritance"]);
    expect(shareTransactionRows([inheritance], false)[0]).toHaveLength(7);
  });

  it("shows details and parties without SSN", () => {
    const text = plain(shareTransactionDetails(inheritance)) + partyRows(inheritance).flat().join(" ");
    expect(text).toMatch(/Kind:\s+inheritance/);
    expect(text).not.toMatch(/19800101|19810101/);
    expect(plain(shareTransactionDetails(firstSale))).toContain("first registered owner");
  });

  it("drops repeated transactions", () => {
    expect(uniqueTransactions([inheritance, firstSale, inheritance]).map((t) => t.id)).toEqual([2, 1]);
  });
});
