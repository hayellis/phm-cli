import type { Command } from "commander";
import { styleText } from "node:util";
import { PhmApiError } from "../api/client.js";
import { getMember, getMemberPortalUser, searchMembers } from "../api/condominium.js";
import type { Member, MemberDetail } from "../api/models.js";
import { renderTable } from "../output.js";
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

interface MembersFlags extends DataFlags {
  limit: number;
  offset: number;
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : undefined);

/** Never includes `organizationNo` (a personal identity number for private members). */
export function memberRows(members: Member[]): string[][] {
  return members.map((m) => [
    String(m.id),
    dash(m.name),
    dash(m.apartmentsInfo),
    dash(m.email),
    dash(m.phone),
    m.orgUser ? dash(day(m.orgUser.lastLoginAt)) : "-",
  ]);
}

export function membersCommand(): Command {
  return dataCommand("members")
    .description("List the member register: association members, their apartments and portal logins.")
    .argument("[search]", "text to match in name, email, phone, apartment or personal identity number")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: MembersFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchMembers(client, condominiumId, { text: search, limit: flags.limit, offset: flags.offset });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching members.");
      if (result.results.length > 0) {
        console.log(renderTable(["ID", "Name", "Apartments", "Email", "Phone", "Last login"], memberRows(result.results)));
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function memberDetails(m: Member, portal: MemberDetail | null): string {
  return keyValues([
    ["Name", m.name],
    ["Apartments", m.apartmentsInfo],
    ["Email", m.email],
    ["Phone", m.phone],
    ["Portal user", m.orgUserId ? `${m.orgUserId}${portal?.organizationType ? ` (${portal.organizationType})` : ""}` : "none"],
    ["Last login", day(portal?.lastLoginAt ?? m.orgUser?.lastLoginAt)],
    ["Access expires", day(portal?.expireAt)],
    ["Ledger contact", m.rentalContactId],
    ["Registered", day(m.createdAt)],
  ]);
}

export function memberObjectRows(m: Member): string[][] {
  return (m.rentalObjects ?? []).map((o) => [
    String(o.rentalObjectId),
    dash(o.rentalObjectTypeName),
    dash(o.rentalObjectApartmentNo),
    dash(o.rentalObjectAddress1),
    dash(o.rentalContractRelationType),
    String(o.rentalContractContactId),
  ]);
}

export function memberCommand(): Command {
  return dataCommand("member")
    .description("Show a member: contact details, portal account and the objects they're registered for.")
    .argument("<id>", "member ID (from 'phm-cli members')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const member = await getMember(client, condominiumId, id);
      if (!member) {
        console.error(styleText("red", `No member with ID ${id}.`));
        process.exitCode = 1;
        return;
      }
      let portal: MemberDetail | null = null;
      if (member.orgUserId) {
        try {
          portal = await getMemberPortalUser(client, condominiumId, member.orgUserId);
        } catch (err) {
          if (!(err instanceof PhmApiError && err.status === 404)) throw err;
        }
      }
      if (flags.json) return printJson({ member, portalUser: portal });

      console.log(memberDetails(member, portal));
      const objects = memberObjectRows(member);
      if (objects.length > 0) {
        console.log();
        console.log(renderTable(["Object ID", "Type", "Apt no", "Address", "Relation", "Holder ID"], objects));
        console.log(styleText("gray", "\nDetails: phm-cli object <Object ID>, phm-cli resident <Holder ID>"));
      }
    });
}
