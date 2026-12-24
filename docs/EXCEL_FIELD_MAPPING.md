# Ivy Capital IBOS — 33-Column Excel Field Mapping

All 33 original Excel headings from `New Microsoft Excel Worksheet.xlsx` are preserved in `@ivy/contracts` (`EXCEL_33_FIELD_MAPPINGS`) and supported by the `/imports` Excel Migration Wizard.

| # | Original Excel Field | Target Entity | Target Field | Notes / Ambiguity Handling |
|---|---|---|---|---|
| 1 | `No` | `ImportRow` | `legacyRefNo` | Legacy source reference preserved on import row |
| 2 | `REF BY` | `ReferralAgent` | `fullName` | Referral agent or source |
| 3 | `Invoice no` | `Invoice` | `invoiceNumber` | Company invoice reference |
| 4 | `Invoice Date` | `Invoice` | `invoiceDate` | Invoice issue date |
| 5 | `Customer PAN` | `Customer` | `panEncrypted` | Validated, encrypted with AES-256-GCM, masked (`AB******4F`) |
| 6 | `Insured name` | `Customer` | `fullName` | Primary insured person or organization |
| 7 | `Address` | `CustomerAddress` | `line1` | Primary customer address |
| 8 | `Contact Details` | `CustomerContact` | `phone` | Normalized to `+91...` for duplicate detection |
| 9 | `Email Address` | `CustomerContact` | `email` | Customer email |
| 10 | `Policy` | `InsuranceProduct` | `name` | Insurance product / legacy classification |
| 11 | `Vehicle Number` | `InsuredAsset` | `registrationNumber` | Normalized uppercase alphanumeric |
| 12 | `Current Status` | `Lead` | `legacyStatus` | Preserved raw and mapped via configurable rules |
| 13 | `Insurance Company Name` | `InsuranceProvider` | `name` | Insurer provider company |
| 14 | `Policy No.` | `Policy` | `policyNumber` | Insurer-issued policy number (duplicate checked) |
| 15 | `Insurance Premium` | `Policy` | `netPremium` | Insurer net base premium |
| 16 | `GST` | `Policy` | `insurerTaxAmount` | Insurer tax (GST) |
| 17 | `Total Policy Amount` | `Policy` | `totalPolicyAmount` | Total insurer policy amount |
| 18 | `Praposal & Documentation Charges` | `InvoiceLineItem` | `proposalDocCharges` | Company proposal & documentation fee |
| 19 | `Risk Assesment Charges` | `InvoiceLineItem` | `riskAssessmentCharges` | Company risk assessment fee |
| 20 | `Total Invoice Amount` | `Invoice` | `totalAmount` | Total company invoice amount |
| 21 | `Payment Mode` | `Payment` | `paymentMode` | Payment mode |
| 22 | `Payment Received Date` | `Payment` | `receivedDate` | Payment receipt date |
| 23 | `Payment Input Source` | `Payment` | `paymentInputSource` | **Ambiguous legacy field:** preserved raw & configurable |
| 24 | `Policy Date` | `Policy` | `legacyPolicyDate` | **Ambiguous legacy field:** preserved raw pending validation |
| 25 | `Policy End Date` | `Policy` | `expiryDate` | Policy expiry date (triggers 45-day renewal schedule) |
| 26 | `Next Followup date` | `FollowUp` | `scheduledAt` | Next follow-up task |
| 27 | `Policy Conformation` | `Policy` | `confirmationStatus` | **Ambiguous legacy field:** preserved raw |
| 28 | `Customer Remark` | `Customer` | `remarks` | Customer remarks |
| 29 | `DOB Self` | `Customer` | `dobSelfEncrypted` | Protected DOB (encrypted + masked) |
| 30 | `DOB Spouce` | `CustomerRelatedPerson` | `dobEncrypted` | Spouse DOB (encrypted + masked) |
| 31 | `Courier number` | `PolicyDispatch` | `trackingNumber` | Physical courier tracking reference |
| 32 | `Date` | `PolicyDispatch` | `legacyDispatchDate` | **Ambiguous legacy field:** preserved raw |
| 33 | `Policy Issue Date` | `Policy` | `issueDate` | Actual insurer issue date |
