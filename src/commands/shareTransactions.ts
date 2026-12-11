import { Command, Option } from "commander";
import { styleText } from "node:util";
import { getShareTransaction, searchShareTransactions, uniqueTransactions } from "../api/condominium.js";
import type { ShareTransaction } from "../api/models.js";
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

interface ShareTransactionsFlags extends DataFlags {
  object?: number;
  contact?: number;
  since?: string;
  heritage?: boolean;
  limit: number;
  offset: number;
}

/** "50.00" -> "50 %", "-50.00" -> "-50 %" (shown as stored; see ShareTransactionParty.share). */
export function formatShare(share: string): string {
  const n = Number(share);
  return Number.isFinite(n) ? `${n} %` : share;
}

/** "Anna (50 %), Bo (50 %)" for one side of a transaction. */
export function partyList(t: ShareTransaction, type: "BUYER" | "SELLER"): string {
  const parties = t.contacts.filter((c) => c.type === type);
  return parties.length ? parties.map((c) => `${c.contact.name} (${formatShare(c.share)})`).join(", ") : "-";
}

export const kindCell = (t: ShareTransaction) => (t.isHeritage ? styleText("yellow", "inheritance") : "sale");

export function shareTransactionRows(transactions: ShareTransaction[], withApartment = true): string[][] {
  return transactions.map((t) => [
    String(t.id),
    dash(t.contractDate),
    dash(t.accessionDate),
    ...(withApartment ? [dash(t.rentalObject?.apartmentNo)] : []),
    kindCell(t),
    t.purchasePrice ? formatAmount(t.purchasePrice) : "-",
    partyList(t, "SELLER"),
    partyList(t, "BUYER"),
  ]);
}

export function shareTransactionsCommand(): Command {
  return dataCommand("share-transactions")
    .description("List the ownership register: every sale, inheritance and change of share, newest first.")
    .argument("[search]", "text to match in a buyer's or seller's name, apartment number or transaction number")
    .option("--object <id>", "only this object's history (ID from 'phm-cli objects')", parsePositiveInt)
    .option("--contact <id>", "only transactions involving this contact (ID from 'phm-cli contacts')", parsePositiveInt)
    .option("--since <yyyy-mm-dd>", "contract date on or after")
    .addOption(new Option("--heritage", "only inheritance and division of property"))
    .addOption(new Option("--no-heritage", "only sales"))
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: ShareTransactionsFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchShareTransactions(client, condominiumId, {
        text: search,
        rentalObjectId: flags.object,
        contactId: flags.contact,
        since: flags.since,
        heritage: flags.heritage,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      const unique = uniqueTransactions(result.results);
      if (unique.length === 0 && flags.offset === 0) return console.log("No matching share transactions.");
      if (unique.length > 0) {
        console.log(
          renderTable(
            ["ID", "Contract", "Accession", "Apt no", "Kind", "Price", "Sellers (share)", "Buyers (share)"],
            shareTransactionRows(unique),
          ),
        );
      }
      if (search !== undefined || flags.contact !== undefined) {
        // The API's total counts matching party rows, not transactions, so page by fullness instead.
        const last = flags.offset + unique.length;
        const next = result.results.length >= flags.limit ? ` (next page: --offset ${flags.offset + flags.limit})` : "";
        if (unique.length > 0) console.log(styleText("gray", `Showing ${flags.offset + 1}–${last}${next}`));
      } else {
        console.log(pageFooter(result.total, flags.offset, result.results.length));
      }
    });
}

export function shareTransactionDetails(t: ShareTransaction): string {
  return keyValues([
    ["Transaction no", t.externalId],
    ["Kind", kindCell(t)],
    ["Apartment", t.rentalObject?.apartmentNo],
    ["Contract date", t.contractDate],
    ["Accession date", t.accessionDate],
    ["Price", t.purchasePrice ? formatAmount(t.purchasePrice) : undefined],
    ["Buyer contract", t.buyerRentalContract ? `${t.buyerRentalContract.id} (${dash(t.buyerRentalContract.status)})` : undefined],
    ["Seller contract", t.sellerRentalContract ? `${t.sellerRentalContract.id} (${dash(t.sellerRentalContract.status)})` : "- (first registered owner)"],
    ["Object ID", t.rentalObject?.id],
  ]);
}

export function partyRows(t: ShareTransaction): string[][] {
  return t.contacts.map((c) => [dash(c.type), dash(c.contact.name), formatShare(c.share), String(c.contact.id)]);
}

export function shareTransactionCommand(): Command {
  return dataCommand("share-transaction")
    .description("Show one share transaction: date, price and each party's recorded share.")
    .argument("<id>", "transaction ID (from 'phm-cli share-transactions')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const transaction = await getShareTransaction(client, condominiumId, id);
      if (flags.json) return printJson(transaction);
      console.log(shareTransactionDetails(transaction));
      console.log();
      console.log(renderTable(["Role", "Name", "Share", "Contact ID"], partyRows(transaction)));
      if (transaction.rentalObject?.id) console.log(styleText("gray", `\nObject: phm-cli object ${transaction.rentalObject.id}`));
    });
}
