import { z } from "zod";

import type { CeHardshipKindCode } from "../../centra";
import { SeaTool } from "../../events";
import type { SmartRecordType } from "../../smart";
import { ItemResult as Changelog } from "../changelog";
import { AggQuery, Filterable as FIL, Hit, QueryState, Response as Res } from "./../_";
import {
  appK,
  capitatedAmendment,
  capitatedInitial,
  capitatedRenewal,
  ceRecordSubmitted,
  ceSubsequentDocuments,
  changedDate,
  contractingAmendment,
  contractingInitial,
  contractingRenewal,
  legacyPackageView,
  newChipDetailsSubmission,
  newChipSubmission,
  newMedicaidSubmission,
  respondToRai,
  seatool,
  temporaryExtension,
  toggleWithdrawRai,
  uploadSubsequentDocuments,
  withdrawPackage,
  withdrawRai,
} from "./transforms";
import {
  legacyAmendmentWaiver,
  legacyAppk,
  legacyChipSpa,
  legacyIniitalWaiver,
  legacyMedicaidSpa,
  legacyRenewalWaiver,
  legacyTemporaryExtension,
} from "./transforms/legacy-transforms";

export type AppkDocument = z.infer<appK.Schema>;
export type CapitatedAmendmentDocument = z.infer<capitatedAmendment.Schema>;
export type CapitatedInitialDocument = z.infer<capitatedInitial.Schema>;
export type CapitatedRenewalDocument = z.infer<capitatedRenewal.Schema>;
export type ChangedDateDocument = z.infer<changedDate.Schema>;
export type ContractingAmendmentDocument = z.infer<contractingAmendment.Schema>;
export type ContractingInitialDocument = z.infer<contractingInitial.Schema>;
export type ContractingRenewalDocument = z.infer<contractingAmendment.Schema>;
export type LegacyPackageViewDocument = z.infer<legacyPackageView.Schema>;
export type NewChipSubmissionDocument = z.infer<newChipSubmission.Schema>;
export type newChipDetailsSubmissionDocument = z.infer<newChipDetailsSubmission.Schema>;
export type NewMedicaidSubmissionDocument = z.infer<newMedicaidSubmission.Schema>;
export type RespondToRaiDocument = z.infer<respondToRai.Schema>;
export type SeatoolDocument = z.infer<seatool.Schema>;
export type TemporaryExtensionDocument = z.infer<temporaryExtension.Schema>;
export type ToggleWithdrawRaiDocument = z.infer<toggleWithdrawRai.Schema>;
export type UploadSubsequentDocuments = z.infer<uploadSubsequentDocuments.Schema>;
export type CeRecordSubmittedDocument = z.infer<ceRecordSubmitted.Schema>;
export type CeSubsequentDocumentsDocument = z.infer<ceSubsequentDocuments.Schema>;
export type WithdrawPackageDocument = z.infer<withdrawPackage.Schema>;
export type WithdrawRaiDocument = z.infer<withdrawRai.Schema>;

export type LegacyMedicaidSpaDocument = z.infer<legacyMedicaidSpa.Schema>;
export type LegacyChipSpaDocument = z.infer<legacyChipSpa.Schema>;
export type LegacyInitialWaiverDocument = z.infer<legacyIniitalWaiver.Schema>;
export type LegacyRenewalWaiverDocument = z.infer<legacyRenewalWaiver.Schema>;
export type LegacyAmendmentWaiverDocument = z.infer<legacyAmendmentWaiver.Schema>;
export type LegacyAppkDocument = z.infer<legacyAppk.Schema>;
export type LegacyTemporaryExtensionDocument = z.infer<legacyTemporaryExtension.Schema>;

export type Document = AppkDocument &
  CapitatedAmendmentDocument &
  CapitatedInitialDocument &
  CapitatedRenewalDocument &
  ChangedDateDocument &
  ContractingAmendmentDocument &
  ContractingInitialDocument &
  ContractingRenewalDocument &
  NewChipSubmissionDocument &
  newChipDetailsSubmissionDocument &
  NewMedicaidSubmissionDocument &
  RespondToRaiDocument &
  SeatoolDocument &
  SeaTool &
  TemporaryExtensionDocument &
  ToggleWithdrawRaiDocument &
  UploadSubsequentDocuments &
  WithdrawPackageDocument &
  WithdrawRaiDocument & {
    makoChangedDate: string;
    changelog?: Changelog[];
    appkChildren?: Omit<ItemResult, "found">[];
    deleted?: boolean;
    adminChangeType?: string;
    changeMade?: string;
    idToBeUpdated?: string;
    mockEvent?: string;
    withdrawEmailSent?: boolean;
    fullName?: string;
    event?: string;
    correlationId?: string;
    operationType?: string;
    /**
     * CEntra request type. Optional on every package so other authorities stay valid.
     * CEntra transform outputs are not intersected into Document: their literal
     * authority would narrow `authority` on every record.
     */
    hardshipKind?: CeHardshipKindCode;
    spaWaiverId?: string;
    smartRecordType?: SmartRecordType;
    smartStatus?: string;
    smartStatusChangedAt?: string | number;
    smartIssuedRai?: { id: string; requestedDay: string } | null;
    smartAdministrativeChangedAt?: string | number;
    smartAdministrativePreviousId?: string;
    smartPackageDetailsChangedAt?: string | number;
    smartPackageDetailFieldChangedAt?: {
      subject?: string | number;
      description?: string | number;
      typeSelections?: string | number;
    };
    smartPackageDetailsPreviousId?: string;
    smartAssignmentChangedAt?: string | number;
    smartCpocContactId?: string | null;
    smartSrtRoster?: {
      srtAssignmentId: string;
      contactId: string | null;
      fullName: string;
      email: string | null;
      division: string | null;
      group: string | null;
      isCpoc: boolean;
      isConsultantSme: boolean;
      isActive: boolean;
      assignmentNotes: string | null;
    }[];
    createdByUserId?: string;
    splitSpaId?: string;
    splitSpaWaiverId?: string;
    originalSpaId?: string;
    originalSpaWaiverId?: string;
    splitReason?: string;
    raiId?: string;
    raiName?: string;
    raiWithdrawnToggleDate?: string | number;
    smartRaiWithdrawalToggle?: { enabled: boolean; changed: boolean };
    draft?: {
      savedAt: string;
      createdAt?: string;
      createdByEmail?: string;
      createdByName?: string;
      updatedAt?: string;
      updatedByEmail?: string;
      updatedByName?: string;
      draftOwnerEmail?: string;
      draftOwnerName?: string;
      data: Record<string, unknown>;
    };
    attachments?: {
      [key: string]: {
        label: string;
        files: {
          filename: string;
          key: string;
          title?: string;
          uploadDate: number;
          bucket?: string;
        }[];
      };
    };
  };

export type Response = Res<Document>;
export type ItemResult = Hit<Document> & {
  found: boolean;
  _seq_no?: number;
  _primary_term?: number;
  _version?: number;
};

export type Field = keyof Document | `${keyof Document}.keyword`;
export type Filterable = FIL<Field>;
export type State = QueryState<Field>;
export type Aggs = AggQuery<Field>;

export * from "./transforms";

export const transforms = {
  "app-k": appK,
  "capitated-amendment": capitatedAmendment,
  "capitated-initial": capitatedInitial,
  "capitated-renewal": capitatedRenewal,
  "contracting-amendment": contractingAmendment,
  "contracting-initial": contractingInitial,
  "contracting-renewal": contractingRenewal,
  "new-chip-submission": newChipSubmission,
  "new-chip-details-submission": newChipDetailsSubmission,
  "new-medicaid-submission": newMedicaidSubmission,
  "respond-to-rai": respondToRai,
  "temporary-extension": temporaryExtension,
  "toggle-withdraw-rai": toggleWithdrawRai,
  "upload-subsequent-documents": uploadSubsequentDocuments,
  "ce-record-submitted": ceRecordSubmitted,
  "ce-subsequent-documents": ceSubsequentDocuments,
  "withdraw-package": withdrawPackage,
  "withdraw-rai": withdrawRai,
};

export const legacyTransforms = {
  medicaidspa: legacyMedicaidSpa,
  chipspa: legacyChipSpa,
  waivernew: legacyIniitalWaiver,
  waiverrenewal: legacyRenewalWaiver,
  waiveramendment: legacyAmendmentWaiver,
  waiverappk: legacyAppk,
  waiverextensionb: legacyTemporaryExtension,
  waiverextensionc: legacyTemporaryExtension,
  waiverextension: legacyTemporaryExtension,
};

export class SkippableValidationError<TMetadata = unknown> extends Error {
  constructor(
    message: string,
    public metadata?: TMetadata,
  ) {
    super(message);
    this.name = "SkippableValidationError";
  }
}

export const isSkippableError = (error: unknown): error is SkippableValidationError => {
  return error instanceof SkippableValidationError;
};
