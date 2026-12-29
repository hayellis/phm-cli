import { PhmApiError, type PhmClient } from "./client.js";
import type {
  Contact,
  ContactInvoice,
  ContractHolderDetail,
  ContractHolderSummary,
  InvoiceDetail,
  InvoiceItem,
  Meeting,
  MeetingDetail,
  Member,
  MemberDetail,
  Mortgage,
  ObjectAddress,
  OwnerTransfer,
  OwnerTransferBuyer,
  Paged,
  RentalObject,
  ServiceOrder,
  ServiceOrderStatusSummary,
  ShareTransaction,
  WorkOrder,
} from "./models.js";
import { dateFilter, eqFilter, facetFilter, order, paging, searchFilter, type QueryPairs } from "./query.js";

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

/** The types the board UI lists by default (recurring orders have their own view). */
export const DEFAULT_SERVICE_ORDER_TYPES = "SERVICE_ORDER,ADD_ON_ORDER";

export interface ServiceOrderSearch {
  /** Matches title, description, registration number, reporter, apartment number or address. */
  text?: string;
  /** Comma-separated (NEW, ONGOING, PAUSED, COMPLETED, CANCELED); default: any. */
  statuses?: string;
  /** Comma-separated; default SERVICE_ORDER,ADD_ON_ORDER. */
  types?: string;
  objectId?: number;
  /** Created on or after this date, yyyy-mm-dd. */
  since?: string;
  limit?: number;
  offset?: number;
}

/** Datetime `ge` filters need a full timestamp; a bare date is rejected with HTTP 400. */
function sinceFilter(field: string, date: string | undefined): QueryPairs {
  const [pair] = dateFilter(field, "ge", date);
  return pair ? [["filter", `${pair[1]}T00:00:00Z`]] : [];
}

export function searchServiceOrders(
  client: PhmClient,
  condominiumId: number,
  s: ServiceOrderSearch = {},
): Promise<Paged<ServiceOrder>> {
  return client.get(`${base(condominiumId)}/so/service-orders`, [
    ...facetFilter("type", s.types ?? DEFAULT_SERVICE_ORDER_TYPES),
    ...paging(s.limit ?? 20, s.offset),
    ...order("externalCreatedAt desc"),
    ...searchFilter(
      ["title", "description", "registrationNumber", "reporterName", "residentName", "appartmentNumber", "object.address"],
      s.text,
    ),
    ...facetFilter("status", s.statuses),
    ...eqFilter("objectId", s.objectId),
    ...sinceFilter("externalCreatedAt", s.since),
  ]);
}

export function getServiceOrder(client: PhmClient, condominiumId: number, id: number): Promise<ServiceOrder> {
  return client.get(`${base(condominiumId)}/so/service-orders/${id}`);
}

export function getWorkOrders(client: PhmClient, condominiumId: number, serviceOrderId: number): Promise<Paged<WorkOrder>> {
  return client.get(`${base(condominiumId)}/so/service-orders/${serviceOrderId}/work-orders`, [
    ...paging(-1),
    ...order("createdAt desc"),
  ]);
}

export function getServiceOrderStatusSummary(
  client: PhmClient,
  condominiumId: number,
  since?: string,
): Promise<ServiceOrderStatusSummary> {
  return client.get(`${base(condominiumId)}/so/service-orders/status-summary`, sinceFilter("externalCreatedAt", since));
}

export interface ShareTransactionSearch {
  /** Matches a party's name, the apartment number or the transaction number. */
  text?: string;
  rentalObjectId?: number;
  contactId?: number;
  /** Contract date on or after, yyyy-mm-dd. */
  since?: string;
  /** Only inheritance/division (true) or only sales (false). */
  heritage?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * The ownership register, newest contract date first. With filters on parties (`contacts.contact.*`)
 * `total` counts matching party rows, not transactions, so it can exceed what the pages hold.
 */
export function searchShareTransactions(
  client: PhmClient,
  condominiumId: number,
  s: ShareTransactionSearch = {},
): Promise<Paged<ShareTransaction>> {
  return client.get(`${base(condominiumId)}/v2/share-transactions`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("contractDate desc"),
    ...searchFilter(["contacts.contact.name", "rentalObject.apartmentNo", "externalId"], s.text),
    ...eqFilter("rentalObject.id", s.rentalObjectId),
    ...eqFilter("contacts.contact.id", s.contactId),
    ...dateFilter("contractDate", "ge", s.since),
    ...eqFilter("isHeritage", s.heritage),
  ]);
}

export function getShareTransaction(client: PhmClient, condominiumId: number, id: number): Promise<ShareTransaction> {
  return client.get(`${base(condominiumId)}/v2/share-transactions/${id}`);
}

/** Drops repeated transactions (party filters return one row per matching party). */
export function uniqueTransactions(transactions: ShareTransaction[]): ShareTransaction[] {
  const seen = new Set<number>();
  return transactions.filter((t) => !seen.has(t.id) && seen.add(t.id));
}

export interface MemberSearch {
  /** Matches name, email, phone, apartments or personal identity number. */
  text?: string;
  limit?: number;
  offset?: number;
}

/** The member register (`residents`), sorted by apartment like the board UI. */
export function searchMembers(client: PhmClient, condominiumId: number, s: MemberSearch = {}): Promise<Paged<Member>> {
  return client.get(`${base(condominiumId)}/residents`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("apartmentsInfo asc"),
    ...searchFilter(["name", "email", "phone", "apartmentsInfo", "organizationNo"], s.text),
  ]);
}

/** One register entry by its register ID (there is no `residents/{id}` for it). */
export async function getMember(client: PhmClient, condominiumId: number, id: number): Promise<Member | null> {
  const result = await client.get<Paged<Member>>(`${base(condominiumId)}/residents`, eqFilter("id", id));
  return result.results[0] ?? null;
}

/** The member's portal account; takes the portal-user ID (`Member.orgUserId`). */
export function getMemberPortalUser(client: PhmClient, condominiumId: number, orgUserId: number): Promise<MemberDetail> {
  return client.get(`${base(condominiumId)}/members/${orgUserId}`);
}

export interface MeetingSearch {
  /** Matches meeting name or location. */
  text?: string;
  /** Comma-separated, e.g. "BOARD,GENERAL,STATUTORY". */
  types?: string;
  /** Board year, e.g. 2026. */
  year?: number;
  /** Start time on or after this date, yyyy-mm-dd. */
  since?: string;
  limit?: number;
  offset?: number;
}

/** Board, general and statutory meetings, newest start time first. */
export function searchMeetings(
  client: PhmClient,
  condominiumId: number,
  s: MeetingSearch = {},
): Promise<Paged<Meeting>> {
  return client.get(`${base(condominiumId)}/meetings`, [
    ...paging(s.limit ?? 20, s.offset),
    ...order("startTime desc"),
    ...searchFilter(["name", "location"], s.text),
    ...facetFilter("type", s.types),
    ...eqFilter("boardYear.year", s.year),
    ...sinceFilter("startTime", s.since),
  ]);
}

export function getMeeting(client: PhmClient, condominiumId: number, id: number): Promise<MeetingDetail> {
  return client.get(`${base(condominiumId)}/meetings/${id}`);
}

export interface DownloadedFile {
  id: number;
  data: Buffer;
  filename: string | null;
  contentType: string | null;
}

/** Downloads a file by ID from `/api/condominium/{condo}/files/{id}` with exact binary bytes. */
export async function downloadFile(
  client: PhmClient,
  condominiumId: number,
  fileId: number,
): Promise<DownloadedFile> {
  const path = `${base(condominiumId)}/files/${fileId}`;
  const response = await client.request(path, { accept: "*/*" });
  const data = Buffer.from(await response.arrayBuffer());
  if (!response.ok) {
    throw new PhmApiError("GET", path, response.status, data.toString("utf8"));
  }
  return {
    id: fileId,
    data,
    filename: parseContentDispositionFilename(response.headers.get("content-disposition")),
    contentType: response.headers.get("content-type"),
  };
}

/**
 * Extracts and sanitizes the filename from a Content-Disposition header (RFC 6266 / RFC 5987).
 * Prefers `filename*` (UTF-8 / Latin-1) over `filename`, and strips any directory components.
 */
export function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;

  const params = new Map<string, string>();
  const re = /;\s*([a-z0-9*_-]+)\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;]*))/gi;
  for (const match of header.matchAll(re)) {
    const key = match[1]!.toLowerCase();
    const rawValue = match[2] !== undefined ? match[2].replace(/\\(.)/g, "$1") : match[3]!.trim();
    if (!params.has(key)) params.set(key, rawValue);
  }

  const ext = params.get("filename*");
  if (ext) {
    const decoded = decodeExtValue(ext);
    if (decoded) {
      const safe = sanitizeFilename(decoded);
      if (safe) return safe;
    }
  }

  const plain = params.get("filename");
  if (plain) return sanitizeFilename(plain);

  return null;
}

function decodeExtValue(value: string): string | null {
  const first = value.indexOf("'");
  const second = first >= 0 ? value.indexOf("'", first + 1) : -1;
  if (first < 0 || second < 0) return null;
  const charset = value.slice(0, first).trim().toLowerCase();
  const encoded = value.slice(second + 1);
  if (charset === "utf-8" || charset === "utf8") {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return null;
    }
  }
  if (charset === "iso-8859-1" || charset === "latin1") {
    const bytes: number[] = [];
    for (let i = 0; i < encoded.length; i++) {
      if (encoded[i] === "%" && i + 2 < encoded.length) {
        const hex = Number.parseInt(encoded.slice(i + 1, i + 3), 16);
        if (Number.isNaN(hex)) return null;
        bytes.push(hex);
        i += 2;
      } else {
        bytes.push(encoded.charCodeAt(i) & 0xff);
      }
    }
    return Buffer.from(bytes).toString("latin1");
  }
  return null;
}

/** Strips control characters and directory components so a server header cannot escape the target directory. */
export function sanitizeFilename(raw: string): string | null {
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, "").trim();
  const baseName = cleaned.split(/[\\/]/).pop()?.trim() ?? "";
  if (!baseName || baseName === "." || baseName === "..") return null;
  return baseName;
}
