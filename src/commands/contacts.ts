import type { Command } from "commander";
import { styleText } from "node:util";
import { getContact, getContactContracts, getContactInvoices, searchContacts } from "../api/condominium.js";
import type { Contact, ContactInvoice, ContractHolderSummary } from "../api/models.js";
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

interface ContactsFlags extends DataFlags {
  type?: string;
  limit: number;
  offset: number;
}

const phones = (c: Pick<Contact, "phone" | "mobilePhone">) => [c.phone, c.mobilePhone].filter(Boolean).join(", ");

export function contactRows(contacts: Contact[]): string[][] {
  return contacts.map((c) => [
    String(c.id),
    dash(c.externalId),
    dash(c.name),
    dash(c.type),
    dash(c.email),
    dash(phones(c)),
  ]);
}

export function contactsCommand(): Command {
  return dataCommand("contacts")
    .description("List contacts: the people and companies that hold contracts.")
    .argument("[search]", "text to match in name, email, phone, contact number or personal identity number")
    .option("--type <list>", "contact types, comma-separated (PRIVATE, COMPANY)")
    .option("--limit <n>", "results per page (max 100)", parseLimit, 20)
    .option("--offset <n>", "results to skip", parseNonNegativeInt, 0)
    .action(async (search: string | undefined, flags: ContactsFlags) => {
      const { client, condominiumId } = await dataContext(flags);
      const result = await searchContacts(client, condominiumId, {
        text: search,
        types: flags.type,
        limit: flags.limit,
        offset: flags.offset,
      });
      if (flags.json) return printJson(result);
      if (result.results.length === 0 && flags.offset === 0) return console.log("No matching contacts.");
      if (result.results.length > 0) {
        console.log(renderTable(["ID", "Contact no", "Name", "Type", "Email", "Phone"], contactRows(result.results)));
      }
      console.log(pageFooter(result.total, flags.offset, result.results.length));
    });
}

export function contactDetails(c: Contact): string {
  return keyValues([
    ["Name", c.name],
    ["Type", c.type],
    ["Contact no", c.externalId],
    ["Email", c.email],
    ["Phone", phones(c)],
    ["Address", [c.address1, c.address2, [c.zip, c.city].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    ["Active", c.isActive === false ? styleText("red", "no") : undefined],
    ["Protected identity", c.isProtected ? styleText("yellow", "yes") : undefined],
  ]);
}

export function contactContractRows(holders: ContractHolderSummary[]): string[][] {
  return holders.map((h) => [
    String(h.id),
    dash(h.rentalObject?.objectTypeName),
    dash(h.rentalObject?.apartmentNo),
    dash(h.rentalObject?.address1),
    dash(h.contractRelation),
    h.contractStatus === "VALID" ? styleText("green", h.contractStatus) : dash(h.contractStatus),
    dash(h.contractFromDate),
    dash(h.contractToDate),
  ]);
}

export function contactInvoiceRows(invoices: ContactInvoice[]): string[][] {
  return invoices.map((i) => [
    String(i.id),
    dash(i.externalInvoiceNo),
    dash(i.dueDate),
    formatAmount(i.total),
    formatAmount(i.balance),
    dash(i.rentalContractId),
  ]);
}

export function contactCommand(): Command {
  return dataCommand("contact")
    .description("Show a contact: details, the contracts they hold or held, and invoices addressed to them.")
    .argument("<id>", "contact ID (from 'phm-cli contacts', or Contact ID in 'phm-cli resident')", parsePositiveInt)
    .option("--invoices <n>", "how many recent invoices to show (max 100)", parseLimit, 5)
    .action(async (id: number, flags: DataFlags & { invoices: number }) => {
      const { client, condominiumId } = await dataContext(flags);
      const [contact, contracts, invoices] = await Promise.all([
        getContact(client, condominiumId, id),
        getContactContracts(client, condominiumId, id),
        getContactInvoices(client, condominiumId, id, flags.invoices),
      ]);
      if (flags.json) return printJson({ contact, contracts, invoices });

      console.log(contactDetails(contact));
      console.log();
      if (contracts.results.length > 0) {
        console.log(
          renderTable(
            ["Holder ID", "Object type", "Apt no", "Address", "Relation", "Status", "From", "To"],
            contactContractRows(contracts.results),
          ),
        );
      } else {
        console.log("No contracts.");
      }
      if (invoices.results.length > 0) {
        console.log();
        console.log(renderTable(["Invoice ID", "Invoice no", "Due date", "Total", "Balance", "Contract ID"], contactInvoiceRows(invoices.results)));
        console.log(
          styleText(
            "gray",
            `Showing ${invoices.results.length} of ${invoices.total} invoices addressed to this contact. ` +
              "Co-owners' invoices may be addressed to the other owner; use 'phm-cli invoices --resident <holder id>'.",
          ),
        );
      }
    });
}
