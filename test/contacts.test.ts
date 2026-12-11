import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getContactContracts, getContactInvoices, searchContacts } from "../src/api/condominium.js";
import type { Contact, ContractHolderSummary } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { contactContractRows, contactDetails, contactRows } from "../src/commands/contacts.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("contact endpoints", () => {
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

  it("searches contacts by name, contact details and identity number, with a type facet", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchContacts(client, 1234, { text: "Anna", types: "PRIVATE" });
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/v2/contacts");
    expect([p.get("limit"), p.get("order")]).toEqual(["20", "name asc"]);
    expect(p.getAll("filter")).toEqual([
      "name ilike %Anna% or email ilike %Anna% or phone ilike %Anna% or mobilePhone ilike %Anna% or " +
        "externalId ilike %Anna% or ssn ilike %Anna%",
      "type eq PRIVATE",
    ]);
  });

  it("gets a contact's contracts and invoices", async () => {
    mock.reply(200, { total: 0, results: [] });
    await getContactContracts(client, 1234, 7);
    expect(last().searchParams.getAll("filter")).toEqual(["rentalContact.id eq 7"]);
    mock.reply(200, { total: 0, results: [] });
    await getContactInvoices(client, 1234, 7, 5);
    expect(last().pathname).toBe("/api/condominium/1234/v2/contacts/7/invoices");
    expect([last().searchParams.get("limit"), last().searchParams.get("order")]).toEqual(["5", "dueDate desc"]);
  });
});

describe("contact output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const contact = {
    id: 7,
    externalId: "1001",
    customerNumber: "915",
    name: "Anna Andersson",
    type: "PRIVATE",
    email: "anna@example.se",
    phone: null,
    mobilePhone: "0701",
    ssn: "19800101-1234",
    address1: "Gatan 1",
    zip: "12345",
    city: "Sthlm",
    isActive: true,
    isProtected: false,
  } as Contact;

  it("lists and shows contacts without SSN", () => {
    expect(contactRows([contact])).toEqual([["7", "1001", "Anna Andersson", "PRIVATE", "anna@example.se", "0701"]]);
    const text = plain(contactDetails(contact));
    expect(text).toContain("Gatan 1, 12345 Sthlm");
    expect(text).not.toContain("19800101");
    expect(text).not.toContain("Protected");
  });

  it("flags protected identities and inactive contacts", () => {
    const text = plain(contactDetails({ ...contact, isProtected: true, isActive: false }));
    expect(text).toMatch(/Active:\s+no/);
    expect(text).toMatch(/Protected identity:\s+yes/);
  });

  it("formats a contact's contracts", () => {
    const holder = {
      id: 5,
      contractRelation: "Kontraktsinnehavare",
      contractStatus: "TERMINATED",
      contractFromDate: "2020-01-01",
      contractToDate: "2024-01-01",
      rentalObject: { id: 1, objectTypeName: "Parkering", address1: "Gatan 1" },
    } as unknown as ContractHolderSummary;
    expect(contactContractRows([holder])).toEqual([
      ["5", "Parkering", "-", "Gatan 1", "Kontraktsinnehavare", "TERMINATED", "2020-01-01", "2024-01-01"],
    ]);
  });
});
