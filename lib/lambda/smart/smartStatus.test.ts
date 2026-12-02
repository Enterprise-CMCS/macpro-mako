import { getStatus, SEATOOL_STATUS } from "shared-types";
import { describe, expect, it } from "vitest";

import { mapSmartStatus, mapSmartStatusToSeatoolStatus } from "./smartStatus";

describe("mapSmartStatusToSeatoolStatus", () => {
  it.each([
    ["Intake Needed", SEATOOL_STATUS.SUBMITTED],
    ["Pending - First Clock", SEATOOL_STATUS.PENDING],
    ["Pending RAI", SEATOOL_STATUS.PENDING_RAI],
    ["Pending - Second Clock", SEATOOL_STATUS.PENDING],
    ["Pending Concurrence", SEATOOL_STATUS.PENDING_CONCURRENCE],
    ["Pending Approval", SEATOOL_STATUS.PENDING_APPROVAL],
    ["Pending Disapproval", SEATOOL_STATUS.PENDING_DISAPPROVAL],
    ["Approved", SEATOOL_STATUS.APPROVED],
    ["Disapproved", SEATOOL_STATUS.DISAPPROVED],
    ["Withdrawn", SEATOOL_STATUS.WITHDRAWN],
  ])("maps %s to %s", (smartStatus, seatoolStatus) => {
    expect(mapSmartStatusToSeatoolStatus(smartStatus)).toBe(seatoolStatus);
  });

  it.each(["Unknown status", "Pkg Received", "Package Received", "Pending"])(
    "returns undefined for unsupported SMART status %s",
    (smartStatus) => {
      expect(mapSmartStatusToSeatoolStatus(smartStatus)).toBeUndefined();
    },
  );
});

describe("CHIP SMART status crosswalk", () => {
  it.each([
    ["Intake Needed", "Submitted", "Submitted - Intake Needed", false],
    ["Pending", "Under Review", "Pending", false],
    ["Pending RAI", "RAI Issued", "Pending - RAI", false],
    ["Pending Concurrence", "Under Review", "Pending - Concurrence", false],
    ["Pending Approval", "Under Review", "Pending - Approval", false],
    ["Pending Disapproval", "Under Review", "Pending - Disapproval", false],
    ["Approved", "Approved", "Approved", false],
    ["Disapproved", "Disapproved", "Disapproved", false],
    ["Withdrawn", "Package Withdrawn", "Package Withdrawn", false],
  ])("maps %s for State and CMS users", (status, stateStatus, cmsStatus, secondClock) => {
    const mapping = mapSmartStatus(String(status), "CHIP SPA");
    expect(getStatus(mapping?.seatoolStatus)).toEqual({ stateStatus, cmsStatus });
    expect(mapping?.secondClock).toBe(secondClock);
  });

  it.each([
    "--None--",
    "Unknown",
    "Pending - First Clock",
    "Pending - Second Clock",
    "Pending - Concurrence",
    "Pending - Approval",
    "Pending - Disapproval",
    "__proto__",
    "toString",
  ])("does not infer a CHIP status for %s", (status) => {
    expect(mapSmartStatus(status, "CHIP SPA")).toBeUndefined();
  });
});
