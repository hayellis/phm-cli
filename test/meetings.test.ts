import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stripVTControlCharacters } from "node:util";
import { PhmClient } from "../src/api/client.js";
import { getMeeting, searchMeetings } from "../src/api/condominium.js";
import type { Meeting, MeetingDetail } from "../src/api/models.js";
import { TokenRefresher } from "../src/auth/tokenRefresher.js";
import { TokenStore } from "../src/auth/tokenStore.js";
import {
  agendaLines,
  attachmentRows,
  formatBytes,
  meetingDetails,
  meetingRows,
  participantRows,
} from "../src/commands/meetings.js";
import { HttpClient } from "../src/http.js";
import { mockFetch, tempDir } from "./helpers.js";

describe("meeting endpoints", () => {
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

  it("lists meetings newest start time first", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchMeetings(client, 1234);
    const p = last().searchParams;
    expect(last().pathname).toBe("/api/condominium/1234/meetings");
    expect(p.getAll("filter")).toEqual([]);
    expect([p.get("limit"), p.get("offset"), p.get("order")]).toEqual(["20", null, "startTime desc"]);
  });

  it("adds search, type, board year, full-timestamp since and paging", async () => {
    mock.reply(200, { total: 0, results: [] });
    await searchMeetings(client, 1234, {
      text: "stämma",
      types: "BOARD,GENERAL",
      year: 2026,
      since: "2026-01-01",
      limit: 10,
      offset: 5,
    });
    const p = last().searchParams;
    expect(p.getAll("filter")).toEqual([
      "name ilike %stämma% or location ilike %stämma%",
      "type eq BOARD or type eq GENERAL",
      "boardYear.year eq 2026",
      "startTime ge 2026-01-01T00:00:00Z",
    ]);
    expect([p.get("limit"), p.get("offset")]).toEqual(["10", "5"]);
    expect(() => searchMeetings(client, 1234, { since: "2026-13-01" })).toThrow(/yyyy-mm-dd/);
  });

  it("gets one meeting by ID", async () => {
    mock.reply(200, { id: 42, name: "Styrelsemöte", type: "BOARD" });
    const result = await getMeeting(client, 1234, 42);
    expect(last().pathname).toBe("/api/condominium/1234/meetings/42");
    expect(result.id).toBe(42);
  });
});

describe("meeting output", () => {
  const plain = (s: string) => stripVTControlCharacters(s);

  const listRow: Meeting = {
    id: 101,
    name: "Årsstämma 2026",
    type: "GENERAL",
    number: 1,
    startTime: "2026-05-12T16:00:00Z",
    endTime: "2026-05-12T18:00:00Z",
    location: "Föreningslokalen",
    isVideoMeeting: false,
    boardYear: { id: 7, year: 2026 },
  };

  const videoRow: Meeting = {
    id: 102,
    name: "Styrelsemöte",
    type: "BOARD",
    number: 2,
    startTime: "2026-06-01T17:30:00Z",
    location: null,
    isVideoMeeting: true,
    boardYear: null,
  };

  const detail: MeetingDetail = {
    id: 101,
    name: "Årsstämma 2026",
    type: "GENERAL",
    number: 1,
    startTime: "2026-05-12T16:00:00Z",
    endTime: "2026-05-12T18:00:00Z",
    location: "Föreningslokalen",
    isVideoMeeting: true,
    boardYearId: 7,
    createdBy: { id: 5, name: "Anna Andersson" },
    agendaId: 50,
    agenda: {
      id: 50,
      status: "PUBLISHED",
      rows: [
        {
          id: 1,
          agendaId: 50,
          paragraphNumber: 1,
          title: "Stämmans öppnande",
          draftText: "Konfidentiellt utkast som inte ska skrivas ut.",
        },
        {
          id: 2,
          agendaId: 50,
          paragraphNumber: 10,
          title: "Budget och årsavgift",
          draftText: "Mer intern text.",
        },
      ],
    },
    participants: [
      {
        id: 1,
        meetingId: 101,
        orgUserId: 11,
        name: "Anna Andersson",
        email: "anna@example.se",
        meetingRole: "Ordförande",
        isSecretary: false,
        isAdjuster: false,
      },
      {
        id: 2,
        meetingId: 101,
        orgUserId: 12,
        name: "Bo Berg",
        email: "bo@example.se",
        meetingRole: "Ledamot",
        isSecretary: true,
        isAdjuster: true,
      },
    ],
    attachments: [
      { id: 9, name: "Kallelse.pdf", size: 245760 },
      { id: 10, name: "Bilaga.txt", size: 512 },
    ],
  };

  it("formats list rows including video meetings and missing fields", () => {
    expect(meetingRows([listRow, videoRow])).toEqual([
      ["101", "1", "GENERAL", "Årsstämma 2026", "2026-05-12 16:00:00Z", "Föreningslokalen", "2026"],
      ["102", "2", "BOARD", "Styrelsemöte", "2026-06-01 17:30:00Z", "video", "-"],
    ]);
  });

  it("formats meeting details with compact same-day time span", () => {
    const text = plain(meetingDetails(detail));
    expect(text).toContain("Årsstämma 2026");
    expect(text).toContain("2026-05-12 16:00:00Z – 18:00:00Z");
    expect(text).toContain("Föreningslokalen (video)");
    expect(text).toContain("Board year ID:");
    expect(text).toContain("Anna Andersson");
  });

  it("formats participants with emails and secretary/adjuster flags", () => {
    expect(participantRows(detail.participants)).toEqual([
      ["Anna Andersson", "anna@example.se", "Ordförande", "-"],
      ["Bo Berg", "bo@example.se", "Ledamot", "secretary, adjuster"],
    ]);
    expect(participantRows([])).toEqual([]);
    expect(participantRows(undefined)).toEqual([]);
  });

  it("formats agenda titles only without printing draftText, and handles null/empty agendas", () => {
    const text = plain(agendaLines(detail.agenda));
    expect(text).toBe("§1   Stämmans öppnande\n§10  Budget och årsavgift");
    expect(text).not.toContain("Konfidentiellt");
    expect(agendaLines(null)).toBe("-");
    expect(agendaLines({ id: 50, rows: [] })).toBe("-");
  });

  it("formats attachment IDs and sizes", () => {
    expect(attachmentRows(detail.attachments)).toEqual([
      ["9", "Kallelse.pdf", "240.0 KB"],
      ["10", "Bilaga.txt", "512 B"],
    ]);
    expect(formatBytes(null)).toBe("-");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});
