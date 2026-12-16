import type { Command } from "commander";
import { styleText } from "node:util";
import { getMeeting, searchMeetings } from "../api/condominium.js";
import type {
  Meeting,
  MeetingAgenda,
  MeetingAttachment,
  MeetingDetail,
  MeetingParticipant,
} from "../api/models.js";
import { formatUtc, renderTable } from "../output.js";
import {
  type DataFlags,
  dash,
  dataCommand,
  dataContext,
  keyValues,
  pageFooter,
  parseLimit,
  parseNonNegativeInt,
  parsePositiveInt,
  printJson,
} from "./shared.js";

interface MeetingsFlags extends DataFlags {
  type?: string;
  year?: number;
  since?: string;
  limit: number;
  offset: number;
}

function formatIsoUtc(iso: string | null | undefined): string | undefined {
  if (!iso) return undefined;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : formatUtc(date);
}

function formatTimeSpan(start: string | null | undefined, end: string | null | undefined): string | undefined {
  const s = formatIsoUtc(start);
  const e = formatIsoUtc(end);
  if (!s && !e) return undefined;
  if (s && e) {
    // Same UTC day: "2026-05-12 16:00:00Z – 18:00:00Z"
    if (s.slice(0, 10) === e.slice(0, 10)) return `${s} – ${e.slice(11)}`;
    return `${s} – ${e}`;
  }
  return s ?? e;
}

function locationLabel(m: { location?: string | null; isVideoMeeting?: boolean }): string | undefined {
  const loc = m.location?.trim();
  if (loc && m.isVideoMeeting) return `${loc} (video)`;
  if (loc) return loc;
  if (m.isVideoMeeting) return "video";
  return undefined;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "-";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

export function meetingRows(meetings: Meeting[]): string[][] {
  return meetings.map((m) => [
    String(m.id),
    dash(m.number),
    dash(m.type),
    dash(m.name),
    dash(formatIsoUtc(m.startTime)),
    dash(locationLabel(m)),
    dash(m.boardYear?.year),
  ]);
}

export function meetingsCommand(): Command {
  return dataCommand("meetings")
    .description("List meetings (board, general and statutory), newest start time first.")
    .argument("[search]", "text to match in meeting name or location")
    .option("--type <list>", "meeting types, comma-separated (e.g. BOARD,GENERAL,STATUTORY)")
    .option("--year <year>", "board year (e.g. 2026)", parsePositiveInt)
    .option("--since <yyyy-mm-dd>", "only meetings starting on or after this date")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: MeetingsFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchMeetings(client, condominiumId, {
        text: search,
        types: flags.type,
        year: flags.year,
        since: flags.since,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching meetings.");
      if (result.results.length > 0) {
        console.log(renderTable(["ID", "No.", "Type", "Name", "Start", "Location", "Board year"], meetingRows(result.results)));
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function meetingDetails(m: MeetingDetail): string {
  return keyValues([
    ["Name", m.name],
    ["Type", m.type],
    ["Number", m.number],
    ["Time", formatTimeSpan(m.startTime, m.endTime)],
    ["Location", locationLabel(m)],
    ["URL", m.url],
    ["Description", m.description?.trim()],
    ["Board year ID", m.boardYearId],
    ["Created by", m.createdBy?.name],
  ]);
}

export function participantRows(participants: MeetingParticipant[] | undefined): string[][] {
  return (participants ?? []).map((p) => {
    const flags = [p.isSecretary ? "secretary" : null, p.isAdjuster ? "adjuster" : null].filter(Boolean).join(", ");
    return [dash(p.name), dash(p.email), dash(p.meetingRole), flags || "-"];
  });
}

/** Agenda items as `§<n>  <title>`, titles only (draftText is omitted). */
export function agendaLines(agenda: MeetingAgenda | null | undefined): string {
  const rows = agenda?.rows ?? [];
  if (rows.length === 0) return "-";
  const nums = rows.map((r) => (r.paragraphNumber !== null && r.paragraphNumber !== undefined ? `§${r.paragraphNumber}` : "-"));
  const width = Math.max(0, ...nums.map((n) => n.length));
  return rows.map((r, i) => `${styleText("gray", nums[i]!.padEnd(width))}  ${dash(r.title?.trim())}`).join("\n");
}

export function attachmentRows(attachments: MeetingAttachment[] | undefined): string[][] {
  return (attachments ?? []).map((a) => [String(a.id), dash(a.name), formatBytes(a.size)]);
}

export function meetingCommand(): Command {
  return dataCommand("meeting")
    .description("Show one meeting: details, participants, agenda titles and attachments.")
    .argument("<id>", "meeting ID (from 'phm-cli meetings')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const meeting = await getMeeting(client, condominiumId, id);
      if (flags.json) return printJson(meeting);

      console.log(meetingDetails(meeting));

      const pRows = participantRows(meeting.participants);
      console.log(`\n${styleText("bold", "Participants")}`);
      console.log(pRows.length > 0 ? renderTable(["Name", "Email", "Role", "Flags"], pRows) : "-");

      const agendaHeading = meeting.agenda?.status ? `Agenda (${meeting.agenda.status})` : "Agenda";
      console.log(`\n${styleText("bold", agendaHeading)}`);
      console.log(agendaLines(meeting.agenda));

      const aRows = attachmentRows(meeting.attachments);
      console.log(`\n${styleText("bold", "Attachments")}`);
      console.log(aRows.length > 0 ? renderTable(["ID", "Name", "Size"], aRows) : "-");
    });
}
