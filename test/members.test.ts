import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getMember, getMemberPortalUser, searchMembers } from "../src/api/condominium.js";
import type { Member, MemberDetail } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import { memberDetails, memberObjectRows, memberRows } from "../src/commands/members.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("member endpoints", () => {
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

  it("searches the register sorted by apartment", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchMembers(client, 1234, { text: "Ann" });
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/residents");
    expect(p.get("order")).toBe("apartmentsInfo asc");
    expect(p.getAll("filter")).toEqual([
      "name ilike %Ann% or email ilike %Ann% or phone ilike %Ann% or apartmentsInfo ilike %Ann% or organizationNo ilike %Ann%",
    ]);
  });

  it("gets one member by register ID, or null", async () => {
    mock.reply(200, { total: 1, results: [{ id: 5, name: "Anna" }] });
    expect((await getMember(client, 1234, 5))?.name).toBe("Anna");
    expect(last().searchParams.getAll("filter")).toEqual(["id eq 5"]);
    mock.reply(200, { total: 0, results: [] });
    expect(await getMember(client, 1234, 6)).toBeNull();
  });

  it("gets the portal user by portal-user ID", async () => {
    mock.reply(200, { id: 900003, name: "Anna" });
    await getMemberPortalUser(client, 1234, 900003);
    expect(last().pathname).toBe("/api/condominium/1234/members/900003");
  });
});

describe("member output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);
  const member = {
    id: 5,
    name: "Anna",
    apartmentsInfo: "72",
    email: "anna@example.se",
    phone: "0701",
    organizationNo: "198001011234",
    orgUserId: 900003,
    orgUser: { id: 900003, userId: "u", name: "Anna", lastLoginAt: "2026-10-23T07:42:03Z" },
    rentalContactId: null,
    createdAt: "2026-12-10T05:41:15Z",
    rentalObjects: [
      {
        id: 1,
        rentalObjectId: 900002,
        rentalContractId: 900008,
        rentalContractContactId: 900004,
        rentalContractRelationType: "MAIN_HOLDER",
        rentalObjectTypeName: "Bostadsrätt",
        rentalObjectApartmentNo: "72",
        rentalObjectAddress1: "Gatan 1",
      },
    ],
  } as Member;
  const portal = { id: 900003, name: "Anna", organizationType: "PRIVATE", organizationNo: "198001011234", lastLoginAt: "2026-10-23T07:42:03Z" } as MemberDetail;

  it("lists members with last login and no identity number", () => {
    expect(memberRows([member])).toEqual([["5", "Anna", "72", "anna@example.se", "0701", "2026-10-23"]]);
    expect(memberRows([{ ...member, orgUser: null }])[0]![5]).toBe("-");
  });

  it("shows details and objects without the identity number", () => {
    const text = plain(memberDetails(member, portal));
    expect(text).toMatch(/Portal user:\s+900003 \(PRIVATE\)/);
    expect(text).not.toContain("198001011234");
    expect(plain(memberDetails({ ...member, orgUserId: null, orgUser: null }, null))).toMatch(/Portal user:\s+none/);
    expect(memberObjectRows(member)).toEqual([["900002", "Bostadsrätt", "72", "Gatan 1", "MAIN_HOLDER", "900004"]]);
  });
});
