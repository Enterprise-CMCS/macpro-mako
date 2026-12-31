import { type AuthorityUnion, SEATOOL_STATUS } from "shared-types";

export const SMART_STATUS_VALUES = [
  "Intake Needed",
  "Pending - First Clock",
  "Pending RAI",
  "Pending - Second Clock",
  "Pending Concurrence",
  "Pending Approval",
  "Pending Disapproval",
  "Approved",
  "Disapproved",
  "Withdrawn",
] as const;

export type SmartStatus = (typeof SMART_STATUS_VALUES)[number];

export const CHIP_SMART_STATUS_VALUES = [
  "Intake Needed",
  "Pending",
  "Pending RAI",
  "Pending Concurrence",
  "Pending Approval",
  "Pending Disapproval",
  "Approved",
  "Disapproved",
  "Withdrawn",
] as const;

export type ChipSmartStatus = (typeof CHIP_SMART_STATUS_VALUES)[number];

export interface SmartStatusMapping {
  seatoolStatus: string;
  /** Explicit clock state. Undefined preserves the legacy date-derived behavior. */
  secondClock?: boolean;
}

// CHIP has one review clock, so RAI response dates must never imply a second clock.
const CHIP_STATUS_CROSSWALK: Record<ChipSmartStatus, SmartStatusMapping> = {
  "Intake Needed": { seatoolStatus: SEATOOL_STATUS.SUBMITTED, secondClock: false },
  Pending: { seatoolStatus: SEATOOL_STATUS.PENDING, secondClock: false },
  "Pending RAI": { seatoolStatus: SEATOOL_STATUS.PENDING_RAI, secondClock: false },
  "Pending Concurrence": { seatoolStatus: SEATOOL_STATUS.PENDING_CONCURRENCE, secondClock: false },
  "Pending Approval": { seatoolStatus: SEATOOL_STATUS.PENDING_APPROVAL, secondClock: false },
  "Pending Disapproval": { seatoolStatus: SEATOOL_STATUS.PENDING_DISAPPROVAL, secondClock: false },
  Approved: { seatoolStatus: SEATOOL_STATUS.APPROVED, secondClock: false },
  Disapproved: { seatoolStatus: SEATOOL_STATUS.DISAPPROVED, secondClock: false },
  Withdrawn: { seatoolStatus: SEATOOL_STATUS.WITHDRAWN, secondClock: false },
};

/**
 * Maps the confirmed SMART status contract to OneMAC's established internal statuses.
 * MSP_MANUAL_RECORD_CREATED does not use Kafka `status` for seatool mapping.
 */
export const mapSmartStatus = (
  smartStatus: string,
  authority: AuthorityUnion = "Medicaid SPA",
): SmartStatusMapping | undefined => {
  if (authority === "CHIP SPA") {
    return Object.hasOwn(CHIP_STATUS_CROSSWALK, smartStatus)
      ? CHIP_STATUS_CROSSWALK[smartStatus as ChipSmartStatus]
      : undefined;
  }

  switch (smartStatus) {
    case "Intake Needed":
      return { seatoolStatus: SEATOOL_STATUS.SUBMITTED, secondClock: false };
    case "Pending - First Clock":
      return { seatoolStatus: SEATOOL_STATUS.PENDING, secondClock: false };
    case "Pending RAI":
      return { seatoolStatus: SEATOOL_STATUS.PENDING_RAI, secondClock: false };
    case "Pending - Second Clock":
      return { seatoolStatus: SEATOOL_STATUS.PENDING, secondClock: true };
    case "Pending Concurrence":
      if (authority === "1915(b)") return undefined;
      return { seatoolStatus: SEATOOL_STATUS.PENDING_CONCURRENCE };
    case "Pending Approval":
      return { seatoolStatus: SEATOOL_STATUS.PENDING_APPROVAL };
    case "Pending Disapproval":
      return { seatoolStatus: SEATOOL_STATUS.PENDING_DISAPPROVAL };
    case "Approved":
      return { seatoolStatus: SEATOOL_STATUS.APPROVED, secondClock: false };
    case "Disapproved":
      return { seatoolStatus: SEATOOL_STATUS.DISAPPROVED, secondClock: false };
    case "Withdrawn":
      return { seatoolStatus: SEATOOL_STATUS.WITHDRAWN, secondClock: false };
    default:
      return undefined;
  }
};

export const mapSmartStatusToSeatoolStatus = (smartStatus: string): string | undefined =>
  mapSmartStatus(smartStatus)?.seatoolStatus;
