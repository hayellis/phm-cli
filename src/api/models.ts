// Response types for the PHM Digital board API, matching docs/data-model.md.
//
// Field names and types come from a capture of the board UI's responses (structure only) and
// read-only checks against real data. Fields only ever observed as `null` are typed by their
// likely value type plus `null`. The API returns more fields than are typed here; `--json`
// prints everything.
//
// Contacts, invoices, owner-transfer signers and brokers carry `ssn` (personnummer). Never print
// it in human output.

/** Decimal amount as the API sends it, e.g. "4075.00". */
export type Money = string;
/** Calendar date, yyyy-mm-dd. */
export type IsoDate = string;
/** Timestamp, ISO 8601. */
export type IsoDateTime = string;

/** Known values plus any other string the API may add. */
type OpenUnion<T extends string> = T | (string & {});

export interface Paged<T> {
  total: number;
  results: T[];
}

export interface CondominiumRef {
  id: number;
  name: string;
}

interface Timestamps {
  createdAt?: IsoDateTime;
  updatedAt?: IsoDateTime | null;
}

export interface FlatAddress {
  address1?: string;
  zip?: string;
  city?: string;
}

// ---------------------------------------------------------------------------------------------
// Rental objects (v2/objects): apartments, parking spaces and other spaces under contract.

export type ObjectTypeName = OpenUnion<"Bostadsrätt" | "Hyresrätter" | "Parkering">;

/** The object fields every embedding carries. */
export interface RentalObjectCore {
  id: number;
  externalId?: string;
  apartmentNo?: string | null;
  apartmentIdentityNumber?: string;
  governmentApartmentNo?: string | null;
  apartmentTypeCode?: string;
  /** e.g. "3 RoK brf". */
  apartmentTypeName?: string;
  objectTypeName?: ObjectTypeName;
  /** Square metres, decimal string ("73.0000"). */
  size?: string;
  /** Yearly rent/fee (12 × the monthly total), decimal string; not a year. */
  rentYear?: Money;
}

/** All scalar object fields (detail endpoints and the copies embedded in invoices). */
export interface RentalObjectAttributes extends RentalObjectCore, Timestamps {
  erpId?: string;
  customerNumber?: string;
  objectTypeCode?: string;
  /** Share of the association, decimal string. */
  share?: string;
  shareCostCapital?: Money;
  shareCostExCapital?: Money;
  transferFee?: Money;
  balanceFund?: Money;
  extraFee?: Money;
  distrained?: boolean;
  availableFrom?: IsoDate | null;
  stairs?: string | null;
  otherSpaceCode?: string | null;
  otherSpacePlace?: string | null;
  vehicleSpaceCode?: string | null;
  vehicleSpacePlace?: string | null;
}

/** `v2/objects` and `v2/objects/{id}`. */
export interface RentalObject extends RentalObjectAttributes {
  condominium?: CondominiumRef;
  address?: FlatAddress;
  /** List only, with `showContacts=True`: the object's contacts (current holders). */
  contacts?: { id: number; name: string }[];
  /** Detail only. */
  rentalBuilding?: RentalBuilding;
  /** Detail only. The monthly fee lines belong to the object, not the contract. */
  rentalObjectRents?: RentComponent[];
}

/** Embedded in object detail; no endpoint of its own. */
export interface RentalBuilding extends Timestamps {
  id: number;
  erpId?: string;
  address?: string;
  companyCode?: string;
  blockCode?: string;
  blockTitle?: string | null;
  areaCode?: string | null;
  areaTitle?: string | null;
  estateCode?: string | null;
  estateTitle?: string | null;
}

/** One monthly fee line (`rentalObjectRents[]`). */
export interface RentComponent extends Timestamps {
  id: number;
  externalId?: string;
  type: OpenUnion<"BASE" | "ADDON">;
  /** e.g. "Årsavgift bostad", "Bredband". */
  text: string;
  amount: Money;
  fromDate?: IsoDate;
  toDate?: IsoDate | null;
}

/** `v2/objects/{id}/mortgages`. */
export interface Mortgage extends Timestamps {
  id: number;
  externalId?: string | null;
  mortgageNo: string;
  mortgageCode?: string;
  mortgageName?: string;
  registrationDate?: IsoDate;
  fromDate?: IsoDate;
  toDate?: IsoDate | null;
}

// ---------------------------------------------------------------------------------------------
// Contacts (v2/contacts): the person or company in the ledger.

export type ContactType = OpenUnion<"PRIVATE" | "COMPANY">;

export interface ContactSummary {
  id: number;
  /** The contact's own number in the ledger (unique per contact). */
  externalId?: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  mobilePhone?: string | null;
  /** Personal identity number. Never print it. */
  ssn?: string;
  type?: ContactType;
}

/** `v2/contacts/{id}` and the `contact` embedded in contract-holder detail. */
export interface Contact extends ContactSummary, FlatAddress, Timestamps {
  /** Same for every contact in a condominium (the association's ERP account), not per contact. */
  erpId?: string;
  /** Same for every contact in a condominium, not per contact. */
  customerNumber?: string;
  address2?: string | null;
  isActive?: boolean;
  isProtected?: boolean;
  condominium?: CondominiumRef;
}

// ---------------------------------------------------------------------------------------------
// Rental contracts and contract holders.

export type ContractRelation = OpenUnion<"Kontraktsinnehavare" | "Andrahandshyresgäst">;
export type ContractStatus = OpenUnion<"VALID" | "TERMINATED">;

/** Contract fields embedded in contract-holder lists. Contracts have no endpoint of their own. */
export interface RentalContractSummary {
  id: number;
  externalId?: string;
  /** e.g. "TRANSFER_AGREEMENT". */
  contractType?: string;
  /** e.g. "Månad". */
  debitPeriod?: string;
  status?: string;
  /** "true"/"false" as a string. */
  isActive?: string;
  fromDate?: IsoDate;
  toDate?: IsoDate | null;
  lastDebitDate?: IsoDate | null;
  noticeBy?: string | null;
  noticeDate?: IsoDate | null;
}

/** Contract embedded in contract-holder detail, with its object (building and rents included). */
export interface RentalContract extends RentalContractSummary, Timestamps {
  erpId?: string;
  customerNumber?: string;
  rentalObject: RentalObject;
}

interface ContractHolderBase extends Timestamps {
  /** Contract-holder ID; `MemberObject.rentalContractContactId` points here. */
  id: number;
  condominium?: CondominiumRef;
  contractRelation: ContractRelation;
  contractStatus: ContractStatus;
  contractFromDate: IsoDate;
  contractToDate?: IsoDate | null;
  /** Percentage owned when a contract has several holders (co-ownership). */
  ownedShare?: string | null;
  externalContractNo?: string | null;
}

/**
 * `v2/contract-holders`: one contact's role on one contract. A contract has 1-3 holders; a
 * contact can hold several contracts. The list embeds `rentalContact`/`rentalContract`/`rentalObject`.
 */
export interface ContractHolderSummary extends ContractHolderBase {
  customerNumber?: string;
  erpId?: string;
  rentalContact: ContactSummary;
  rentalContract: RentalContractSummary;
  rentalObject: RentalObjectCore & FlatAddress;
}

/** `v2/contract-holders/{id}`. The detail embeds `contact` and `rentalContract.rentalObject` instead. */
export interface ContractHolderDetail extends ContractHolderBase {
  contact: Contact;
  depositAmount?: Money | null;
  dueBalance?: Money | null;
  prepaidRentAmount?: Money | null;
  rentalContract: RentalContract;
}

// ---------------------------------------------------------------------------------------------
// Invoices (v2/invoices). An invoice belongs to one contract and is addressed to one contact,
// which for co-owned contracts may be another holder: filter by `rentalContractId`.

export type RegulationStatus = OpenUnion<"PAID">;

/** The addressee embedded in invoices. */
export interface InvoiceContact extends FlatAddress {
  id: number;
  externalId?: string;
  name: string;
  /** Personal identity number. Never print it. */
  ssn?: string;
  email?: string | null;
  mobilePhone?: string | null;
}

/** `v2/invoices` list item. */
export interface InvoiceItem extends Timestamps {
  id: number;
  externalId?: string;
  erpId?: string;
  customerNumber?: string;
  externalInvoiceNo: string;
  ocr?: string;
  /** e.g. "INVOICE". */
  type?: string;
  /** e.g. "HYRA". */
  paymentType?: string;
  total: Money;
  balance?: Money;
  vat?: Money;
  handlingFee?: Money;
  reduction?: Money;
  roundoff?: Money;
  invoiceDate?: IsoDate;
  dueDate?: IsoDate;
  periodFrom?: IsoDate;
  periodTo?: IsoDate;
  noticeDate?: IsoDate | null;
  regulationStatus?: RegulationStatus;
  isActive?: boolean;
  externalContractNo?: string | null;
  rentalContractId?: number;
  rentalContractExternalId?: string;
  condominium?: CondominiumRef;
  contact?: InvoiceContact;
  rentalContract?: {
    status?: string;
    fromDate?: IsoDate;
    toDate?: IsoDate | null;
    rentalObject?: RentalObjectAttributes & FlatAddress;
  };
}

export interface InvoiceRow extends Timestamps {
  id: number;
  text: string;
  total: Money;
  vat?: Money;
  vatPercentage?: string;
}

export interface InvoiceVat {
  amount: Money;
  amountBasis: Money;
  percentage: string;
}

/** `v2/invoices/{id}`. */
export interface InvoiceDetail extends InvoiceItem {
  rows?: InvoiceRow[];
  vats?: InvoiceVat[];
  files?: unknown[];
}

/** `v2/contacts/{id}/invoices` and `v2/objects/{id}/invoices`: a reduced invoice, plus the holder. */
export interface ContactInvoice {
  id: number;
  externalInvoiceNo: string;
  invoiceDate?: IsoDate;
  dueDate?: IsoDate;
  total: Money;
  balance?: Money;
  rentalContractId: number;
  rentalContractExternalId?: string;
  /** Seen on the contact endpoint. */
  contractHolderId?: number;
  contact?: Pick<InvoiceContact, "id" | "externalId" | "name">;
}

// ---------------------------------------------------------------------------------------------
// Member register (residents, members/{id}). Separate from the contract ledger.

/** `residents[].rentalObjects[]`: links a member to an object and contract holder. */
export interface MemberObject extends Timestamps {
  id: number;
  rentalObjectId: number;
  /** Null for roughly half the rows. */
  rentalContractId: number | null;
  rentalContractExternalId?: string;
  /** A contract-holder ID (`ContractHolderSummary.id`), despite the name. */
  rentalContractContactId: number;
  rentalContractRelationType?: OpenUnion<"MAIN_HOLDER" | "Kontraktsinnehavare">;
  /** Unknown ID space: not a rental object, building or service object. */
  propertyId?: number;
  rentalObjectExternalId?: string;
  rentalObjectAddress1?: string;
  rentalObjectZip?: string;
  rentalObjectCity?: string;
  rentalObjectApartmentNo?: string | null;
  rentalObjectSize?: string;
  rentalObjectTypeName?: ObjectTypeName;
}

/** `residents` list item: an association member. */
export interface Member extends Timestamps {
  id: number;
  condominiumId?: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  /** For private members this holds their personal identity number. Never print it. */
  organizationNo?: string | null;
  /** Summary of the member's apartments; the list is sorted by it. */
  apartmentsInfo?: string;
  /** Portal user, when the member has logged in to PHM. */
  orgUserId?: number | null;
  orgUser?: { id: number; userId: string; name: string; lastLoginAt?: IsoDateTime } | null;
  /** Link to the ledger contact, when set. */
  rentalContactId?: number | null;
  rentalContactExternalId?: string | null;
  rentalObjects?: MemberObject[];
}

/** `members/{id}`: the member as a portal user. The `{id}` is the portal-user ID (`Member.orgUserId`), not `Member.id`. */
export interface MemberDetail extends Timestamps {
  /** Portal-user ID. */
  id: number;
  userId?: string;
  condominiumId?: number;
  name: string;
  email?: string | null;
  phone?: string | null;
  /** Personal identity number for private members. Never print it. */
  organizationNo?: string | null;
  organizationType?: string;
  rentalContactId?: number | null;
  lastLoginAt?: IsoDateTime;
  expireAt?: IsoDateTime | null;
}

// ---------------------------------------------------------------------------------------------
// Property maintenance (so/): service objects grouped by street address. Not rental objects; they
// only match rental objects by address text.

export interface ProjectType {
  id: number;
  /** e.g. "Fastighetsskötsel". */
  name: string;
  type: string;
  description?: string | null;
}

/** `so/object-addresses` item. */
export interface ObjectAddress {
  address: string;
  city: string;
  objects: {
    /** A service-object ID (`ServiceObject.id`), not a rental-object ID. */
    objectId: number;
    projectId: number;
    projectType?: ProjectType;
  }[];
}

export type ServiceOrderStatus = OpenUnion<"NEW" | "ONGOING" | "PAUSED" | "COMPLETED" | "CANCELED">;
/** "RECURING_ORDER" is PHM's spelling. */
export type ServiceOrderType = OpenUnion<"SERVICE_ORDER" | "ADD_ON_ORDER" | "RECURING_ORDER">;

/**
 * `so/service-orders` and `so/service-orders/{id}`: a maintenance or repair request on a service object.
 * Carries door codes and master-key details: never print `appartmentDoorCode`, `appartmentMasterKey`
 * or `reporterSsn` in human output.
 */
export interface ServiceOrder extends Timestamps {
  id: number;
  externalId?: string;
  /** The contractor's case number. */
  registrationNumber?: string;
  type: ServiceOrderType;
  status: ServiceOrderStatus;
  /** e.g. LOW, MEDIUM. */
  priority?: string;
  title?: string;
  description?: string;
  internalNotes?: string;
  /** When the order was created in the contractor's system; lists are ordered by it. */
  externalCreatedAt?: IsoDateTime;
  workStart?: IsoDateTime | null;
  workEnd?: IsoDateTime | null;
  workReport?: string | null;
  workingSite?: string;
  placeOfService?: string | null;
  accessType?: string;
  /** Service object (`ServiceObject.id`), not a rental object. */
  objectId: number;
  object?: { id: number; address?: string; zip?: string; city?: string; type?: string; projectType?: ProjectType };
  projectId?: number;
  project?: { id: number; name: string; systemId?: string };
  /** Matches a rental contract's `externalId` when set (rare). */
  contractExternalId?: string | null;
  appartmentNumber?: string;
  /** Door code. Never print it. */
  appartmentDoorCode?: string;
  /** Master-key details. Never print them. */
  appartmentMasterKey?: string;
  appartmentMasterKeyAllowEntry?: boolean;
  hasPetsInApartment?: boolean;
  reporterName?: string;
  reporterEmail?: string;
  reporterPhone?: string;
  /** Personal identity number. Never print it. */
  reporterSsn?: string | null;
  residentName?: string | null;
  orgUserId?: number | null;
  afaCodeId?: number | null;
  /** Fault classification. */
  afaCode?: { id: number; code: string; name: string; parent?: { id: number; code: string; name: string } } | null;
  isTaxDeductible?: boolean;
  invoicingCost?: Money;
  invoiceTotalAmount?: Money | null;
  originSystem?: string;
  syncStatus?: string;
  comments?: ServiceOrderComment[];
}

export interface ServiceOrderComment extends Timestamps {
  id: number;
  serviceOrderId: number;
  text: string;
  /** Who wrote it at the contractor. */
  salesName?: string;
  source?: string;
  isVisible?: boolean;
  isRead?: boolean;
  externalCreatedAt?: IsoDateTime;
}

/** `so/service-orders/{id}/work-orders`: work done on a service order. */
export interface WorkOrder extends Timestamps {
  id: number;
  serviceOrderId: number;
  externalId?: string;
  date?: IsoDateTime;
  description?: string;
  salesName?: string;
  salesExternalId?: string;
}

/** `so/service-orders/status-summary`: counts per status, plus `total`. */
export type ServiceOrderStatusSummary = Record<string, number>;

/** `so/objects` item. Only field names were captured; the types here are inferred. */
export interface ServiceObject extends Timestamps {
  id: number;
  externalId?: string;
  name?: string;
  type?: string;
  description?: string | null;
  address?: string;
  zip?: string;
  city?: string;
  projectId?: number;
  projectExternalId?: string;
  projectTypeId?: number;
  projectType?: ProjectType;
  isVisibleForBoard?: boolean;
  isVisibleForMember?: boolean;
  isVisibleInPortal?: boolean;
}

// ---------------------------------------------------------------------------------------------
// Share transactions (v2/share-transactions): the association's ownership register. Every change
// of ownership of a bostadsrätt, including ones made before PHM (owner-transfers only holds sales
// handled in the portal, from 2025).

export type ShareTransactionPartyType = OpenUnion<"BUYER" | "SELLER">;

export interface ShareTransactionParty {
  type: ShareTransactionPartyType;
  /**
   * Percent as a decimal string, as recorded. Buyers carry the share they get. Sellers usually carry a
   * negative share given up, but a remaining co-owner listed as seller can carry a positive one.
   */
  share: string;
  contact: {
    id: number;
    name: string;
    /** Personal identity number. Never print it. */
    ssn?: string | null;
    zip?: string | null;
    city?: string | null;
  };
}

export interface ShareTransaction extends Timestamps {
  id: number;
  externalId?: string;
  erpId?: string;
  customerNumber?: string;
  contractDate?: IsoDate;
  accessionDate?: IsoDate;
  purchasePrice?: Money;
  /** Inheritance or division of property rather than a sale. */
  isHeritage?: boolean;
  condominium?: CondominiumRef;
  rentalObject: { id: number; apartmentNo?: string; apartmentTypeCode?: string; objectTypeCode?: string };
  /** One entry per buyer and seller; a party can appear as both (e.g. taking over a co-owner's share). */
  contacts: ShareTransactionParty[];
  buyerRentalContract?: Pick<RentalContractSummary, "id" | "externalId" | "status" | "fromDate" | "toDate"> | null;
  /** Null for the first registered transaction (e.g. a new production or the ledger's starting point). */
  sellerRentalContract?: Pick<RentalContractSummary, "id" | "externalId" | "status" | "fromDate" | "toDate"> | null;
}

// ---------------------------------------------------------------------------------------------
// Owner transfers (owner-transfers): sales handled in the PHM portal (broker, signing, approval).
// The service holds no older or initial transfers; see share transactions for full history.

/** REGISTERED and CANCELLED seen in data; WAITING_* while in progress. */
export type OwnerTransferStatus = OpenUnion<"CANCELLED" | "REGISTERED" | "WAITING_APPROVAL" | "WAITING_SIGNATURE">;

export interface OwnerTransfer extends Timestamps {
  id: number;
  status: OwnerTransferStatus;
  rentalObjectId: number | null;
  /** List and detail; null when the transfer isn't tied to an object. */
  rentalObjectApartmentNo?: string | null;
  rentalObjectApartmentIdentityNumber?: string | null;
  brokerCompany?: { id: number; name: string; organizationNo?: string } | null;
  rentalObject?: Pick<
    RentalObjectCore,
    "id" | "externalId" | "apartmentNo" | "apartmentIdentityNumber" | "apartmentTypeCode" | "apartmentTypeName" | "objectTypeName"
  > & { address1?: string; objectTypeCode?: string };
  /** Linked case (`cases/{id}`). */
  caseId?: number | null;
  price?: Money;
  contractDate?: IsoDate;
  accessionDate?: IsoDate;
  debtCheckDate?: IsoDate;
  isSellerWithoutDebt?: boolean;
  brokerCompanyName?: string;
  brokerName?: string;
  brokerEmail?: string;
  brokerPhone?: string;
  /** Personal identity number. Never print it. */
  brokerSsn?: string;
  signers?: {
    id: number;
    orgUserId: number | null;
    name: string;
    role: string;
    email?: string;
    phone?: string;
    /** Personal identity number. Never print it. */
    ssn?: string;
  }[];
}

/** `owner-transfers/{id}/buyers` item. */
export interface OwnerTransferBuyer extends FlatAddress, Timestamps {
  id: number;
  ownerTransferId: number;
  name: string;
  type?: string;
  organizationNo?: string;
  ownerShare?: string;
  email?: string;
  mobilePhone?: string;
}

// ---------------------------------------------------------------------------------------------
// Meetings (meetings, meetings/{id}): board meetings, general meetings (stämmor) and statutory
// meetings, with participants, agenda and attachments.

export interface UserRef {
  id: number;
  name: string;
}

export type MeetingType = OpenUnion<"BOARD" | "GENERAL" | "STATUTORY">;

export interface MeetingBoardYear {
  id: number;
  year: number;
}

interface MeetingBase extends Timestamps {
  id: number;
  name: string;
  type: MeetingType;
  /** Running meeting number within the association or board year. */
  number?: number | null;
  startTime?: IsoDateTime | null;
  endTime?: IsoDateTime | null;
  location?: string | null;
  isVideoMeeting?: boolean;
  url?: string | null;
  description?: string | null;
  sendInvitations?: boolean;
  agendaId?: number | null;
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
}

/** `meetings` list item. Carries `boardYear` (detail has `boardYearId` instead). */
export interface Meeting extends MeetingBase {
  boardYear?: MeetingBoardYear | null;
}

export interface MeetingAgendaRow extends Timestamps {
  id: number;
  agendaId: number;
  paragraphNumber?: number | null;
  title?: string | null;
  type?: string | null;
  /** Free-text draft for the agenda item; may contain internal board text. */
  draftText?: string | null;
  description?: string | null;
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
}

export interface MeetingAgenda extends Timestamps {
  id: number;
  status?: string | null;
  rows?: MeetingAgendaRow[];
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
}

export interface MeetingParticipant extends Timestamps {
  id: number;
  meetingId: number;
  /** Unverified link: likely portal-user ID (`MemberDetail.id` / `Member.orgUserId`). */
  orgUserId?: number | null;
  name: string;
  email?: string | null;
  meetingRole?: string | null;
  isSecretary?: boolean;
  isAdjuster?: boolean;
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
}

export interface MeetingAttachment extends Timestamps {
  id: number;
  name: string;
  description?: string | null;
  /** File size in bytes. */
  size?: number | null;
  isSystem?: boolean;
  folderId?: number | null;
  type?: string | null;
  hasComments?: boolean;
  createdBy?: UserRef | null;
  updatedBy?: UserRef | null;
}

/** `meetings/{id}` detail. Has `boardYearId` instead of `boardYear`, plus agenda, participants and attachments. */
export interface MeetingDetail extends MeetingBase {
  boardYearId?: number | null;
  /** Null when `agendaId` is null. */
  agenda?: MeetingAgenda | null;
  participants?: MeetingParticipant[];
  attachments?: MeetingAttachment[];
}
