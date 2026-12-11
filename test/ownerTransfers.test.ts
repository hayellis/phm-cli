import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getOwnerTransferBuyers, searchOwnerTransfers } from "../src/api/condominium.js";
import type { OwnerTransfer } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { signerRows, transferDetails, transferRows } from "../src/commands/ownerTransfers.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("owner transfer endpoints", () => {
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

  it("lists transfers newest first with search, status and object filters", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchOwnerTransfers(client, 1234, { text: "SK", statuses: "REGISTERED", rentalObjectId: 9 });
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/owner-transfers");
    expect(p.get("order")).toBe("createdAt desc");
    expect(p.getAll("filter")).toEqual([
      "brokerName ilike %SK% or brokerCompanyName ilike %SK% or rentalObjectApartmentNo ilike %SK% or rentalObjectApartmentIdentityNumber ilike %SK%",
      "status eq REGISTERED",
      "rentalObjectId eq 9",
    ]);
  });

  it("gets buyers", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getOwnerTransferBuyers(client, 1234, 7);
    expect(last().pathname).toBe("/api/condominium/1234/owner-transfers/7/buyers");
  });
});

describe("owner transfer output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const transfer = {
    id: 7,
    status: "REGISTERED",
    rentalObjectId: 9,
    rentalObject: { id: 9, apartmentNo: "20", address1: "Gatan 1", apartmentIdentityNumber: "438-1-0020" },
    price: "0.00",
    contractDate: "2026-10-27",
    accessionDate: "2026-11-27",
    brokerName: "Mäklare",
    brokerCompanyName: "Byrån AB",
    brokerSsn: "19700101-1111",
    isSellerWithoutDebt: true,
    signers: [{ id: 1, orgUserId: 2, name: "Styrelse", role: "SIGNER", email: "s@example.se", ssn: "19800101-1234" }],
  } as OwnerTransfer;

  it("lists transfers, treating a zero price as unknown", () => {
    expect(transferRows([transfer]).map((r) => r.map(plain))).toEqual([
      ["7", "REGISTERED", "20", "Gatan 1", "2026-10-27", "2026-11-27", "-", "Byrån AB"],
    ]);
    expect(plain(transferRows([{ ...transfer, price: "2500000.00" }])[0]![6]!).replace(/\s/g, " ")).toBe("2 500 000,00 kr");
  });

  it("shows details and signers without any SSN", () => {
    const text = plain(transferDetails(transfer)) + signerRows(transfer).flat().join(" ");
    expect(text).toContain("20 (438-1-0020)");
    expect(text).toMatch(/Seller debt-free:\s+yes/);
    expect(text).not.toContain("Price");
    expect(text).not.toMatch(/19700101|19800101/);
  });
});
