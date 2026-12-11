import type { Command } from "commander";
import { styleText } from "node:util";
import { getContractHolder, searchContractHolders } from "../api/condominium.js";
import type { ContractHolderDetail, ContractHolderSummary } from "../api/models.js";
import { renderTable } from "../output.js";
import {
  type DataFlags,
  dash,
  dataCommand,
  dataContext,
  formatAmount,
  keyValues,
  pageFooter,
  parseLimit,
  parseNonNegativeInt,
  parsePositiveInt,
  printJson,
} from "./shared.js";

interface ResidentsFlags extends DataFlags {
  relation?: string;
  status?: string;
  allStatuses?: boolean;
  apartmentType?: string;
  objectType?: string;
  fromDate?: string;
  toDate?: string;
  limit: number;
  offset: number;
}

export function residentRows(holders: ContractHolderSummary[]): string[][] {
  return holders.map((h) => [
    String(h.id),
    dash(h.rentalObject?.apartmentNo),
    dash(h.rentalObject?.address1),
    dash(h.rentalContact?.name),
    dash(h.rentalObject?.objectTypeName),
    dash(h.contractStatus),
    dash(h.contractFromDate),
  ]);
}

export function residentsCommand(): Command {
  return dataCommand("residents")
    .description("Search contract holders (residents, parking and storage assignees).")
    .argument("[search]", "text to match in name, phone, email or apartment number")
    .option("--relation <list>", "contract relations, comma-separated", "Kontraktsinnehavare")
    .option("--status <list>", "contract statuses, comma-separated (default: VALID)")
    .option("--all-statuses", "include contracts in any status")
    .option("--apartment-type <list>", "apartment type names, comma-separated (e.g. Bostadsrätt)")
    .option("--object-type <list>", "object type names, comma-separated")
    .option("--from-date <yyyy-mm-dd>", "contracts starting on or after this date")
    .option("--to-date <yyyy-mm-dd>", "contracts starting on or before this date")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: ResidentsFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchContractHolders(client, condominiumId, {
        text: search,
        relations: flags.relation,
        statuses: flags.status,
        allStatuses: flags.allStatuses,
        apartmentTypes: flags.apartmentType,
        objectTypes: flags.objectType,
        fromDate: flags.fromDate,
        toDate: flags.toDate,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching residents.");
      if (result.results.length > 0) {
        console.log(
          renderTable(["ID", "Apt no", "Address", "Name", "Object type", "Status", "Contract from"], residentRows(result.results)),
        );
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function residentDetails(d: ContractHolderDetail): string {
  const object = d.rentalContract?.rentalObject;
  const address = object?.address;
  const contract = d.rentalContract;
  const phones = [d.contact?.phone, d.contact?.mobilePhone].filter(Boolean).join(", ");
  return keyValues([
    ["Name", d.contact?.name],
    ["Email", d.contact?.email],
    ["Phone", phones],
    ["Relation", d.contractRelation],
    ["Status", d.contractStatus],
    ["Contract", `${dash(d.contractFromDate)} – ${d.contractToDate ?? "ongoing"}`],
    ["Apartment", [object?.apartmentNo, object?.governmentApartmentNo && `(${object.governmentApartmentNo})`].filter(Boolean).join(" ")],
    ["Address", [address?.address1, [address?.zip, address?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    ["Type", [object?.objectTypeName, object?.apartmentTypeName].filter(Boolean).join(" / ")],
    ["Size", object?.size ? `${Number(object.size) || object.size} m²` : undefined],
    ["Share", object?.share],
    ["Owned share", d.ownedShare],
    ["Deposit", d.depositAmount ? formatAmount(d.depositAmount) : undefined],
    ["Due balance", d.dueBalance ? formatAmount(d.dueBalance) : undefined],
    ["Prepaid rent", d.prepaidRentAmount ? formatAmount(d.prepaidRentAmount) : undefined],
    ["Contract type", [contract?.contractType, contract?.debitPeriod].filter(Boolean).join(", ")],
    ["Contract ID", contract?.id],
    ["Contact ID", d.contact?.id],
  ]);
}

/** Rent components and the current monthly total (components whose end date has passed are listed but not summed). */
export function rentRows(d: ContractHolderDetail, today = new Date().toISOString().slice(0, 10)): { rows: string[][]; total: number } {
  const rents = d.rentalContract?.rentalObject?.rentalObjectRents ?? [];
  const active = (r: (typeof rents)[number]) => !r.toDate || r.toDate >= today;
  return {
    rows: rents.map((r) => [r.text, r.type, formatAmount(r.amount), dash(r.fromDate), active(r) ? dash(r.toDate) : `${r.toDate} (ended)`]),
    total: rents.filter(active).reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
  };
}

export function residentCommand(): Command {
  return dataCommand("resident")
    .description("Show a contract holder: tenant, contract, apartment and rent breakdown.")
    .argument("<id>", "contract holder ID (from 'phm-cli residents')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const detail = await getContractHolder(client, condominiumId, id);
      if (flags.json) return printJson(detail);
      console.log(residentDetails(detail));
      const { rows, total } = rentRows(detail);
      if (rows.length > 0) {
        console.log();
        console.log(renderTable(["Rent component", "Type", "Amount", "From", "To"], rows));
        console.log(`${styleText("bold", "Current total:")} ${formatAmount(total)}`);
      }
      console.log(styleText("gray", `\nInvoices: phm-cli invoices --resident ${id}`));
    });
}
