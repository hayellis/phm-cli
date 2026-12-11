import type { Command } from "commander";
import { styleText } from "node:util";
import { getOwnerTransfer, getOwnerTransferBuyers, searchOwnerTransfers } from "../api/condominium.js";
import type { OwnerTransfer, OwnerTransferBuyer } from "../api/models.js";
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

interface OwnerTransfersFlags extends DataFlags {
  status?: string;
  object?: number;
  limit: number;
  offset: number;
}

export function transferStatusCell(status: string | undefined): string {
  if (!status) return "-";
  if (status === "REGISTERED") return styleText("green", status);
  if (status === "CANCELLED") return styleText("gray", status);
  return styleText("yellow", status);
}

/** The price is often left at 0.00; show that as unknown. */
const price = (t: OwnerTransfer) => (t.price && Number(t.price) !== 0 ? formatAmount(t.price) : undefined);

const apartment = (t: OwnerTransfer) => t.rentalObject?.apartmentNo ?? t.rentalObjectApartmentNo;

export function transferRows(transfers: OwnerTransfer[]): string[][] {
  return transfers.map((t) => [
    String(t.id),
    transferStatusCell(t.status),
    dash(apartment(t)),
    dash(t.rentalObject?.address1),
    dash(t.contractDate),
    dash(t.accessionDate),
    price(t) ?? "-",
    dash(t.brokerCompany?.name ?? t.brokerCompanyName),
  ]);
}

export function ownerTransfersCommand(): Command {
  return dataCommand("owner-transfers")
    .description("List owner transfers (sales of bostadsrätter), newest first.")
    .argument("[search]", "text to match in broker name, broker company or apartment number")
    .option("--status <list>", "statuses, comma-separated (e.g. REGISTERED,CANCELLED)")
    .option("--object <id>", "only transfers of this object (ID from 'phm-cli objects')", parsePositiveInt)
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: OwnerTransfersFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchOwnerTransfers(client, condominiumId, {
        text: search,
        statuses: flags.status,
        rentalObjectId: flags.object,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching owner transfers.");
      if (result.results.length > 0) {
        console.log(
          renderTable(
            ["ID", "Status", "Apt no", "Address", "Contract date", "Accession", "Price", "Broker"],
            transferRows(result.results),
          ),
        );
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function transferDetails(t: OwnerTransfer): string {
  const object = t.rentalObject;
  return keyValues([
    ["Status", transferStatusCell(t.status)],
    ["Apartment", [apartment(t), object?.apartmentIdentityNumber && `(${object.apartmentIdentityNumber})`].filter(Boolean).join(" ")],
    ["Address", object?.address1],
    ["Type", [object?.objectTypeName, object?.apartmentTypeName].filter(Boolean).join(" / ")],
    ["Price", price(t)],
    ["Contract date", t.contractDate],
    ["Accession date", t.accessionDate],
    ["Debt check", t.debtCheckDate],
    ["Seller debt-free", t.isSellerWithoutDebt === undefined ? undefined : t.isSellerWithoutDebt ? "yes" : "no"],
    ["Broker", [t.brokerName, t.brokerCompany?.name ?? t.brokerCompanyName].filter(Boolean).join(", ")],
    ["Broker contact", [t.brokerEmail, t.brokerPhone].filter(Boolean).join(", ")],
    ["Object ID", t.rentalObjectId],
    ["Case ID", t.caseId],
  ]);
}

export function buyerRows(buyers: OwnerTransferBuyer[]): string[][] {
  return buyers.map((b) => [
    dash(b.name),
    dash(b.type),
    b.ownerShare ? `${Number(b.ownerShare)} %` : "-",
    dash(b.email),
    dash(b.mobilePhone),
  ]);
}

export function signerRows(t: OwnerTransfer): string[][] {
  return (t.signers ?? []).map((s) => [dash(s.name), dash(s.role), dash(s.email)]);
}

export function ownerTransferCommand(): Command {
  return dataCommand("owner-transfer")
    .description("Show an owner transfer: sale details, buyers and signers.")
    .argument("<id>", "owner transfer ID (from 'phm-cli owner-transfers')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const [transfer, buyers] = await Promise.all([
        getOwnerTransfer(client, condominiumId, id),
        getOwnerTransferBuyers(client, condominiumId, id),
      ]);
      if (flags.json) return printJson({ transfer, buyers });

      console.log(transferDetails(transfer));
      if (buyers.results.length > 0) {
        console.log();
        console.log(renderTable(["Buyer", "Type", "Share", "Email", "Phone"], buyerRows(buyers.results)));
      }
      const signers = signerRows(transfer);
      if (signers.length > 0) {
        console.log();
        console.log(renderTable(["Signer", "Role", "Email"], signers));
      }
      if (transfer.rentalObjectId) console.log(styleText("gray", `\nObject: phm-cli object ${transfer.rentalObjectId}`));
    });
}
