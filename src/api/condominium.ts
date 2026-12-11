import type { PhmClient } from "./client.js";
import type {
  ContractHolderDetail,
  ContractHolderSummary,
  InvoiceDetail,
  InvoiceItem,
  ObjectAddress,
  Paged,
} from "./models.js";
import { dateFilter, eqFilter, facetFilter, order, paging, searchFilter } from "./query.js";

const base = (condominiumId: number) => `/api/condominium/${condominiumId}`;

/** All property addresses with their object IDs (the endpoint pages at 20 unless asked for all). */
export function getObjectAddresses(client: PhmClient, condominiumId: number): Promise<Paged<ObjectAddress>> {
  return client.get(`${base(condominiumId)}/so/object-addresses`, paging(-1));
}

export interface ContractHolderSearch {
  text?: string;
  /** Comma-separated; default `Kontraktsinnehavare`. */
  relations?: string;
  /** Comma-separated; default `VALID` unless `allStatuses`. */
  statuses?: string;
  allStatuses?: boolean;
  apartmentTypes?: string;
  objectTypes?: string;
  /** Contract start date range, yyyy-mm-dd. */
  fromDate?: string;
  toDate?: string;
  limit?: number;
  offset?: number;
}

export function searchContractHolders(
  client: PhmClient,
  condominiumId: number,
  s: ContractHolderSearch = {},
): Promise<Paged<ContractHolderSummary>> {
  return client.get(`${base(condominiumId)}/v2/contract-holders`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("contractFromDate desc"),
    ...facetFilter("contractRelation", s.relations ?? "Kontraktsinnehavare"),
    ...facetFilter("contractStatus", s.statuses ?? (s.allStatuses ? undefined : "VALID")),
    ...facetFilter("rentalObject.apartmentTypeName", s.apartmentTypes),
    ...facetFilter("rentalObject.objectTypeName", s.objectTypes),
    ...dateFilter("contractFromDate", "ge", s.fromDate),
    ...dateFilter("contractFromDate", "le", s.toDate),
    ...searchFilter(
      [
        "rentalContact.name",
        "rentalContact.phone",
        "rentalContact.mobilePhone",
        "rentalContact.email",
        "rentalObject.apartmentNo",
        "rentalObject.governmentApartmentNo",
        "rentalObject.apartmentIdentityNumber",
      ],
      s.text,
    ),
  ]);
}

export function getContractHolder(client: PhmClient, condominiumId: number, id: number): Promise<ContractHolderDetail> {
  return client.get(`${base(condominiumId)}/v2/contract-holders/${id}`);
}

/** The fields the board UI's customer-invoice search matches. */
export const INVOICE_SEARCH_FIELDS = [
  "contact.name",
  "contact.ssn",
  "contact.externalId",
  "externalInvoiceNo",
  "ocr",
  "rentalContractExternalId",
];

export interface InvoiceSearch {
  /** Matches name, personal identity number, customer number, invoice number, OCR or contract number. */
  text?: string;
  rentalContractId?: number;
  contactId?: number;
  limit?: number;
  offset?: number;
}

export function getInvoices(client: PhmClient, condominiumId: number, s: InvoiceSearch = {}): Promise<Paged<InvoiceItem>> {
  return client.get(`${base(condominiumId)}/v2/invoices`, [
    ...eqFilter("rentalContractId", s.rentalContractId),
    ...eqFilter("contact.id", s.contactId),
    ...searchFilter(INVOICE_SEARCH_FIELDS, s.text),
    ...paging(s.limit ?? 10, s.offset),
    ...order("dueDate desc"),
  ]);
}

export function getInvoice(client: PhmClient, condominiumId: number, id: number): Promise<InvoiceDetail> {
  return client.get(`${base(condominiumId)}/v2/invoices/${id}`);
}
