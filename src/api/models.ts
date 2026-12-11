// Loose shapes of the PHM responses the CLI reads. The API returns more; `--json` prints it all.
// Contacts carry `ssn` (personnummer) — never print it in human output.

export interface Paged<T> {
  total: number;
  results: T[];
}

export interface ObjectAddress {
  address: string;
  city: string;
  objects: { objectId: number; projectId: number; projectType?: { id: number; name: string; type: string } }[];
}

export interface Contact {
  id: number;
  externalId?: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  mobilePhone?: string | null;
  type?: string;
}

export interface RentalObjectSummary {
  id: number;
  externalId?: string;
  address1?: string;
  zip?: string;
  city?: string;
  apartmentNo?: string;
  apartmentIdentityNumber?: string;
  governmentApartmentNo?: string;
  apartmentTypeName?: string;
  objectTypeName?: string;
  size?: string;
  rentYear?: string;
}

/** List item from v2/contract-holders (the contact is `rentalContact` here). */
export interface ContractHolderSummary {
  id: number;
  contractFromDate: string;
  contractToDate?: string | null;
  contractRelation: string;
  contractStatus: string;
  ownedShare?: string | null;
  rentalContact: Contact;
  rentalContract: { id: number; externalId?: string; contractType?: string; status?: string; fromDate?: string };
  rentalObject: RentalObjectSummary;
}

export interface RentComponent {
  id: number;
  type: string;
  text: string;
  amount: string;
  fromDate?: string;
  toDate?: string | null;
}

/** v2/contract-holders/{id} (the contact is `contact` here). */
export interface ContractHolderDetail {
  id: number;
  condominium?: { id: number; name: string };
  contact: Contact;
  contractFromDate: string;
  contractToDate?: string | null;
  contractRelation: string;
  contractStatus: string;
  depositAmount?: string | null;
  dueBalance?: string | null;
  prepaidRentAmount?: string | null;
  ownedShare?: string | null;
  rentalContract: {
    id: number;
    externalId?: string;
    contractType?: string;
    debitPeriod?: string;
    status?: string;
    fromDate?: string;
    toDate?: string | null;
    rentalObject: Omit<RentalObjectSummary, "address1" | "zip" | "city"> & {
      address?: { address1?: string; zip?: string; city?: string };
      share?: string;
      rentalObjectRents?: RentComponent[];
    };
  };
}

export interface InvoiceItem {
  id: number;
  externalInvoiceNo: string;
  ocr?: string;
  total: string;
  balance?: string;
  vat?: string;
  invoiceDate?: string;
  dueDate?: string;
  periodFrom?: string;
  periodTo?: string;
  regulationStatus?: string;
  type?: string;
  paymentType?: string;
  rentalContractId?: number;
  contact?: { id: number; name: string };
  rentalContract?: { rentalObject?: RentalObjectSummary };
}

export interface InvoiceDetail extends InvoiceItem {
  rows?: { id: number; text: string; total: string; vat?: string; vatPercentage?: string }[];
  vats?: { amount: string; amountBasis: string; percentage: string }[];
}
