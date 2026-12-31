import * as os from "libs/opensearch-lib";
import { getDomainAndNamespace } from "libs/utils";
import { finalDispositionStatuses, getStatus, opensearch, SEATOOL_STATUS } from "shared-types";
import { formatDateToET } from "shared-utils";
import { z } from "zod";

import { SmartOnemacEventContext } from "./evaluateSmartPackageExistence";
import { transformMspManualRecordCreated } from "./mspManualRecordCreated";
import {
  calendarDate,
  getTimestampInMilliseconds,
  isoDateTime,
  latestIsoDate,
  normalizeSmartDate,
  reportSmartValidationFailure,
  requiredString,
  resolveSmartPackage,
  smartDate,
} from "./smartEventHelpers";
import { getSmartPackageDetailSnapshotUpdates } from "./smartPackageDetailSnapshots";
import { CHIP_SMART_STATUS_VALUES, mapSmartStatus, SMART_STATUS_VALUES } from "./smartStatus";
import { getSmartTypeUpdates, smartTypeSelectionSchema } from "./smartTypeSelections";

const smartRaiDate = z.union([smartDate, z.literal("-- --")]);

const smartRaiSchema = z
  .object({
    formalRaiRequested: z.boolean(),
    raiRequestedDate: smartRaiDate.nullish(),
    raiResponseReceivedDate: smartRaiDate.nullish(),
    raiResponseWithdrawnDate: smartRaiDate.nullish(),
  })
  .passthrough();

const smartStatusUpdatedBaseSchema = z
  .object({
    correlationId: z.string().trim(),
    createdAt: isoDateTime,
    description: z.string().nullish(),
    id: requiredString,
    operationType: z.literal("MSP_STATUS_UPDATED"),
    origin: z.literal("SMART"),
    rai: smartRaiSchema.nullish(),
    spaWaiverId: requiredString,
    statusChangedAt: isoDateTime,
    statusDate: calendarDate,
    subject: z.string().nullish(),
    typeSelections: z.array(smartTypeSelectionSchema).nullish(),
  })
  .passthrough();

const waiverStatusUpdatedSchema = smartStatusUpdatedBaseSchema.extend({
  authority: z.enum(["1915(b)", "1915(c)"]),
  status: z.enum(SMART_STATUS_VALUES),
  rai: smartRaiSchema
    .extend({
      raiRecords: z
        .array(
          z.object({
            raiRecordId: z.string().trim().nullish(),
            raiSentDate: smartRaiDate.nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});

const smartStatusUpdatedSchema = z.discriminatedUnion("authority", [
  smartStatusUpdatedBaseSchema.extend({
    authority: z.literal("Medicaid SPA"),
    status: z.enum(SMART_STATUS_VALUES),
  }),
  smartStatusUpdatedBaseSchema.extend({
    authority: z.literal("CHIP SPA"),
    status: z.enum(CHIP_SMART_STATUS_VALUES),
  }),
  waiverStatusUpdatedSchema,
]);

type SmartStatusUpdatedEvent = z.infer<typeof smartStatusUpdatedSchema>;
type WaiverStatusUpdatedEvent = z.infer<typeof waiverStatusUpdatedSchema>;

const isWaiverStatusUpdate = (event: SmartStatusUpdatedEvent): event is WaiverStatusUpdatedEvent =>
  event.authority === "1915(b)" || event.authority === "1915(c)";

const hasOwn = (value: object, field: string): boolean =>
  Object.prototype.hasOwnProperty.call(value, field);

const normalizeOptionalRaiDate = (value: string | null | undefined): string | undefined =>
  value == null || value === "-- --" ? undefined : normalizeSmartDate(value);

const getRaiUpdates = (
  event: SmartStatusUpdatedEvent,
  seatoolStatus: string,
): Record<string, unknown> => {
  const updates: Record<string, unknown> = {};
  const rai = event.rai;

  // SMART relays the State-owned response dates back to OneMAC. Only the RAI
  // requested date originates in SMART, so never overwrite response dates from
  // their payload values. Null and the legacy "-- --" sentinel are no-ops.
  if (rai) {
    const raiRequestedDate = normalizeOptionalRaiDate(rai.raiRequestedDate);
    if (raiRequestedDate) updates.raiRequestedDate = raiRequestedDate;
  }

  // This is the legacy SEATool exception: a newly issued Formal RAI must not
  // inherit response dates from the previous RAI, or the State response action
  // would be hidden.
  if (seatoolStatus === SEATOOL_STATUS.PENDING_RAI) {
    updates.raiReceivedDate = null;
    updates.raiWithdrawnDate = null;
    updates.raiWithdrawEnabled = false;
  }

  return updates;
};

const getWaiverRaiUpdates = (
  event: WaiverStatusUpdatedEvent,
  document: opensearch.main.Document,
  seatoolStatus: string,
): Record<string, unknown> => {
  const requestedDate = event.rai?.raiRequestedDate;
  const requestedAt = normalizeOptionalRaiDate(requestedDate);
  if (!requestedAt) return {};

  // Date-only values are normalized to Eastern midnight for storage.
  const requestHasTime = requestedDate?.includes("T") === true;
  const requestedTimestamp = Date.parse(requestedAt);
  const previousRequest = getTimestampInMilliseconds(document.raiRequestedDate);
  const requestedDay = formatDateToET(requestedAt, "yyyy-MM-dd", false);
  const previousDay =
    previousRequest === undefined
      ? undefined
      : formatDateToET(previousRequest, "yyyy-MM-dd", false);
  const isEarlierRequest = requestHasTime
    ? previousRequest !== undefined && requestedTimestamp < previousRequest
    : previousDay !== undefined && requestedDay < previousDay;
  if (isEarlierRequest) return {};

  // Match the issued date to a single RAI. The array can also contain draft
  // questions and earlier RAI cycles, so array order alone is insufficient.
  const matchingRaiIds = new Set<string>();
  for (const record of event.rai?.raiRecords ?? []) {
    const sentAt = normalizeOptionalRaiDate(record.raiSentDate);
    if (
      sentAt &&
      record.raiRecordId &&
      formatDateToET(sentAt, "yyyy-MM-dd", false) === requestedDay
    ) {
      matchingRaiIds.add(record.raiRecordId);
    }
  }
  const issuedRaiId = matchingRaiIds.size === 1 ? [...matchingRaiIds][0] : undefined;
  const previousRaiId =
    document.smartIssuedRai?.requestedDay === previousDay ? document.smartIssuedRai?.id : undefined;
  const smartIssuedRai = issuedRaiId ? { id: issuedRaiId, requestedDay } : null;
  const requestAdvanced = previousRequest === undefined || requestedTimestamp > previousRequest;
  if (seatoolStatus !== SEATOOL_STATUS.PENDING_RAI) {
    // The State may have responded before the Pending RAI event arrived.
    // A later status can still bring the request metadata up to date.
    const canUpdateRaiId =
      issuedRaiId &&
      issuedRaiId !== previousRaiId &&
      (!previousRaiId || event.status === "Pending - Second Clock");
    return {
      ...(requestAdvanced ? { raiRequestedDate: requestedAt } : {}),
      ...(requestedDay !== previousDay || canUpdateRaiId ? { smartIssuedRai } : {}),
    };
  }

  const requestChanged = requestHasTime ? requestAdvanced : requestedDay !== previousDay;
  const isNewRai = issuedRaiId && previousRaiId ? issuedRaiId !== previousRaiId : requestChanged;
  if (!isNewRai) {
    return {
      ...(requestedDay !== previousDay ? { raiRequestedDate: requestedAt } : {}),
      ...(smartIssuedRai ? { smartIssuedRai } : {}),
    };
  }

  const lastResponse = getTimestampInMilliseconds(document.raiReceivedDate);
  if (lastResponse !== undefined) {
    const responseDay = formatDateToET(lastResponse, "yyyy-MM-dd", false);
    const requestPrecedesResponse = requestHasTime
      ? requestedTimestamp <= lastResponse
      : requestedDay < responseDay || (requestedDay === responseDay && previousDay === undefined);
    if (requestPrecedesResponse) return {};
  }

  return {
    raiRequestedDate: requestedAt,
    raiReceivedDate: null,
    raiWithdrawnDate: null,
    raiWithdrawEnabled: false,
    smartIssuedRai,
  };
};

const preservesWaiverStateAction = (
  document: opensearch.main.Document,
  updates: Record<string, unknown>,
  incomingTimestamp: number,
): boolean => {
  const incomingStatus = updates.seatoolStatus as string;
  if (document.seatoolStatus === SEATOOL_STATUS.WITHDRAW_REQUESTED) {
    return incomingStatus !== SEATOOL_STATUS.WITHDRAWN;
  }
  if (document.seatoolStatus === SEATOOL_STATUS.RAI_RESPONSE_WITHDRAW_REQUESTED) {
    if (finalDispositionStatuses.includes(incomingStatus)) return false;
    const withdrawalAt = getTimestampInMilliseconds(document.makoChangedDate);
    return (
      incomingStatus !== SEATOOL_STATUS.PENDING_RAI ||
      (withdrawalAt !== undefined && incomingTimestamp <= withdrawalAt)
    );
  }

  const receivedAt = getTimestampInMilliseconds(document.raiReceivedDate);
  const withdrawnAt = getTimestampInMilliseconds(document.raiWithdrawnDate);
  if (receivedAt === undefined || (withdrawnAt !== undefined && receivedAt <= withdrawnAt)) {
    return false;
  }
  if (incomingTimestamp < receivedAt && !finalDispositionStatuses.includes(incomingStatus)) {
    return true;
  }
  return incomingStatus === SEATOOL_STATUS.PENDING_RAI && updates.raiReceivedDate !== null;
};

const getSecondClock = (
  document: opensearch.main.Document,
  updates: Record<string, unknown>,
  explicitSecondClock: boolean | undefined,
): boolean => {
  if (explicitSecondClock !== undefined) return explicitSecondClock;

  const raiRequestedDate = updates.raiRequestedDate ?? document.raiRequestedDate;
  const raiReceivedDate = updates.raiReceivedDate ?? document.raiReceivedDate;
  return Boolean(raiRequestedDate && raiReceivedDate);
};

const buildStatusUpdates = (
  event: SmartStatusUpdatedEvent,
  document: opensearch.main.Document,
): Record<string, unknown> => {
  const statusMapping = mapSmartStatus(event.status, event.authority);
  if (!statusMapping) throw new Error(`Unsupported SMART status: ${event.status}`);

  const { seatoolStatus } = statusMapping;
  const statusChangedAt = new Date(event.statusChangedAt).toISOString();
  const normalizedStatusDate = normalizeSmartDate(event.statusDate);
  const { cmsStatus, stateStatus } = getStatus(seatoolStatus);
  const raiUpdates = isWaiverStatusUpdate(event)
    ? getWaiverRaiUpdates(event, document, seatoolStatus)
    : getRaiUpdates(event, seatoolStatus);
  const isMedicaid = event.authority === "Medicaid SPA";
  const packageDetailUpdates = isMedicaid
    ? {
        ...(hasOwn(event, "subject") ? { subject: event.subject ?? null } : {}),
        ...(hasOwn(event, "description") ? { description: event.description ?? null } : {}),
        ...getSmartTypeUpdates(event),
      }
    : event.authority === "CHIP SPA"
      ? getSmartPackageDetailSnapshotUpdates(event, document)
      : {};
  const isFinalDisposition = finalDispositionStatuses.includes(seatoolStatus);

  return {
    seatoolStatus,
    cmsStatus,
    stateStatus,
    smartStatus: event.status,
    smartStatusChangedAt: statusChangedAt,
    statusDate: normalizedStatusDate,
    finalDispositionDate: isFinalDisposition ? normalizedStatusDate : null,
    initialIntakeNeeded: seatoolStatus === SEATOOL_STATUS.SUBMITTED,
    locked: false,
    secondClock: getSecondClock(document, raiUpdates, statusMapping.secondClock),
    // Only the existing Medicaid SPA workflow advances Latest Package Activity.
    ...(isMedicaid
      ? { makoChangedDate: latestIsoDate(document.makoChangedDate, statusChangedAt) }
      : {}),
    changedDate: latestIsoDate(document.changedDate, statusChangedAt),
    operationType: event.operationType,
    ...raiUpdates,
    ...(isFinalDisposition ? { raiWithdrawEnabled: false } : {}),
    ...packageDetailUpdates,
    ...(!document.spaWaiverId ? { spaWaiverId: event.spaWaiverId } : {}),
    ...(!document.correlationId && event.correlationId
      ? { correlationId: event.correlationId }
      : {}),
  };
};

const createStatusReservation = async (
  context: SmartOnemacEventContext,
  event: SmartStatusUpdatedEvent,
): Promise<Error | undefined> => {
  const baseDocument = transformMspManualRecordCreated(context.event);
  if (!baseDocument) return new Error("package ID does not start with a known state code");
  const {
    approvedEffectiveDate: _approvedEffectiveDate,
    description: _description,
    proposedDate: _proposedDate,
    subject: _subject,
    ...statusReservation
  } = baseDocument;

  const document = {
    ...statusReservation,
    ...buildStatusUpdates(event, statusReservation as unknown as opensearch.main.Document),
  };
  const { domain, index } = getDomainAndNamespace("main");
  const result = await os.createItem(domain, index, document);
  if (result.created) return undefined;

  const racedPackage = await os.getItem(domain, index, event.id.toUpperCase());
  if (!racedPackage?._source) {
    throw new Error("package ID was claimed but could not be resolved after create conflict");
  }

  // A concurrent create may already contain a newer status or a State action.
  // Run the same identity, authority, freshness, and replay checks before writing.
  await handleMspStatusUpdated({
    ...context,
    existence: {
      ...context.existence,
      mainById: racedPackage,
      mainBySpaWaiverId: undefined,
    },
  });
  return undefined;
};

export const handleMspStatusUpdated = async (context: SmartOnemacEventContext): Promise<void> => {
  const parsedEvent = smartStatusUpdatedSchema.safeParse(context.event);
  if (!parsedEvent.success) {
    await reportSmartValidationFailure(context, parsedEvent.error);
    return;
  }
  const event = parsedEvent.data;
  if (!mapSmartStatus(event.status, event.authority)) {
    await reportSmartValidationFailure(
      context,
      new Error(`Unsupported SMART status for ${event.authority}: ${event.status}`),
    );
    return;
  }

  let resolution = resolveSmartPackage(context);
  if (resolution instanceof Error) {
    await reportSmartValidationFailure(context, resolution);
    return;
  }

  // Use a single GET snapshot for both status data and optimistic concurrency.
  // The external-ID search above still rejects ambiguous or conflicting links.
  const packageById = context.existence.mainById;
  if (resolution && packageById?._source && packageById._id === resolution.documentId) {
    resolution = resolveSmartPackage({
      ...context,
      existence: { ...context.existence, mainBySpaWaiverId: undefined },
    });
    if (resolution instanceof Error) {
      await reportSmartValidationFailure(context, resolution);
      return;
    }
  }

  if (!resolution) {
    const createError = await createStatusReservation(context, event);
    if (createError) await reportSmartValidationFailure(context, createError);
    return;
  }

  if (resolution.document.deleted === true || resolution.document.authority !== event.authority) {
    await reportSmartValidationFailure(
      context,
      new Error("status update requires a non-deleted package with matching authority"),
    );
    return;
  }

  const incomingTimestamp = Date.parse(event.statusChangedAt);
  const storedTimestamp = getTimestampInMilliseconds(resolution.document.smartStatusChangedAt);
  const identityBackfill = {
    ...(resolution.shouldBackfillSpaWaiverId ? { spaWaiverId: event.spaWaiverId } : {}),
    ...(!resolution.document.correlationId && event.correlationId
      ? { correlationId: event.correlationId }
      : {}),
  };
  const { domain, index } = getDomainAndNamespace("main");
  const { documentId } = resolution;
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
  if (
    storedTimestamp === incomingTimestamp &&
    resolution.document.smartStatus &&
    resolution.document.smartStatus !== event.status
  ) {
    await reportSmartValidationFailure(
      context,
      new Error("SMART status conflicts with an event at the same statusChangedAt timestamp"),
    );
    return;
  }
  if (storedTimestamp === incomingTimestamp && resolution.document.smartStatus === event.status) {
    if (Object.keys(identityBackfill).length > 0) {
      await updatePackage(identityBackfill);
    }
    return;
  }
  if (storedTimestamp !== undefined && storedTimestamp > incomingTimestamp) {
    console.info(
      JSON.stringify({
        message: "Skipping stale SMART status update",
        packageId: event.id.toUpperCase(),
        smartStatus: event.status,
        eventTimestamp: incomingTimestamp,
        latestTimestamp: storedTimestamp,
      }),
    );
    if (Object.keys(identityBackfill).length > 0) {
      await updatePackage(identityBackfill);
    }
    return;
  }

  const updates = buildStatusUpdates(event, resolution.document);
  if (
    isWaiverStatusUpdate(event) &&
    preservesWaiverStateAction(resolution.document, updates, incomingTimestamp)
  ) {
    // Keep a missing ID for the recorded cycle. A blocked new RAI would clear
    // the response date, so its ID must wait until that cycle can be applied.
    const canBackfillRai =
      !resolution.document.smartIssuedRai &&
      updates.smartIssuedRai &&
      updates.raiRequestedDate === undefined &&
      updates.raiReceivedDate !== null;
    const backfill = canBackfillRai
      ? { ...identityBackfill, smartIssuedRai: updates.smartIssuedRai }
      : identityBackfill;
    await updatePackage({
      ...backfill,
      smartStatus: updates.smartStatus,
      smartStatusChangedAt: updates.smartStatusChangedAt,
    });
    return;
  }

  await updatePackage(updates);
};
