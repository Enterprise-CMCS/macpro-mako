import { opensearch } from "shared-types";

import { getTimestampInMilliseconds } from "./smartEventHelpers";
import { getSmartTypeUpdates, SmartTypeSelection } from "./smartTypeSelections";

interface SmartPackageDetailSnapshot {
  operationType: string;
  statusChangedAt: string;
  subject?: string | null;
  description?: string | null;
  typeSelections?: SmartTypeSelection[] | null;
}

/** Fields shared by CHIP status and administrative snapshots have independent freshness. */
export const getSmartPackageDetailSnapshotUpdates = (
  event: SmartPackageDetailSnapshot,
  document: opensearch.main.Document,
): Record<string, unknown> => {
  const updates: Record<string, unknown> = {};
  const timestamps = { ...document.smartPackageDetailFieldChangedAt };
  const incomingTimestamp = Date.parse(event.statusChangedAt);
  const isAdministrative = event.operationType === "MSP_ADMINISTRATIVE_FIELD_UPDATED";
  const legacyTimestamp = getTimestampInMilliseconds(document.smartPackageDetailsChangedAt);

  const accepts = (field: keyof typeof timestamps): boolean => {
    const storedTimestamp = getTimestampInMilliseconds(timestamps[field]) ?? legacyTimestamp;
    // Prefer the administrative correction when the two event types share a timestamp.
    return (
      storedTimestamp === undefined ||
      incomingTimestamp > storedTimestamp ||
      (isAdministrative && incomingTimestamp === storedTimestamp)
    );
  };

  for (const field of ["subject", "description"] as const) {
    if (Object.prototype.hasOwnProperty.call(event, field) && accepts(field)) {
      updates[field] = event[field] ?? null;
      timestamps[field] = new Date(incomingTimestamp).toISOString();
    }
  }

  // Missing/null selections are a no-op; an explicit empty list clears both lists.
  const typeUpdates = getSmartTypeUpdates(event);
  if (typeUpdates && accepts("typeSelections")) {
    Object.assign(updates, typeUpdates);
    timestamps.typeSelections = new Date(incomingTimestamp).toISOString();
  }

  if (Object.keys(updates).length > 0) {
    updates.smartPackageDetailFieldChangedAt = timestamps;
  }
  return updates;
};
