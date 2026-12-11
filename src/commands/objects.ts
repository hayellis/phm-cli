import type { Command } from "commander";
import { styleText } from "node:util";
import { getObject, getObjectHolders, getObjectMortgages, searchObjects, searchShareTransactions } from "../api/condominium.js";
import { shareTransactionRows } from "./shareTransactions.js";
import type { ContractHolderSummary, Mortgage, RentalObject } from "../api/models.js";
import { renderTable } from "../output.js";
import { rentRows } from "./residents.js";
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

interface ObjectsFlags extends DataFlags {
  type?: string;
  apartmentType?: string;
  limit: number;
  offset: number;
}

/** "73.0000" -> "73 m²". */
export function formatSize(size: string | undefined): string {
  if (!size) return "-";
  const n = Number(size);
  if (n === 0) return "-"; // parking and storage have no area
  return `${Number.isFinite(n) ? n : size} m²`;
}

export function objectRows(objects: RentalObject[]): string[][] {
  return objects.map((o) => [
    String(o.id),
    dash(o.apartmentNo),
    dash(o.address?.address1),
    dash(o.objectTypeName),
    dash(o.apartmentTypeName),
    formatSize(o.size),
    o.contacts?.length ? o.contacts.map((c) => c.name).join(", ") : "-",
  ]);
}

export function objectsCommand(): Command {
  return dataCommand("objects")
    .description("List rental objects (apartments, parking and other spaces) with their current holders.")
    .argument("[search]", "text to match in object number, address, zip, city, apartment number or apartment type")
    .option("--type <list>", "object types, comma-separated (e.g. Bostadsrätt,Hyresrätter,Parkering)")
    .option("--apartment-type <list>", "apartment type names, comma-separated (e.g. '3 RoK brf')")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: ObjectsFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchObjects(client, condominiumId, {
        text: search,
        objectTypes: flags.type,
        apartmentTypes: flags.apartmentType,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching objects.");
      if (result.results.length > 0) {
        console.log(
          renderTable(["ID", "Apt no", "Address", "Type", "Apartment type", "Size", "Holders"], objectRows(result.results)),
        );
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function objectDetails(o: RentalObject): string {
  const address = o.address;
  return keyValues([
    ["Object no", o.externalId],
    ["Apartment", [o.apartmentNo, o.governmentApartmentNo && `(${o.governmentApartmentNo})`].filter(Boolean).join(" ")],
    ["Identity no", o.apartmentIdentityNumber],
    ["Address", [address?.address1, [address?.zip, address?.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    ["Type", [o.objectTypeName, o.apartmentTypeName].filter(Boolean).join(" / ")],
    ["Size", formatSize(o.size) === "-" ? undefined : formatSize(o.size)],
    ["Share", o.share],
    ["Yearly rent", o.rentYear ? formatAmount(o.rentYear) : undefined],
    ["Transfer fee", o.transferFee ? formatAmount(o.transferFee) : undefined],
    ["Balance fund", o.balanceFund ? formatAmount(o.balanceFund) : undefined],
    ["Distrained", o.distrained ? styleText("red", "yes") : undefined],
    ["Available from", o.availableFrom],
    ["Building", [o.rentalBuilding?.address, o.rentalBuilding?.blockCode && `block ${o.rentalBuilding.blockCode}`].filter(Boolean).join(", ")],
  ]);
}

export function holderRows(holders: ContractHolderSummary[]): string[][] {
  return holders.map((h) => [
    String(h.id),
    dash(h.rentalContact?.name),
    dash(h.contractRelation),
    h.contractStatus === "VALID" ? styleText("green", h.contractStatus) : dash(h.contractStatus),
    dash(h.contractFromDate),
    dash(h.contractToDate),
    h.ownedShare ? `${Number(h.ownedShare)} %` : "-",
  ]);
}

export function mortgageRows(mortgages: Mortgage[]): string[][] {
  return mortgages.map((m) => [m.mortgageNo, dash(m.mortgageName), dash(m.registrationDate), dash(m.fromDate), dash(m.toDate)]);
}

export function objectCommand(): Command {
  return dataCommand("object")
    .description("Show a rental object: details, monthly fee, contract holders over time and mortgages.")
    .argument("<id>", "object ID (from 'phm-cli objects')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const [object, holders, mortgages, ownership] = await Promise.all([
        getObject(client, condominiumId, id),
        getObjectHolders(client, condominiumId, id),
        getObjectMortgages(client, condominiumId, id),
        searchShareTransactions(client, condominiumId, { rentalObjectId: id, limit: 100 }),
      ]);
      if (flags.json) return printJson({ object, holders, mortgages, ownership });

      console.log(objectDetails(object));
      const { rows, total } = rentRows(object.rentalObjectRents);
      if (rows.length > 0) {
        console.log();
        console.log(renderTable(["Rent component", "Type", "Amount", "From", "To"], rows));
        console.log(`${styleText("bold", "Current total:")} ${formatAmount(total)}`);
      }
      console.log();
      if (holders.results.length > 0) {
        console.log(renderTable(["Holder ID", "Name", "Relation", "Status", "From", "To", "Owned"], holderRows(holders.results)));
        if (holders.total > holders.results.length) console.log(styleText("gray", `${holders.total} contract holders in total`));
      } else {
        console.log("No contract holders.");
      }
      if (ownership.results.length > 0) {
        console.log();
        console.log(styleText("bold", "Ownership history"));
        console.log(
          renderTable(
            ["ID", "Contract", "Accession", "Kind", "Price", "Sellers (share)", "Buyers (share)"],
            shareTransactionRows(ownership.results, false),
          ),
        );
      }
      if (mortgages.results.length > 0) {
        console.log();
        console.log(renderTable(["Mortgage no", "Name", "Registered", "From", "To"], mortgageRows(mortgages.results)));
      }
      const current = holders.results.find((h) => h.contractStatus === "VALID");
      if (current) console.log(styleText("gray", `\nInvoices: phm-cli invoices --resident ${current.id}`));
    });
}
