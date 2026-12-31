import * as os from "libs/opensearch-lib";
import { getDomainAndNamespace } from "libs/utils";
import { finalDispositionStatuses, opensearch, SEATOOL_STATUS } from "shared-types";
import { formatDateToET, isHiddenSmartReservation } from "shared-utils";
import { z } from "zod";

import { SmartOnemacEventContext } from "./evaluateSmartPackageExistence";
import {
  getSearchHits,
  getTimestampInMilliseconds,
  isoDateTime,
  latestIsoDate,
  reportSmartValidationFailure as reportValidationFailure,
  requiredString,
} from "./smartEventHelpers";

const smartRaiWithdrawalToggledSchema = z
  .object({
    authority: z.enum(["Medicaid SPA", "CHIP SPA", "1915(b)"]),
    correlationId: z.string().trim(),
    createdAt: isoDateTime,
    createdByEmail: z.string().nullish(),
    createdByName: z.string().nullish(),
    createdByUserId: z.string().nullish(),
    id: requiredString,
    operationType: z.literal("MSP_RAI_WITHDRAWAL_TOGGLED"),
    origin: z.literal("SMART"),
    raiId: requiredString,
    raiName: requiredString,
    raiWithdrawnToggle: z.boolean(),
    // createdAt is the common-envelope fallback for early producers that omit
    // the event-specific timestamp.
    raiWithdrawnToggleDate: isoDateTime.nullish(),
    spaWaiverId: requiredString,
  })
  .passthrough();

type SmartRaiWithdrawalToggledEvent = z.infer<typeof smartRaiWithdrawalToggledSchema>;

interface PackageResolution {
  document: opensearch.main.Document;
  documentId: string;
  shouldBackfillSpaWaiverId: boolean;
}

interface ToggleState {
  enabled?: boolean;
  fromChangelog?: boolean;
  raiId?: string;
  timestamp: number;
}

const resolvePackage = (
  context: SmartOnemacEventContext,
  event: SmartRaiWithdrawalToggledEvent,
): PackageResolution | Error => {
  const expectedId = event.id.toUpperCase();
  const externalIdHits = getSearchHits<opensearch.main.Document>(
    context.existence.mainBySpaWaiverId,
  );

  if (externalIdHits.length > 0) {
    const matchingHits = externalIdHits.filter(
      ({ _id, _source }) => (_source.id ?? _id).toUpperCase() === expectedId,
    );
    if (externalIdHits.length !== 1 || matchingHits.length !== 1) {
      return new Error("spaWaiverId is associated with a different or ambiguous package ID");
    }

    const [match] = matchingHits;
    return {
      document: match._source,
      documentId: match._id,
      shouldBackfillSpaWaiverId: false,
    };
  }

  const packageById = context.existence.mainById;
  if (!packageById?._source) {
    return new Error("spaWaiverId/id did not resolve to an existing OneMAC package");
  }

  const storedId = (packageById._source.id ?? packageById._id).toUpperCase();
  const storedSpaWaiverId = packageById._source.spaWaiverId?.trim();
  if (storedId !== expectedId) {
    return new Error("id did not resolve to the requested OneMAC package");
  }
  if (storedSpaWaiverId && storedSpaWaiverId !== event.spaWaiverId) {
    return new Error("id is already associated with another external identifier");
  }

  return {
    document: packageById._source,
    documentId: packageById._id,
    shouldBackfillSpaWaiverId: !storedSpaWaiverId,
  };
};

const validateResolvedPackage = (
  resolution: PackageResolution,
  event: SmartRaiWithdrawalToggledEvent,
): Error | undefined => {
  if (resolution.document.deleted === true || isHiddenSmartReservation(resolution.document)) {
    return new Error("RAI withdrawal toggle requires an existing visible package");
  }

  if (resolution.document.authority !== event.authority) {
    return new Error("authority does not match the existing package");
  }

  return undefined;
};

const getLatestToggleState = (
  context: SmartOnemacEventContext,
  mainDocument: opensearch.main.Document,
): ToggleState | Error | undefined => {
  let mainState: ToggleState | undefined;
  const mainTimestamp = getTimestampInMilliseconds(mainDocument.raiWithdrawnToggleDate);
  if (mainTimestamp !== undefined) {
    mainState = {
      enabled: mainDocument.smartRaiWithdrawalToggle?.enabled ?? mainDocument.raiWithdrawEnabled,
      raiId: mainDocument.raiId,
      timestamp: mainTimestamp,
    };
  }

  const changelogStates: ToggleState[] = [];
  for (const { _source } of getSearchHits<opensearch.changelog.Document>(
    context.existence.changelogById,
  )) {
    if (_source.event !== "toggle-withdraw-rai") continue;
    const timestamp = getTimestampInMilliseconds(_source.timestamp);
    if (timestamp === undefined) continue;
    changelogStates.push({
      enabled: _source.raiWithdrawEnabled,
      raiId: _source.raiId,
      timestamp,
    });
  }

  if (changelogStates.length === 0) return mainState;

  const latestTimestamp = Math.max(...changelogStates.map(({ timestamp }) => timestamp));
  const latestCandidates = changelogStates.filter(({ timestamp }) => timestamp === latestTimestamp);
  const enabledValues = new Set(
    latestCandidates.flatMap(({ enabled }) => (enabled === undefined ? [] : [enabled])),
  );
  const raiIds = new Set(latestCandidates.flatMap(({ raiId }) => (raiId ? [raiId] : [])));

  if (enabledValues.size > 1 || raiIds.size > 1) {
    return new Error("existing RAI withdrawal toggle state is ambiguous at its latest timestamp");
  }

  const changelogState: ToggleState = {
    enabled: [...enabledValues][0],
    fromChangelog: true,
    raiId: [...raiIds][0],
    timestamp: latestTimestamp,
  };

  // A State withdraw/response action resets raiWithdrawEnabled on the main
  // document but intentionally retains the last SMART toggle timestamp for
  // audit purposes. When that happens, the toggle activity is the
  // authoritative state at the shared timestamp. A strictly newer main value
  // still wins so a retry cannot regress a main write whose changelog write
  // failed.
  if (!mainState || changelogState.timestamp >= mainState.timestamp) {
    return changelogState;
  }

  return mainState;
};

const getLatestRaiStateActionTimestamp = (
  context: SmartOnemacEventContext,
  document: opensearch.main.Document,
): number | undefined => {
  const timestamps: number[] = [];
  const mainActionDates: unknown[] = [document.raiReceivedDate, document.raiWithdrawnDate];
  // A withdrawal request clears the response date. Its OneMAC activity time
  // remains available on the GET even before that activity is search-visible.
  if (document.seatoolStatus === SEATOOL_STATUS.RAI_RESPONSE_WITHDRAW_REQUESTED) {
    mainActionDates.push(document.makoChangedDate);
  }
  for (const value of mainActionDates) {
    // A legacy calendar date cannot establish when a State action happened.
    if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) continue;
    const timestamp = getTimestampInMilliseconds(value);
    if (timestamp !== undefined) timestamps.push(timestamp);
  }
  for (const { _source } of getSearchHits<opensearch.changelog.Document>(
    context.existence.changelogById,
  )) {
    if (_source.event !== "respond-to-rai" && _source.event !== "withdraw-rai") continue;
    const timestamp = getTimestampInMilliseconds(_source.timestamp);
    if (timestamp !== undefined) timestamps.push(timestamp);
  }
  return timestamps.length > 0 ? Math.max(...timestamps) : undefined;
};

const persistToggleActivity = async (
  event: SmartRaiWithdrawalToggledEvent,
  packageId: string,
  timestamp: number,
  toggleDate: string,
): Promise<void> => {
  const action = event.raiWithdrawnToggle ? "Enabled" : "Disabled";
  const activity = {
    id: `${packageId}-smart-rai-toggle-${event.raiId}-${timestamp}-${event.raiWithdrawnToggle ? "enabled" : "disabled"}`,
    packageId,
    event: "toggle-withdraw-rai",
    timestamp,
    isAdminChange: true,
    raiWithdrawEnabled: event.raiWithdrawnToggle,
    raiId: event.raiId,
    raiName: event.raiName,
    raiWithdrawnToggleDate: toggleDate,
    operationType: event.operationType,
    spaWaiverId: event.spaWaiverId,
    correlationId: event.correlationId,
    createdByUserId: event.createdByUserId,
    submitterName: event.createdByName?.trim() || "SMART",
    submitterEmail: event.createdByEmail?.trim() || "",
    changeMade: `${action} State package action to withdraw formal RAI response`,
  };
  const { domain, index } = getDomainAndNamespace("changelog");

  await os.bulkUpdateData(domain, index, [activity], { throwOnBulkError: true });
};

export const handleMspRaiWithdrawalToggled = async (
  context: SmartOnemacEventContext,
): Promise<void> => {
  const parsedEvent = smartRaiWithdrawalToggledSchema.safeParse(context.event);
  if (!parsedEvent.success) {
    await reportValidationFailure(context, parsedEvent.error);
    return;
  }
  const event = parsedEvent.data;
  let resolvedPackage = resolvePackage(context, event);
  if (resolvedPackage instanceof Error) {
    await reportValidationFailure(context, resolvedPackage);
    return;
  }

  // Validate external-ID search results, then use the consistent GET snapshot
  // for the current toggle state and its optimistic concurrency version.
  const packageById = context.existence.mainById;
  if (packageById?._source && packageById._id === resolvedPackage.documentId) {
    resolvedPackage = resolvePackage(
      {
        ...context,
        existence: { ...context.existence, mainBySpaWaiverId: undefined },
      },
      event,
    );
    if (resolvedPackage instanceof Error) {
      await reportValidationFailure(context, resolvedPackage);
      return;
    }
  }

  const packageError = validateResolvedPackage(resolvedPackage, event);
  if (packageError) {
    await reportValidationFailure(context, packageError);
    return;
  }

  const toggleDate = new Date(event.raiWithdrawnToggleDate ?? event.createdAt).toISOString();
  const timestamp = Date.parse(toggleDate);
  const document = resolvedPackage.document;
  const isWaiver = event.authority === "1915(b)";
  const latestState = getLatestToggleState(context, document);
  if (latestState instanceof Error) {
    await reportValidationFailure(context, latestState);
    return;
  }

  const alreadyApplied =
    getTimestampInMilliseconds(document.raiWithdrawnToggleDate) === timestamp &&
    document.raiId === event.raiId;
  // A main write can succeed before its admin write fails. If a State action
  // then resets the flag, its activity proves why the main value differs from
  // this retry even while the original toggle activity is still missing.
  const resetAfterPartialWrite =
    alreadyApplied &&
    !latestState?.fromChangelog &&
    document.raiWithdrawEnabled === false &&
    getSearchHits<opensearch.changelog.Document>(context.existence.changelogById).some(
      ({ _source }) =>
        (_source.event === "respond-to-rai" || _source.event === "withdraw-rai") &&
        (getTimestampInMilliseconds(_source.timestamp) ?? -Infinity) > timestamp,
    );

  if (latestState?.timestamp === timestamp) {
    const conflictsWithState =
      latestState.enabled !== undefined &&
      latestState.enabled !== event.raiWithdrawnToggle &&
      !resetAfterPartialWrite;
    const conflictsWithRai = latestState.raiId && latestState.raiId !== event.raiId;
    if (conflictsWithState || conflictsWithRai) {
      await reportValidationFailure(
        context,
        new Error("RAI withdrawal toggle conflicts with an event at the same timestamp"),
      );
      return;
    }
  }

  const packageId = event.id.toUpperCase();
  const latestStateActionTimestamp = getLatestRaiStateActionTimestamp(context, document);
  // SMART commonly emits whole-second timestamps. Preserve same-second flows
  // when their order cannot be established; use milliseconds when supplied.
  const toggleTimestampUpperBound = timestamp % 1000 === 0 ? timestamp + 999 : timestamp;
  const supersededByStateAction =
    latestStateActionTimestamp !== undefined &&
    latestStateActionTimestamp > toggleTimestampUpperBound;
  const requestedAt = getTimestampInMilliseconds(document.raiRequestedDate);
  const issuedRai = document.smartIssuedRai;
  const supersededByWaiverRai =
    isWaiver &&
    requestedAt !== undefined &&
    (requestedAt > toggleTimestampUpperBound ||
      (issuedRai?.requestedDay === formatDateToET(requestedAt, "yyyy-MM-dd", false) &&
        issuedRai.id !== event.raiId));
  const waiverCannotToggle =
    isWaiver &&
    (document.actionType === "Extend" ||
      document.seatoolStatus === SEATOOL_STATUS.WITHDRAW_REQUESTED ||
      document.seatoolStatus === SEATOOL_STATUS.RAI_RESPONSE_WITHDRAW_REQUESTED ||
      finalDispositionStatuses.includes(document.seatoolStatus));
  const isStaleEvent =
    (latestState !== undefined && latestState.timestamp > timestamp) ||
    supersededByStateAction ||
    supersededByWaiverRai;
  const identityBackfill = {
    ...(resolvedPackage.shouldBackfillSpaWaiverId ? { spaWaiverId: event.spaWaiverId } : {}),
    ...(!document.correlationId && event.correlationId
      ? { correlationId: event.correlationId }
      : {}),
  };
  const { domain, index } = getDomainAndNamespace("main");
  const documentId = resolvedPackage.documentId;
  const updatePackage = (updates: Record<string, unknown>): Promise<void> => {
    if (
      packageById?._id === documentId &&
      typeof packageById._seq_no === "number" &&
      typeof packageById._primary_term === "number"
    ) {
      return os.updateItem(domain, index, documentId, updates, {
        ifSeqNo: packageById._seq_no,
        ifPrimaryTerm: packageById._primary_term,
      });
    }
    return os.updateItem(domain, index, documentId, updates);
  };
  // A later OneMAC response/withdrawal resets the flag but retains this marker.
  // Replaying the original toggle may repair its history, never undo that reset.
  let recordWaiverChange = alreadyApplied && document.smartRaiWithdrawalToggle?.changed === true;
  if (!isStaleEvent && !waiverCannotToggle && !alreadyApplied) {
    const changed = Boolean(document.raiWithdrawEnabled) !== event.raiWithdrawnToggle;
    recordWaiverChange = changed;
    const mainUpdates: Record<string, unknown> = {
      raiWithdrawEnabled: event.raiWithdrawnToggle,
      raiId: event.raiId,
      raiName: event.raiName,
      raiWithdrawnToggleDate: toggleDate,
      ...(!isWaiver || changed
        ? { makoChangedDate: latestIsoDate(document.makoChangedDate, toggleDate) }
        : {}),
      // Retain the request for ordering and retries, even if the switch did not change.
      ...(isWaiver
        ? { smartRaiWithdrawalToggle: { enabled: event.raiWithdrawnToggle, changed } }
        : {}),
      ...identityBackfill,
    };
    await updatePackage(mainUpdates);
  } else {
    if (isStaleEvent || waiverCannotToggle)
      console.info(
        JSON.stringify({
          message: waiverCannotToggle
            ? "Skipping SMART RAI withdrawal toggle for an ineligible waiver"
            : "Skipping stale SMART RAI withdrawal toggle state update",
          packageId,
          raiId: event.raiId,
          eventTimestamp: timestamp,
          latestTimestamp: Math.max(
            latestState?.timestamp ?? timestamp,
            latestStateActionTimestamp ?? timestamp,
          ),
          supersededByStateAction,
          supersededByWaiverRai,
        }),
      );

    if (Object.keys(identityBackfill).length > 0) {
      await updatePackage(identityBackfill);
    }
  }

  // Use a deterministic document ID so a Kafka retry repairs a partial write
  // without duplicating the administrative event.
  if (!isWaiver || recordWaiverChange) {
    await persistToggleActivity(event, packageId, timestamp, toggleDate);
  }
};
