import type { PhmClient } from "./client.js";
import type {
  Contact,
  ContactInvoice,
  ContractHolderDetail,
  ContractHolderSummary,
  InvoiceDetail,
  InvoiceItem,
  Mortgage,
  ObjectAddress,
  OwnerTransfer,
  OwnerTransferBuyer,
  Paged,
  RentalObject,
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

export interface ObjectSearch {
  /** Matches number, address, zip, city, apartment identity/number or apartment type. */
  text?: string;
  /** Comma-separated, e.g. "Bostadsrätt,Parkering". */
  objectTypes?: string;
  /** Comma-separated apartment type names, e.g. "3 RoK brf". */
  apartmentTypes?: string;
  limit?: number;
  offset?: number;
}

/** Rental objects (apartments, parking, ...) with their current contacts. */
export function searchObjects(client: PhmClient, condominiumId: number, s: ObjectSearch = {}): Promise<Paged<RentalObject>> {
  return client.get(`${base(condominiumId)}/v2/objects`, [
    ["showContacts", "True"],
    ...paging(s.limit ?? 20, s.offset),
    ...order("id asc"),
    ...searchFilter(
      [
        "externalId",
        "address.address1",
        "address.zip",
        "address.city",
        "apartmentIdentityNumber",
        "apartmentTypeName",
        "apartmentNo",
        "governmentApartmentNo",
      ],
      s.text,
    ),
    ...facetFilter("apartmentTypeName", s.apartmentTypes),
    ...facetFilter("objectTypeName", s.objectTypes),
  ]);
}

export function getObject(client: PhmClient, condominiumId: number, id: number): Promise<RentalObject> {
  return client.get(`${base(condominiumId)}/v2/objects/${id}`);
}

/** Every contract holder of an object, current and past, newest contract first. */
export function getObjectHolders(
  client: PhmClient,
  condominiumId: number,
  objectId: number,
  limit = 20,
): Promise<Paged<ContractHolderSummary>> {
  return client.get(`${base(condominiumId)}/v2/contract-holders`, [
    ...eqFilter("rentalObject.id", objectId),
    ...paging(limit),
    ...order("contractFromDate desc"),
  ]);
}

export function getObjectMortgages(client: PhmClient, condominiumId: number, objectId: number): Promise<Paged<Mortgage>> {
  return client.get(`${base(condominiumId)}/v2/objects/${objectId}/mortgages`, [...paging(100), ...order("mortgageNo desc")]);
}

export interface ContactSearch {
  /** Matches name, email, phone, mobile, contact number (externalId) or personal identity number. */
  text?: string;
  /** Comma-separated: PRIVATE, COMPANY. */
  types?: string;
  limit?: number;
  offset?: number;
}

/** Contacts: the people and companies in the ledger. */
export function searchContacts(client: PhmClient, condominiumId: number, s: ContactSearch = {}): Promise<Paged<Contact>> {
  return client.get(`${base(condominiumId)}/v2/contacts`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("name asc"),
    ...searchFilter(["name", "email", "phone", "mobilePhone", "externalId", "ssn"], s.text),
    ...facetFilter("type", s.types),
  ]);
}

export function getContact(client: PhmClient, condominiumId: number, id: number): Promise<Contact> {
  return client.get(`${base(condominiumId)}/v2/contacts/${id}`);
}

/** Every contract a contact holds or held, newest first. */
export function getContactContracts(
  client: PhmClient,
  condominiumId: number,
  contactId: number,
  limit = 20,
): Promise<Paged<ContractHolderSummary>> {
  return client.get(`${base(condominiumId)}/v2/contract-holders`, [
    ...eqFilter("rentalContact.id", contactId),
    ...paging(limit),
    ...order("contractFromDate desc"),
  ]);
}

/** Invoices addressed to a contact, newest due date first. */
export function getContactInvoices(
  client: PhmClient,
  condominiumId: number,
  contactId: number,
  limit = 10,
): Promise<Paged<ContactInvoice>> {
  return client.get(`${base(condominiumId)}/v2/contacts/${contactId}/invoices`, [...paging(limit), ...order("dueDate desc")]);
}

export interface OwnerTransferSearch {
  /** Matches broker name, broker company, apartment number or apartment identity number. */
  text?: string;
  /** Comma-separated, e.g. "REGISTERED,CANCELLED". */
  statuses?: string;
  rentalObjectId?: number;
  limit?: number;
  offset?: number;
}

/** Sales of bostadsrätter, newest first. (The API rejects filters on the embedded object's address.) */
export function searchOwnerTransfers(
  client: PhmClient,
  condominiumId: number,
  s: OwnerTransferSearch = {},
): Promise<Paged<OwnerTransfer>> {
  return client.get(`${base(condominiumId)}/owner-transfers`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("createdAt desc"),
    ...searchFilter(["brokerName", "brokerCompanyName", "rentalObjectApartmentNo", "rentalObjectApartmentIdentityNumber"], s.text),
    ...facetFilter("status", s.statuses),
    ...eqFilter("rentalObjectId", s.rentalObjectId),
  ]);
}

export function getOwnerTransfer(client: PhmClient, condominiumId: number, id: number): Promise<OwnerTransfer> {
  return client.get(`${base(condominiumId)}/owner-transfers/${id}`);
}

export function getOwnerTransferBuyers(client: PhmClient, condominiumId: number, id: number): Promise<Paged<OwnerTransferBuyer>> {
  return client.get(`${base(condominiumId)}/owner-transfers/${id}/buyers`, [...paging(100), ...order("id asc")]);
}
