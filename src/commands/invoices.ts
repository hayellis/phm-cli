import { type Command, InvalidArgumentError } from "commander";
import { styleText } from "node:util";
import { getContractHolder, getInvoice, getInvoices } from "../api/condominium.js";
import type { InvoiceDetail, InvoiceItem } from "../api/models.js";
import type { PhmClient } from "../api/client.js";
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

interface InvoicesFlags extends DataFlags {
  contract?: number;
  contact?: number;
  resident?: number;
  limit: number;
  offset: number;
}

export function statusCell(status: string | undefined): string {
  if (!status) return "-";
  return status === "PAID" ? styleText("green", status) : styleText("red", status);
}

const period = (i: InvoiceItem) => (i.periodFrom || i.periodTo ? `${dash(i.periodFrom)} – ${dash(i.periodTo)}` : "-");

export function invoiceRows(invoices: InvoiceItem[], withName: boolean): string[][] {
  return invoices.map((i) => [
    String(i.id),
    dash(i.externalInvoiceNo),
    ...(withName ? [dash(i.contact?.name), dash(i.rentalContract?.rentalObject?.apartmentNo)] : []),
    dash(i.dueDate),
    period(i),
    formatAmount(i.total),
    formatAmount(i.balance),
    statusCell(i.regulationStatus),
    dash(i.ocr),
  ]);
}

/**
 * `--resident <id>` -> that contract holder's rental contract. Only the contract is used: invoices
 * carry the contact they were sent to, which for co-owners is often not this holder's contact.
 */
export async function resolveInvoiceFilter(
  client: PhmClient,
  condominiumId: number,
  flags: Pick<InvoicesFlags, "contract" | "contact" | "resident">,
): Promise<{ rentalContractId?: number; contactId?: number }> {
  if (flags.resident === undefined) return { rentalContractId: flags.contract, contactId: flags.contact };
  if (flags.contract !== undefined || flags.contact !== undefined) {
    throw new InvalidArgumentError("Use either --resident or --contract/--contact, not both.");
  }
  const holder = await getContractHolder(client, condominiumId, flags.resident);
  return { rentalContractId: holder.rentalContract.id };
}

export function invoicesCommand(): Command {
  return dataCommand("invoices")
    .description("List invoices, newest due date first; search, or filter by resident, contract or contact.")
    .argument("[search]", "text to match in name, personal identity number, customer number, invoice number, OCR or contract number")
    .option("--resident <id>", "contract holder ID (from 'phm-cli residents'); shows its contract's invoices", parsePositiveInt)
    .option("--contract <id>", "rental contract ID", parsePositiveInt)
    .option("--contact <id>", "contact ID", parsePositiveInt)
    .option("--limit <n>", "results per page (max 100)", parseLimit, 10)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: InvoicesFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const filter = await resolveInvoiceFilter(client, condominiumId, flags);
      const result = await getInvoices(client, condominiumId, { ...filter, text: search, limit: flags.limit, offset: flags.offset });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching invoices.");
      if (result.results.length > 0) {
        const withName = filter.rentalContractId === undefined && filter.contactId === undefined;
        const headers = ["ID", "Invoice no", ...(withName ? ["Name", "Apt no"] : []), "Due date", "Period", "Total", "Balance", "Status", "OCR"];
        console.log(renderTable(headers, invoiceRows(result.results, withName)));
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function invoiceDetails(i: InvoiceDetail): string {
  const object = i.rentalContract?.rentalObject;
  return keyValues([
    ["Invoice no", i.externalInvoiceNo],
    ["Type", [i.type, i.paymentType].filter(Boolean).join(", ")],
    ["Status", statusCell(i.regulationStatus)],
    ["Name", i.contact?.name],
    ["Apartment", [object?.apartmentNo, object?.address1].filter(Boolean).join(", ")],
    ["Invoice date", i.invoiceDate],
    ["Due date", i.dueDate],
    ["Period", period(i)],
    ["OCR", i.ocr],
    ["Total", formatAmount(i.total)],
    ["Balance", formatAmount(i.balance)],
    ["VAT", i.vat !== undefined ? formatAmount(i.vat) : undefined],
    ["Contract ID", i.rentalContractId],
    ["Contact ID", i.contact?.id],
  ]);
}

export function invoiceLineRows(i: InvoiceDetail): string[][] {
  return (i.rows ?? []).map((r) => [r.text, r.vatPercentage ? `${Number(r.vatPercentage)} %` : "-", formatAmount(r.total)]);
}

export function invoiceCommand(): Command {
  return dataCommand("invoice")
    .description("Show one invoice with its rows.")
    .argument("<id>", "invoice ID (from 'phm-cli invoices')", parsePositiveInt)
    .action(async (id: number, flags: DataFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const invoice = await getInvoice(client, condominiumId, id);
      if (flags.json) return printJson(invoice);
      console.log(invoiceDetails(invoice));
      const rows = invoiceLineRows(invoice);
      if (rows.length > 0) {
        console.log();
        console.log(renderTable(["Row", "VAT", "Total"], rows));
      }
    });
}
