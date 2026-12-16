# PHM Digital data model

How PHM Digital's board API models apartments, contracts, people, invoices and addresses, and how the records link. Recovered on 2026-12-11 from three sources:

- **UI recordings.** Two REA passive recordings of the board app (`https://phmdigital.se/board`) while a board member clicked through it. They captured 109 + 317 requests: URLs, query parameters and response *structure* (field names and types, no values). The first covered residents, objects, invoices and owner transfers. The second covered customer and supplier invoices, service orders, cases, tasks, inspections and the maintenance calendar.
- **Static code search.** A text search of the board app's JavaScript (179 files) for endpoint paths. REA's own parser couldn't read these files.
- **Cross-checks.** Read-only `phm-cli api` calls against one sample condominium, joining IDs across endpoints. The counts below come from these.

Confidence labels: **confirmed** means the IDs were joined in real data; **observed** means the UI makes the call or the field exists, but it wasn't joined; **unknown** means not established.

All endpoints are under `/api/condominium/{condominiumId}/`.

## Diagram

```mermaid
erDiagram
    CONDOMINIUM ||--o{ RENTAL_OBJECT : has
    CONDOMINIUM ||--o{ CONTACT : has
    CONDOMINIUM ||--o{ MEMBER : "member register"
    CONDOMINIUM ||--o{ SO_OBJECT : "property-maintenance objects"
    CONDOMINIUM ||--o{ MEETING : has
    MEETING ||--o{ MEETING_PARTICIPANT : participants
    MEETING |o--o| MEETING_AGENDA : agenda
    MEETING ||--o{ MEETING_ATTACHMENT : attachments
    RENTAL_BUILDING ||--o{ RENTAL_OBJECT : contains
    RENTAL_OBJECT ||--o{ RENT_COMPONENT : "monthly fee rows"
    RENTAL_OBJECT ||--o{ RENTAL_CONTRACT : "over time (one VALID)"
    RENTAL_CONTRACT ||--|{ CONTRACT_HOLDER : "1-3 holders"
    CONTACT ||--o{ CONTRACT_HOLDER : "holds 1-3 contracts"
    RENTAL_CONTRACT ||--o{ INVOICE : billed
    CONTACT ||--o{ INVOICE : "addressed to"
    INVOICE ||--o{ INVOICE_ROW : rows
    MEMBER |o--o| CONTACT : rentalContactId
    MEMBER ||--o{ MEMBER_OBJECT : rentalObjects
    MEMBER_OBJECT }o--|| RENTAL_OBJECT : rentalObjectId
    MEMBER_OBJECT }o--|| CONTRACT_HOLDER : rentalContractContactId
    RENTAL_OBJECT ||--o{ SHARE_TRANSACTION : "ownership register"
    SHARE_TRANSACTION ||--|{ SHARE_PARTY : "buyers and sellers"
    SHARE_PARTY }o--|| CONTACT : contact
    SHARE_TRANSACTION }o--o| RENTAL_CONTRACT : "buyer/seller contract"
    RENTAL_OBJECT ||--o{ OWNER_TRANSFER : "portal sales (2025-)"
    OWNER_TRANSFER ||--o{ BUYER : buyers
    RENTAL_OBJECT ||--o{ MORTGAGE : pledged
    SO_ADDRESS ||--|{ SO_OBJECT : groups
    SO_OBJECT ||--o{ SERVICE_ORDER : objectId
    RENTAL_CONTRACT |o--o{ SERVICE_ORDER : "contractExternalId (rare)"
    SERVICE_ORDER ||--o{ WORK_ORDER : "work-orders"
```

`RENTAL_BUILDING`, `RENTAL_CONTRACT`, `RENT_COMPONENT`, `INVOICE_ROW` and `MEMBER_OBJECT` have no endpoint of their own. They only appear embedded in other responses.

## Entities

### Rental object (`v2/objects`, `v2/objects/{id}`)
An apartment, parking space or other space, i.e. the thing a contract is for. The sample condominium has 200: 96 Bostadsrätt, 36 Hyresrätter, 68 Parkering.

- **Fields:** `id`, `externalId`, `erpId`, `objectTypeName`/`Code`, `apartmentTypeName`/`Code` (e.g. "3 RoK brf"), `apartmentNo`, `governmentApartmentNo`, `apartmentIdentityNumber`, `address{address1,zip,city}`, `size` (0 for parking), `share`, `shareCostCapital`, `shareCostExCapital`, `rentYear` (the **yearly** rent, i.e. 12 × the monthly total, not a year), `transferFee`, `balanceFund`, `extraFee`, `distrained`, `availableFrom`.
- **Detail only:** `rentalBuilding` (building: `id`, `erpId`, `address`, block/estate/area codes) and `rentalObjectRents[]` (rent components).
- **Sub-resources the UI uses:**
  - `v2/share-transactions?filter=rentalObject.id eq {id}` (ownership history)
  - `comments?filter=objectId eq {externalId}`. This takes the object's **external** number, not its `id`.
  - `v2/objects/{id}/invoices`
  - `v2/objects/{id}/mortgages` (ordered by `mortgageNo`)
  - `v2/contract-holders?filter=rentalObject.id eq {id}`
- **Lookup lists:** `v2/object-types`, `v2/apartment-types`.

### Rent component (embedded `rentalObjectRents[]`)
One line of the monthly fee, e.g. "Årsavgift bostad" (`BASE`) or "Bredband" (`ADDON`). Fields: `type`, `text`, `amount`, `fromDate`, `toDate`. It belongs to the **object**, not the contract.

### Rental contract (embedded `rentalContract`)
The agreement for one object. Fields: `id`, `externalId`, `contractType` (e.g. `TRANSFER_AGREEMENT`), `debitPeriod` (e.g. Månad), `status`, `fromDate`/`toDate`, `noticeDate`, `noticeBy`, `lastDebitDate`. Contracts have no endpoint of their own.

- **Confirmed:** every VALID contract belongs to exactly one object, and no object has more than one VALID contract (261 VALID holders, 0 contracts spanning two objects).
- **Observed:** ended contracts are kept. Counting all statuses gives 328 holders, against 261 VALID; `TERMINATED` is one of the statuses.

### Contract holder (`v2/contract-holders`, `v2/contract-holders/{id}`)
**The join between a contract and a contact**, with the holder's role. This is what the UI and `phm-cli residents` list.

- **Fields:** `id`, `contractRelation` (`Kontraktsinnehavare` = holder, `Andrahandshyresgäst` = subtenant), `contractStatus` (`VALID`, `TERMINATED`, …), `contractFromDate`/`contractToDate`, `ownedShare`, `customerNumber`, `erpId`.
- **Detail only:** `depositAmount`, `dueBalance`, `prepaidRentAmount`.
- **Field names differ:** the list embeds `rentalContact`, `rentalContract` and `rentalObject`. The detail embeds `contact` and `rentalContract.rentalObject` instead.
- **Confirmed:**
  - Holders per VALID contract: 1 holder for 127 contracts, 2 for 64, 3 for 2. Co-ownership is two or three holders on one contract, each with an `ownedShare`.
  - Contracts per contact: 1 for 126 contacts, 2 for 54, 3 for 9. That's typically an apartment plus parking spaces.
- **Observed:** comments are attached by `comments?filter=contractHolderId eq {id}`.

### Contact (`v2/contacts/{id}`)
A person or company in the ledger, i.e. the holder's identity. The sample condominium has 218: 215 `PRIVATE`, 3 `COMPANY` (`v2/contact-types` lists those two).

- **Confirmed:** `externalId` is the contact's own number (unique, 218 of 218). `customerNumber` and `erpId` are the same for every contact, so they identify the association's account, not the person.
- **List:** `v2/contacts` accepts `ilike` filters on `name`, `email`, `phone`, `mobilePhone`, `externalId` and `ssn`, and `eq` on `type` and `isActive`.

Fields: `id`, `externalId`, `erpId`, `customerNumber`, `name`, `email`, `phone`, `mobilePhone`, `ssn`, `type`, `isProtected`, `isActive`, `address1`, `zip`, `city`.

- **Sub-resources:** `v2/contacts/{id}/invoices` and `v2/contract-holders?filter=rentalContact.id eq {id}`.
- **Observed:** comments are attached by `comments?filter=contactId eq {id}`.
- `ssn` is a personal identity number. Human output must never show it.

### Invoice (`v2/invoices`, `v2/invoices/{id}`)
A rent or fee invoice for one contract.

- **Fields:** `id`, `externalId`, `externalInvoiceNo`, `ocr`, `type` (`INVOICE`, …), `paymentType` (e.g. HYRA), `total`, `balance`, `vat`, `handlingFee`, `reduction`, `roundoff`, `invoiceDate`, `dueDate`, `periodFrom`, `periodTo`, `noticeDate`, `regulationStatus` (`PAID`, …), `rentalContractId`, `rentalContractExternalId`, `contact{id,name,…}`, `rentalContract.rentalObject{…}`.
- **Detail only:** `rows[]` (`text`, `total`, `vat`, `vatPercentage`), `vats[]` and `files[]`.
- **Observed:** results from `v2/contacts/{id}/invoices` also carry `contractHolderId`.
- **Confirmed:** `contact` is the person the invoice was **addressed to**. For a co-owned contract that can be the other holder. In one case, the 24 invoices for a contract had a different `contact.id` from the holder being looked up. Filtering by `rentalContractId` alone finds all of them.
- **Observed:** the customer-invoices page searches with one `ilike` filter across `contact.name`, `contact.ssn`, `contact.externalId`, `externalInvoiceNo`, `ocr` and `rentalContractExternalId`, ordered by `dueDate desc`.
- **Observed:** the board UI filters a holder's invoices with `rentalContractId` *and* `contact.id`. So it shows no invoices for co-owners who aren't the addressee. That's why `phm-cli invoices --resident` filters on the contract only.

### Member (`residents`; portal account at `members/{orgUserId}`)
The association's **member register**. It's separate from the contract ledger; "residents" in the URL means members here, not contract holders. The sample condominium has 191 members.

- **Fields:** `id`, `name`, `email`, `phone`, `organizationNo`, `apartmentsInfo` (the list is sorted by this), `orgUserId` and `orgUser` (portal login), `rentalContactId`, `rentalContactExternalId`.
- **Confirmed:** for private members, `organizationNo` holds the **personal identity number** (all 100 set values checked). It's a plain field, not flagged like `ssn`, so it must never be printed.
- **Confirmed:** `members/{id}` takes the **portal-user ID** (`orgUserId`). A register `id` returns 404. There's no `residents/{id}`; use `residents?filter=id eq {id}`. `v2/members` answers GET with 405.
- **Confirmed filters:** `ilike` on `name`, `email`, `phone`, `apartmentsInfo` and `organizationNo`; `eq` on `id` and `orgUserId`. The UI searches only `name` and `email`.
- **Portal account fields (`members/{orgUserId}`):** `userId`, `name`, `email`, `phone`, `organizationNo`, `organizationType` (e.g. `PRIVATE`), `lastLoginAt`, `expireAt`, `rentalContactId`, `visitingAddress`.
- **Confirmed:**
  - 54 members have a `rentalContactId`, and all 54 match a contact.
  - 46 members have a portal user (`orgUserId`).
- **Unknown:** what links members without a `rentalContactId` to the ledger, apart from their `rentalObjects`.

### Member object (embedded `residents[].rentalObjects[]`)
Links a member to the objects they own.

- **Fields:** `rentalObjectId`, `rentalContractId`, `rentalContractContactId`, `rentalContractRelationType` (`MAIN_HOLDER`, `Kontraktsinnehavare`), `propertyId`, plus copies of the object's fields (`rentalObjectAddress1`, `rentalObjectApartmentNo`, `rentalObjectSize`, `rentalObjectTypeName`, …).
- **Confirmed** (across 135 rows):
  - `rentalObjectId` → a rental object: all 135 match.
  - `rentalContractContactId` → a **contract holder** `id`: all 135 match. Despite the name, it isn't a contact ID.
  - `rentalContractId` is null for 67 rows. The other 68 match VALID holders' contracts.
- **Unknown:** `propertyId` (15 distinct values). It matches neither rental objects, buildings (`rentalBuilding.id`) nor service objects.

### Service object and address (`so/objects`, `so/object-addresses`)
Property-maintenance objects (project type "Fastighetsskötsel"), grouped by street address. These are **not rental objects**.

- `so/object-addresses` returns 32 addresses with 33 `objects[].objectId`. All 33 are `so/objects` IDs, and none is a `v2/objects` ID.
- **Confirmed:** the only link to rental objects is the address text. 29 of the 32 addresses match some rental object's `address.address1`.
- That makes `phm-cli addresses` a list of buildings and entrances for service orders. The object IDs it shows are service-object IDs, not apartment IDs.
- **Observed:** related endpoints include `so/projects`, `so/condominium-projects`, `so/objects-group` and `so/reports/*`. Reports are made with a POST taking `type`, `format`, `fromDate`, `toDate` and optionally `mode` and `isCompareToLastYear`. The result is fetched later from `me/async-tasks/{id}`.

### Service order (`so/service-orders`, `so/service-orders/{id}`)
A maintenance or repair request on a service object. The sample condominium has 366, all of type `SERVICE_ORDER`: 361 `COMPLETED` and 5 `ONGOING`.

- **Values:**
  - Statuses: `NEW`, `ONGOING`, `PAUSED`, `COMPLETED`, `CANCELED`. These are the keys of `so/service-orders/status-summary`.
  - Types: `SERVICE_ORDER`, `ADD_ON_ORDER`, `RECURING_ORDER` (PHM's spelling). The board UI lists the first two together and recurring orders separately.
- **Confirmed filters:**
  - `ilike` on `title`, `description`, `registrationNumber`, `externalId`, `reporterName`, `residentName`, `appartmentNumber`, `object.address` and `contractExternalId`.
  - `eq` on `status`, `type` and `objectId`.
  - `externalCreatedAt ge` needs a full timestamp such as `2026-11-01T00:00:00Z`; a bare date returns HTTP 400.
- **Sensitive:** the detail includes `appartmentDoorCode`, `appartmentMasterKey`, `appartmentMasterKeyAllowEntry` and `reporterSsn`. These must never be printed.

- **Fields:** `id`, `externalId`, `type`, `objectId` (plus embedded `object`), `projectId`, `afaCodeId` (fault code, list at `so/afa-codes`), `orgUserId`, `contractExternalId`, `apartmentExternalId`, `comments[]`, `attachments[]`, and `externalCreatedAt` (the list is ordered by it).
- **Sub-resources:** `so/service-orders/{id}/work-orders` (each with `serviceOrderId` and `salesExternalId`) and `so/service-orders/{id}/files/{id}`. A summary is at `so/service-orders/status-summary`.
- **Confirmed:**
  - `objectId` → a service object (`so/objects`) for 321 of 366 orders.
  - `contractExternalId` → a rental contract's `externalId` for all 7 orders that have one. This is the only link found from the maintenance side to the rental ledger. It uses the external ID, not the numeric one.
- **Observed:** `apartmentExternalId` was empty on every order.

### Share transaction (`v2/share-transactions`, `v2/share-transactions/{id}`)
**The association's ownership register.** It records every change of ownership of a bostadsrätt, including those made before PHM. The sample condominium has 121 back to at least 2021, of which 4 are inheritances. It's the source of truth for who owns what. Owner transfers below only cover sales handled in the portal.

- **Fields:** `id`, `externalId` (transaction number), `contractDate`, `accessionDate`, `purchasePrice`, `isHeritage` (inheritance or division of property rather than a sale), `rentalObject{id, apartmentNo, …}`, `buyerRentalContract`, `sellerRentalContract` (null for the first registered owner), and `contacts[]`.
- **Parties:** each entry in `contacts[]` is `{type: BUYER|SELLER, share, contact{id, name, ssn, zip, city}}`.
- **Confirmed:**
  - Buyers carry the share they get.
  - A seller who gives up their share carries a negative share.
  - When a co-owner takes over the other half (an inheritance in the observed case), the remaining owner appears as `SELLER` with their old share (positive) **and** as `BUYER` with the new total.
- **Confirmed:** this register can disagree with the contract holder's `ownedShare`. In one case the holder still showed 50 % after an inheritance had moved the full 100 % to them.
- **Confirmed filters:**
  - `eq` on `id`, `rentalObject.id`, `contacts.contact.id` and `isHeritage`.
  - `ge` on `contractDate` and `purchasePrice`.
  - `ilike` on `rentalObject.apartmentNo`, `contacts.contact.name` and `externalId`.
  - With a filter on parties, `total` counts matching *party rows*, so it can exceed the transactions returned. In one case it reported 3 for 2 transactions.
- **Observed:** the object page in the UI loads this as `v2/share-transactions?filter=rentalObject.id eq {id}`, ordered by `contractDate desc`. The UI also has a `/report-share-transactions` report.

### Owner transfer (`owner-transfers`, `owner-transfers/{id}`)
A sale of a Bostadsrätt **handled in the PHM portal**: broker, debt check, signing and approval. PHM holds no older or initial transfers (confirmed by a board member), so most owners have no owner transfer. Use share transactions for the history. The sample condominium has 22: 15 `REGISTERED` and 7 `CANCELLED`, from 2025-01 to 2026-10.

- **Confirmed:**
  - 21 of the 22 have a `rentalObjectId`, and 15 have a `caseId`.
  - `price` is `0.00` on every registered transfer, so it isn't filled in.
  - The list accepts `ilike` filters on `brokerName`, `brokerCompanyName`, `rentalObjectApartmentNo` and `rentalObjectApartmentIdentityNumber`, and `eq` on `status` and `rentalObjectId`.
  - Filters on the embedded object (`rentalObject.address1`, `rentalObject.apartmentNo`) are rejected with HTTP 400.
- **Observed:** buyers have `type` (e.g. `PERSON`) and `ownerShare`. Signers have `role` (`SIGNER`, `VIEWER`).
- **Observed in the app code:** `owner-transfers/{id}/signers` (with `/signers-ordering`), `owner-transfers/{id}/approvers`, `owner-transfers/{id}/buyers/{id}`, buyer `/credit-check` (POST), and `owner-transfers/me/approvals`.

- **Fields:** `rentalObjectId` (also embedded `rentalObject`), `caseId`, `brokerCompany`, `status` (seen: `CANCELLED`, `REGISTERED`, `WAITING_APPROVAL`, `WAITING_SI…`), `attachments[]`, `signers[]` (`orgUserId`).
- **Observed:**
  - sub-resource `owner-transfers/{id}/buyers`
  - comments by `ownerTransferId`
  - `event-logs?filter=ownerTransferId eq {id}`
  - the transfer links to `cases/{caseId}`

### Mortgage (`v2/objects/{id}/mortgages`)
Pledges registered on an object, ordered by `mortgageNo`. Only the structure was recorded; no data was checked.

### Meeting (`meetings`, `meetings/{id}`)
Board meetings, general meetings (stämmor) and statutory meetings.

- **Types seen:** `BOARD`, `GENERAL`, `STATUTORY`.
- **Fields:** `id`, `name`, `type`, `number` (running meeting number), `startTime`, `endTime` (ISO UTC), `location`, `isVideoMeeting`, `url`, `description`, `sendInvitations`, `agendaId`, `createdBy`, `updatedBy`, `createdAt`, `updatedAt`.
- **Field names differ:** the list embeds `boardYear{id, year}`; the detail has `boardYearId` instead.
- **Detail only:**
  - `agenda`: `{id, status, rows[]}` (or `null` when `agendaId` is `null`). Each row has `id`, `agendaId`, `paragraphNumber`, `title`, `type`, `draftText`, `description`.
  - `participants[]`: `id`, `meetingId`, `orgUserId` (observed link to portal user / `members/{orgUserId}`), `name`, `email`, `meetingRole`, `isSecretary`, `isAdjuster`.
  - `attachments[]` (also at `meetings/{id}/files`): `id`, `name`, `description`, `size` (bytes), `isSystem`, `folderId`, `type` (e.g. `MEETING_MINUTES`), `hasComments`. Files download via `GET files/{id}` (or `GET meetings/{id}/files/{id}`).
- **Confirmed filters:** `ilike` on `name` and `location`; `eq` on `type` (including `or` combinations) and `boardYear.year`; `startTime ge` needs a full ISO timestamp (a bare date returns HTTP 400). Ordering by `startTime desc` and `id asc`, plus `limit=-1` and `offset`, all work.
- **Related links:** cases (`cases/{id}`) and tasks (`tasks/{id}`) carry `meetingId`.

## Other areas of the board app

The second recording reached these areas. Their structures were captured but they're outside this model, so their links are only the ID fields seen, not joined in data:

- **Payables (supplier invoices):**
  - `suppliers`, `suppliers/{id}`
  - `supplier-invoices`, filtered by `supplierId` or `status`. Each has `supplierId`, `approvalId`, `incomingSupplierInvoiceId`, `profitCenterExternalId`.
  - `supplier-invoices/{id}/rows`, with `accountExternalId` and `profitCenterExternalId`.
  - `supplier-invoices/{id}/vouchers`, with `voucher.financialYear.id` and `voucher.voucherSeries`.
  - `approvals/{id}`: approval levels with users (`orgUserId`).
  - `outbound-payments`, `me/expenses`, `financial-years`.
- **Cases** (`cases`, `cases/{id}`): signing cases with `signers[]` (`orgUserId`), `events[]`, `meetingId` (with `meeting.boardYear`), `signedFileId`, `contractId`, `serviceProviderId`. Owner transfers point here through `caseId`.
- **Tasks** (`tasks`, `tasks/{id}`): `assignedUsers[]`, `meetingId`, `planId`, `inspectionId`, `contractId`, `loanLedgerId`. Plans are at `plans`.
- **Inspections** (`inspections`, `inspections/{id}`): `inspectionCategoryId` (category list at `inspection-categories`, each with a `serviceProviderId`) and `responsibleServiceProviderId`.
- **Maintenance calendar:** a POST to `maintenance/calendar` with `projectId`, `periodStart` and `periodEnd`. It returns categories, then sub-categories, then tasks, then occurrences. Files are at `maintenance-task-occurrence/{id}/files/{id}`.
- **Service providers:** `service-providers`, `service-provider-condominiums`, `integration-projects`.
- **Other:** `warnings`.

## Other endpoints

**Seen in the UI recording, not mapped:**
- `settings`
- `organization-users/all`
- `comments`
- `event-logs`
- `cases/{id}`
- `cases/{id}/files/{id}`

**Found only in the app code (not called during the recording):**
- `v2/contacts` (list)
- `v2/contact-types`
- `v2/members`
- `v2/share-transactions`
- `so/afa-codes`
- `objects-group`/`objects-groups`

## Limits

- **Recording:** it started when REA attached, so earlier activity is missing. Response bodies were recorded as structure only.
- **Static analysis:** REA parsed the app code without running it. It failed on most files (176 of 179 didn't parse, and the main file ran out of memory), so the endpoint list above comes from a text search of the JavaScript and may be incomplete.
- **Scope:** the counts cover the sample condominium on 2026-12-11. The relationships should hold elsewhere, but the counts won't.
