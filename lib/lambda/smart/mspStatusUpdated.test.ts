import * as os from "libs/opensearch-lib";
import * as sink from "libs/sink-lib";
import { TEST_STATE_SUBMITTER_USER } from "mocks";
import { Action, opensearch, SEATOOL_STATUS, SMART_RECORD_TYPE } from "shared-types";
import { getAvailableActions } from "shared-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SmartOnemacEventContext } from "./evaluateSmartPackageExistence";
import { handleMspStatusUpdated } from "./mspStatusUpdated";
import { SmartOnemacEvent } from "./parseSmartOnemacEvent";
import * as publishSmartIngestErrorModule from "./publishSmartIngestError";

const PACKAGE_ID = "MD-26-9000-SP1-A";
const EXTERNAL_ID = "a0vSL00000Clw03YAB";
const STATUS_CHANGED_AT = "2026-09-03T20:26:46.223Z";
const emptySearch = { hits: { hits: [] } };

const event = Object.freeze({
  spaWaiverId: EXTERNAL_ID,
  id: PACKAGE_ID,
  correlationId: "b2ca8c83-1271-4af9-8b77-a7eb2d7922b7",
  origin: "SMART",
  authority: "Medicaid SPA",
  status: "Pending - First Clock",
  createdAt: "2026-09-03T20:26:46.000Z",
  createdByUserId: "005SL00000InTKlYAN",
  createdByName: "Super1 Nag",
  createdByEmail: "smart@example.com",
  operationType: "MSP_STATUS_UPDATED",
  statusChangedAt: STATUS_CHANGED_AT,
  statusDate: "2026-09-03",
  subject: "Test Subject",
  description: "Test Description",
  rai: {
    formalRaiRequested: false,
    raiRequestedDate: null,
    raiResponseReceivedDate: null,
    raiResponseWithdrawnDate: null,
  },
  typeSelections: [
    {
      typeSelectionId: "a1ESL000002qasD2AQ",
      type: "Eligibility",
      subType: "Community Engagement",
      isTypeActive: true,
      isSubTypeActive: true,
    },
    {
      typeSelectionId: "a1ESL000002qasE2AQ",
      type: "Eligibility",
      subType: "Inactive subtype",
      isTypeActive: true,
      isSubTypeActive: false,
    },
  ],
} satisfies SmartOnemacEvent);

const packageDocument = {
  id: PACKAGE_ID,
  origin: "OneMAC",
  authority: "Medicaid SPA",
  state: "MD",
  seatoolStatus: SEATOOL_STATUS.SUBMITTED,
  cmsStatus: "Submitted - Intake Needed",
  stateStatus: "Submitted",
  submissionDate: "2026-09-01T04:00:00.000Z",
  makoChangedDate: "2026-09-01T16:00:00.000Z",
  changedDate: "2026-09-01T16:00:00.000Z",
  statusDate: "2026-09-01T04:00:00.000Z",
  spaWaiverId: EXTERNAL_ID,
  correlationId: event.correlationId,
  initialIntakeNeeded: true,
  locked: true,
  deleted: false,
} as opensearch.main.Document;

const packageById = (
  overrides: Partial<opensearch.main.Document> = {},
): Awaited<ReturnType<typeof os.getItem>> =>
  ({
    found: true,
    _id: overrides.id ?? PACKAGE_ID,
    _source: { ...packageDocument, ...overrides },
  }) as Awaited<ReturnType<typeof os.getItem>>;

const packageSearch = (
  overrides: Partial<opensearch.main.Document> = {},
): Awaited<ReturnType<typeof os.search>> =>
  ({
    hits: {
      hits: [{ _id: overrides.id ?? PACKAGE_ID, _source: { ...packageDocument, ...overrides } }],
    },
  }) as Awaited<ReturnType<typeof os.search>>;

const createContext = (
  overrides: Partial<SmartOnemacEventContext> = {},
): SmartOnemacEventContext => ({
  event,
  existence: {
    mainById: packageById(),
    mainBySpaWaiverId: packageSearch(),
    changelogById: emptySearch,
  },
  topicPartition: "aws.mulesoft.onemac.events-0",
  kafkaKey: PACKAGE_ID,
  kafkaOffset: 42,
  kafkaTimestamp: Date.parse(event.createdAt),
  ...overrides,
});

const createWaiverContext = (
  authority: "1915(b)" | "1915(c)",
  eventOverrides: Partial<SmartOnemacEvent> = {},
  documentOverrides: Partial<opensearch.main.Document> = {},
): SmartOnemacEventContext => {
  const id = "MD-1234.R01.01";
  const document = { id, authority, actionType: "Amend", ...documentOverrides } as const;
  return createContext({
    event: { ...event, id, authority, ...eventOverrides },
    existence: {
      mainById: packageById(document),
      mainBySpaWaiverId: packageSearch(document),
      changelogById: emptySearch,
    },
    kafkaKey: id,
  });
};

const updateItemSpy = vi.spyOn(os, "updateItem");
const createItemSpy = vi.spyOn(os, "createItem");
const bulkUpdateDataSpy = vi.spyOn(os, "bulkUpdateData");
const logErrorSpy = vi.spyOn(sink, "logError").mockImplementation(() => undefined);
const publishSmartIngestErrorSpy = vi
  .spyOn(publishSmartIngestErrorModule, "publishSmartIngestError")
  .mockResolvedValue(undefined);

describe("handleMspStatusUpdated", () => {
  const originalEnvironment = { ...process.env };

  beforeEach(() => {
    process.env.osDomain = "https://search.example.test";
    process.env.indexNamespace = "test-";
    updateItemSpy.mockResolvedValue(undefined);
    createItemSpy.mockResolvedValue({ created: true });
    bulkUpdateDataSpy.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnvironment };
  });

  it("maps First Clock and updates only status-owned fields", async () => {
    await handleMspStatusUpdated(createContext());

    expect(updateItemSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({
        seatoolStatus: SEATOOL_STATUS.PENDING,
        stateStatus: "Under Review",
        cmsStatus: "Pending",
        smartStatus: "Pending - First Clock",
        smartStatusChangedAt: STATUS_CHANGED_AT,
        statusDate: "2026-09-03T04:00:00.000Z",
        initialIntakeNeeded: false,
        locked: false,
        secondClock: false,
        subject: event.subject,
        description: event.description,
        types: [{ SPA_TYPE_ID: expect.any(Number), SPA_TYPE_NAME: "Eligibility" }],
        subTypes: [{ TYPE_ID: expect.any(Number), TYPE_NAME: "Community Engagement" }],
      }),
    );
    const updates = updateItemSpy.mock.calls[0][3];
    expect(updates).not.toHaveProperty("origin");
    expect(updates).not.toHaveProperty("state");
    expect(updates).not.toHaveProperty("submissionDate");
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("uses payload authority for CHIP status without overwriting package details", async () => {
    const chipPackage = {
      authority: "CHIP SPA",
      smartPackageDetailsChangedAt: "2026-09-04T17:00:00.000Z",
      subject: "Newer CHIP subject",
      description: "Newer CHIP description",
      types: [{ SPA_TYPE_ID: 1, SPA_TYPE_NAME: "Administration" }],
      subTypes: [{ TYPE_ID: 2, TYPE_NAME: "Reporting" }],
    } as const;
    await handleMspStatusUpdated(
      createContext({
        event: { ...event, authority: "CHIP SPA", status: "Pending" } as SmartOnemacEvent,
        existence: {
          mainById: packageById(chipPackage),
          mainBySpaWaiverId: packageSearch(chipPackage),
          changelogById: emptySearch,
        },
      }),
    );

    const updates = updateItemSpy.mock.calls[0][3];
    expect(updates).toMatchObject({
      seatoolStatus: SEATOOL_STATUS.PENDING,
      stateStatus: "Under Review",
      operationType: "MSP_STATUS_UPDATED",
    });
    expect(updates).not.toHaveProperty("subject");
    expect(updates).not.toHaveProperty("description");
    expect(updates).not.toHaveProperty("types");
    expect(updates).not.toHaveProperty("subTypes");
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("retains an active type and clears its subtypes when SMART sends a null subtype", async () => {
    const typeOnlyEvent = {
      ...event,
      typeSelections: [
        {
          typeSelectionId: "a1ESL000003rV8n2AE",
          type: "Eligibility",
          subType: null,
          isTypeActive: true,
          // SMART currently sends true here even though the subtype is null.
          isSubTypeActive: true,
        },
      ],
    } as SmartOnemacEvent;

    await handleMspStatusUpdated(createContext({ event: typeOnlyEvent }));

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        types: [{ SPA_TYPE_ID: expect.any(Number), SPA_TYPE_NAME: "Eligibility" }],
        subTypes: [],
      }),
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("clears types and subtypes when SMART sends an empty selection list", async () => {
    await handleMspStatusUpdated(
      createContext({ event: { ...event, typeSelections: [] } as SmartOnemacEvent }),
    );

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({ types: [], subTypes: [] }),
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("preserves types and subtypes when the status event omits selections", async () => {
    const { typeSelections: _typeSelections, ...eventWithoutTypeSelections } = event;

    await handleMspStatusUpdated(
      createContext({ event: eventWithoutTypeSelections as SmartOnemacEvent }),
    );

    const updates = updateItemSpy.mock.calls[0][3];
    expect(updates).not.toHaveProperty("types");
    expect(updates).not.toHaveProperty("subTypes");
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("maps Second Clock and only consumes SMART's RAI requested date", async () => {
    const secondClockEvent = {
      ...event,
      status: "Pending - Second Clock",
      rai: {
        formalRaiRequested: false,
        raiRequestedDate: "2026-08-01",
        raiResponseReceivedDate: "2026-08-20",
        raiResponseWithdrawnDate: null,
      },
    };

    await handleMspStatusUpdated(
      createContext({
        event: secondClockEvent,
        existence: {
          mainById: packageById({ raiWithdrawnDate: "2026-07-15T04:00:00.000Z" }),
          mainBySpaWaiverId: packageSearch({
            raiWithdrawnDate: "2026-07-15T04:00:00.000Z",
          }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        seatoolStatus: SEATOOL_STATUS.PENDING,
        secondClock: true,
        raiRequestedDate: "2026-08-01T04:00:00.000Z",
      }),
    );
    expect(updateItemSpy.mock.calls[0][3]).not.toHaveProperty("raiReceivedDate");
    expect(updateItemSpy.mock.calls[0][3]).not.toHaveProperty("raiWithdrawnDate");
  });

  it("treats null and -- -- RAI dates as no-ops outside a new Formal RAI", async () => {
    const eventWithEmptyRaiDates = {
      ...event,
      rai: {
        formalRaiRequested: false,
        raiRequestedDate: "-- --",
        raiResponseReceivedDate: "-- --",
        raiResponseWithdrawnDate: null,
      },
    } as SmartOnemacEvent;

    await handleMspStatusUpdated(createContext({ event: eventWithEmptyRaiDates }));

    const updates = updateItemSpy.mock.calls[0][3];
    expect(updates).not.toHaveProperty("raiRequestedDate");
    expect(updates).not.toHaveProperty("raiReceivedDate");
    expect(updates).not.toHaveProperty("raiWithdrawnDate");
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("clears prior response state when SMART issues a new Formal RAI", async () => {
    const pendingRaiEvent = {
      ...event,
      status: "Pending RAI",
      rai: {
        formalRaiRequested: true,
        raiRequestedDate: "2026-09-03",
        raiResponseReceivedDate: null,
        raiResponseWithdrawnDate: null,
      },
    };

    await handleMspStatusUpdated(
      createContext({
        event: pendingRaiEvent,
        existence: {
          mainById: packageById({
            raiReceivedDate: "2026-08-20T04:00:00.000Z",
            raiWithdrawnDate: "2026-08-21T04:00:00.000Z",
            raiWithdrawEnabled: true,
          }),
          mainBySpaWaiverId: packageSearch({
            raiReceivedDate: "2026-08-20T04:00:00.000Z",
            raiWithdrawnDate: "2026-08-21T04:00:00.000Z",
            raiWithdrawEnabled: true,
          }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        seatoolStatus: SEATOOL_STATUS.PENDING_RAI,
        stateStatus: "RAI Issued",
        raiRequestedDate: "2026-09-03T04:00:00.000Z",
        raiReceivedDate: null,
        raiWithdrawnDate: null,
        raiWithdrawEnabled: false,
      }),
    );
  });

  it("sets the final disposition date and disables RAI withdrawal for final statuses", async () => {
    await handleMspStatusUpdated(createContext({ event: { ...event, status: "Disapproved" } }));

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        seatoolStatus: SEATOOL_STATUS.DISAPPROVED,
        stateStatus: "Disapproved",
        finalDispositionDate: "2026-09-03T04:00:00.000Z",
        raiWithdrawEnabled: false,
      }),
    );
  });

  describe.each(["1915(b)", "1915(c)"] as const)("%s SMART status updates", (authority) => {
    const statuses = [
      ["Intake Needed", "Submitted", "Submitted - Intake Needed"],
      ["Pending - First Clock", "Under Review", "Pending"],
      ["Pending RAI", "RAI Issued", "Pending - RAI"],
      ["Pending - Second Clock", "Under Review", "Pending"],
      ["Pending Approval", "Under Review", "Pending - Approval"],
      ["Pending Disapproval", "Under Review", "Pending - Disapproval"],
      ["Approved", "Approved", "Approved"],
      ["Disapproved", "Disapproved", "Disapproved"],
      ["Withdrawn", "Package Withdrawn", "Package Withdrawn"],
    ];
    if (authority === "1915(c)") {
      statuses.push(["Pending Concurrence", "Under Review", "Pending - Concurrence"]);
    }

    it.each(statuses)("maps %s for State and CMS users", async (status, stateStatus, cmsStatus) => {
      await handleMspStatusUpdated(createWaiverContext(authority, { status }));

      expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
      expect(updateItemSpy.mock.calls[0][3]).toMatchObject({
        smartStatus: status,
        stateStatus,
        cmsStatus,
      });
    });
  });

  it.each([
    ["1915(b)", "Pending Concurrence"],
    ["1915(b)", "Unsubmitted"],
    ["1915(c)", "Unsubmitted"],
  ] as const)("rejects %s status %s before writing to OpenSearch", async (authority, status) => {
    const context = createWaiverContext(authority, { status });
    await handleMspStatusUpdated(context);

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION", payload: context.event }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(createItemSpy).not.toHaveBeenCalled();
  });

  it.each(["1915(b)", "1915(c)"] as const)(
    "projects %s status and final disposition without rewriting OneMAC history or waiver details",
    async (authority) => {
      const raiReceivedDate = "2026-09-03T18:00:00.000Z";
      const document = { raiReceivedDate, actionType: "Amend" } as const;
      const review = createWaiverContext(authority, { status: "Pending - Second Clock" }, document);
      await handleMspStatusUpdated(review);

      const reviewUpdates = updateItemSpy.mock.calls[0][3];
      expect(reviewUpdates).toMatchObject({
        seatoolStatus: SEATOOL_STATUS.PENDING,
        stateStatus: "Under Review",
        cmsStatus: "Pending",
        secondClock: true,
        statusDate: "2026-09-03T04:00:00.000Z",
      });
      for (const field of [
        "authority",
        "actionType",
        "origin",
        "makoChangedDate",
        "submissionDate",
        "raiReceivedDate",
        "raiWithdrawnDate",
        "leadAnalystName",
        "subject",
        "types",
      ]) {
        expect(reviewUpdates).not.toHaveProperty(field);
      }

      await handleMspStatusUpdated(createWaiverContext(authority, { status: "Approved" }));
      expect(updateItemSpy.mock.calls[1][3]).toMatchObject({
        stateStatus: "Approved",
        cmsStatus: "Approved",
        finalDispositionDate: "2026-09-03T04:00:00.000Z",
        secondClock: false,
      });
      expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "reopens the %s response action only for an identifiable new RAI",
    async (authority) => {
      const requestedDay = "2026-09-03";
      const raiSentDate = requestedDay;
      const previousRai = { raiRecordId: "first-issued-rai", raiSentDate };
      const nextRai = { raiRecordId: "second-issued-rai", raiSentDate };
      const document = {
        raiRequestedDate: "2026-09-03T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        raiWithdrawEnabled: true,
        smartIssuedRai: { id: previousRai.raiRecordId, requestedDay },
      };
      const status = (raiRecords: { raiRecordId: string; raiSentDate: string | null }[]) => ({
        status: "Pending RAI",
        rai: { formalRaiRequested: true, raiRequestedDate: requestedDay, raiRecords },
      });

      await handleMspStatusUpdated(createWaiverContext(authority, status([previousRai]), document));
      await handleMspStatusUpdated(
        createWaiverContext(authority, status([previousRai, nextRai]), document),
      );
      expect(updateItemSpy.mock.calls.map((call) => call[3])).toEqual(
        Array(2).fill({
          smartStatus: "Pending RAI",
          smartStatusChangedAt: "2026-09-03T20:26:46.223Z",
        }),
      );
      updateItemSpy.mockClear();

      const next = createWaiverContext(
        authority,
        status([nextRai, { raiRecordId: "draft-rai", raiSentDate: null }]),
        document,
      );
      await handleMspStatusUpdated(next);
      const updates = updateItemSpy.mock.calls[0][3];
      expect(updates).toMatchObject({
        stateStatus: "RAI Issued",
        cmsStatus: "Pending - RAI",
        raiReceivedDate: null,
        raiWithdrawnDate: null,
        raiWithdrawEnabled: false,
        smartIssuedRai: { id: nextRai.raiRecordId, requestedDay },
      });
      expect(
        getAvailableActions(TEST_STATE_SUBMITTER_USER, {
          ...next.existence.mainById!._source,
          ...updates,
        }),
      ).toContain(Action.RESPOND_TO_RAI);
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "syncs a newer %s RAI request from Second Clock after the State has already responded",
    async (authority) => {
      const document = {
        raiRequestedDate: "2026-09-01T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        raiWithdrawnDate: "2026-09-01T19:00:00.000Z",
        smartIssuedRai: { id: "first-rai", requestedDay: "2026-09-01" },
      };
      const rai = {
        formalRaiRequested: true,
        raiRequestedDate: "2026-09-03",
        raiRecords: [{ raiRecordId: "second-rai", raiSentDate: "2026-09-03" }],
      };

      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          { status: "Pending RAI", statusChangedAt: "2026-09-03T17:00:00.000Z", rai },
          document,
        ),
      );
      expect(updateItemSpy.mock.calls[0][3]).toEqual({
        smartStatus: "Pending RAI",
        smartStatusChangedAt: "2026-09-03T17:00:00.000Z",
      });
      updateItemSpy.mockClear();

      await handleMspStatusUpdated(
        createWaiverContext(authority, { status: "Pending - Second Clock", rai }, document),
      );
      const changes = updateItemSpy.mock.calls[0][3];
      expect(changes).toMatchObject({
        stateStatus: "Under Review",
        secondClock: true,
        raiRequestedDate: "2026-09-03T04:00:00.000Z",
        smartIssuedRai: { id: "second-rai", requestedDay: "2026-09-03" },
      });
      expect(changes).not.toHaveProperty("raiReceivedDate");
      expect(changes).not.toHaveProperty("raiWithdrawnDate");
      expect(changes).not.toHaveProperty("raiWithdrawEnabled");

      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          {
            status: "Pending - Second Clock",
            statusChangedAt: "2026-09-03T21:00:00.000Z",
            rai: { ...rai, raiRequestedDate: "2026-09-01" },
          },
          { ...document, ...changes },
        ),
      );
      const laterChanges = updateItemSpy.mock.calls[1][3];
      expect(laterChanges).not.toHaveProperty("raiRequestedDate");
      expect(laterChanges).not.toHaveProperty("smartIssuedRai");
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "keeps the %s State response when Second Clock identifies a new RAI on the same day",
    async (authority) => {
      const requestedDay = "2026-09-03";
      const document = {
        raiRequestedDate: "2026-09-03T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        smartIssuedRai: { id: "first-rai", requestedDay },
      };
      const rai = (...ids: string[]) => ({
        formalRaiRequested: true,
        raiRequestedDate: requestedDay,
        raiRecords: ids.map((raiRecordId) => ({ raiRecordId, raiSentDate: requestedDay })),
      });

      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          { status: "Pending - Second Clock", rai: rai("first-rai", "second-rai") },
          document,
        ),
      );
      const ambiguous = updateItemSpy.mock.calls[0][3];
      expect(ambiguous).not.toHaveProperty("smartIssuedRai");

      const secondClock = createWaiverContext(
        authority,
        {
          status: "Pending - Second Clock",
          statusChangedAt: "2026-09-03T21:00:00.000Z",
          rai: rai("second-rai"),
        },
        { ...document, ...ambiguous },
      );
      await handleMspStatusUpdated(secondClock);
      const updates = updateItemSpy.mock.calls[1][3];
      expect(updates).toMatchObject({
        secondClock: true,
        stateStatus: "Under Review",
        smartIssuedRai: { id: "second-rai", requestedDay },
      });
      expect(updates).not.toHaveProperty("raiRequestedDate");
      expect(updates).not.toHaveProperty("raiReceivedDate");
      expect(updates).not.toHaveProperty("raiWithdrawnDate");
      expect(updates).not.toHaveProperty("raiWithdrawEnabled");

      const afterSecondClock = { ...secondClock.existence.mainById!._source, ...updates };
      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          {
            status: "Pending RAI",
            statusChangedAt: "2026-09-03T21:15:00.000Z",
            rai: rai("second-rai"),
          },
          afterSecondClock,
        ),
      );
      expect(updateItemSpy).toHaveBeenCalledTimes(3);
      expect(updateItemSpy.mock.calls[2][3]).toEqual({
        smartStatus: "Pending RAI",
        smartStatusChangedAt: "2026-09-03T21:15:00.000Z",
      });
      expect(afterSecondClock.raiReceivedDate).toBe(document.raiReceivedDate);
      expect(getAvailableActions(TEST_STATE_SUBMITTER_USER, afterSecondClock)).not.toContain(
        Action.RESPOND_TO_RAI,
      );
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "uses the %s request timestamp to distinguish same-day RAIs with no unique ID",
    async (authority) => {
      const requestedDay = "2026-09-03";
      const previousRequest = "2026-09-03T14:00:00.000Z";
      const nextRequest = "2026-09-03T19:00:00.000Z";
      const document = {
        seatoolStatus: SEATOOL_STATUS.PENDING,
        raiRequestedDate: previousRequest,
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        raiWithdrawEnabled: true,
        smartIssuedRai: { id: "previous-rai", requestedDay },
      };
      const ambiguousRecords = [
        { raiRecordId: "previous-rai", raiSentDate: previousRequest },
        { raiRecordId: "next-rai", raiSentDate: nextRequest },
      ];
      const pendingRai = (raiRequestedDate: string, raiRecords?: typeof ambiguousRecords) =>
        createWaiverContext(
          authority,
          {
            status: "Pending RAI",
            rai: { formalRaiRequested: true, raiRequestedDate, raiRecords },
          },
          document,
        );

      for (const requestedAt of [requestedDay, previousRequest, "2026-09-03T17:00:00.000Z"]) {
        await handleMspStatusUpdated(pendingRai(requestedAt, ambiguousRecords));
        expect(updateItemSpy).toHaveBeenCalledOnce();
        expect(updateItemSpy.mock.calls[0][3]).toEqual({
          smartStatus: "Pending RAI",
          smartStatusChangedAt: STATUS_CHANGED_AT,
        });
        updateItemSpy.mockClear();
      }

      for (const raiRecords of [undefined, ambiguousRecords]) {
        const next = pendingRai(nextRequest, raiRecords);
        await handleMspStatusUpdated(next);
        const updates = updateItemSpy.mock.calls[0][3];
        expect(updates).toMatchObject({
          stateStatus: "RAI Issued",
          raiRequestedDate: nextRequest,
          raiReceivedDate: null,
          raiWithdrawnDate: null,
          raiWithdrawEnabled: false,
          smartIssuedRai: null,
        });
        expect(
          getAvailableActions(TEST_STATE_SUBMITTER_USER, {
            ...next.existence.mainById!._source,
            ...updates,
          }),
        ).toContain(Action.RESPOND_TO_RAI);
        updateItemSpy.mockClear();
      }
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "backfills the current %s RAI identity while preserving the State response",
    async (authority) => {
      const requestedDay = "2026-09-03";
      const document = {
        raiRequestedDate: "2026-09-03T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
      };
      const pendingRai = (...ids: string[]) => ({
        status: "Pending RAI",
        statusChangedAt: "2026-09-03T15:00:00.000Z",
        rai: {
          formalRaiRequested: true,
          raiRequestedDate: requestedDay,
          raiRecords: ids.map((raiRecordId) => ({ raiRecordId, raiSentDate: requestedDay })),
        },
      });

      await handleMspStatusUpdated(
        createWaiverContext(authority, pendingRai("first-rai", "second-rai"), document),
      );
      expect(updateItemSpy.mock.calls[0][3]).toEqual({
        smartStatus: "Pending RAI",
        smartStatusChangedAt: "2026-09-03T15:00:00.000Z",
      });
      updateItemSpy.mockClear();

      await handleMspStatusUpdated(
        createWaiverContext(authority, pendingRai("first-rai"), document),
      );
      expect(updateItemSpy.mock.calls[0][3]).toEqual({
        smartIssuedRai: { id: "first-rai", requestedDay },
        smartStatus: "Pending RAI",
        smartStatusChangedAt: "2026-09-03T15:00:00.000Z",
      });
      const next = createWaiverContext(
        authority,
        { ...pendingRai("second-rai"), statusChangedAt: "2026-09-03T20:00:00.000Z" },
        { ...document, ...updateItemSpy.mock.calls[0][3] },
      );
      await handleMspStatusUpdated(next);
      const updates = updateItemSpy.mock.calls[1][3];
      expect(updates).toMatchObject({
        stateStatus: "RAI Issued",
        raiReceivedDate: null,
        smartIssuedRai: { id: "second-rai", requestedDay },
      });
      expect(
        getAvailableActions(TEST_STATE_SUBMITTER_USER, {
          ...next.existence.mainById!._source,
          ...updates,
        }),
      ).toContain(Action.RESPOND_TO_RAI);
    },
  );

  it("retains a State package withdrawal request until SMART reports the waiver withdrawn", async () => {
    const document = { seatoolStatus: SEATOOL_STATUS.WITHDRAW_REQUESTED, locked: true };
    await handleMspStatusUpdated(createWaiverContext("1915(b)", {}, document));
    const blocked = updateItemSpy.mock.calls[0][3];
    expect(blocked).toEqual({
      smartStatus: "Pending - First Clock",
      smartStatusChangedAt: "2026-09-03T20:26:46.223Z",
    });

    await handleMspStatusUpdated(
      createWaiverContext(
        "1915(b)",
        { status: "Withdrawn", statusChangedAt: "2026-09-03T21:00:00.000Z" },
        { ...document, ...blocked },
      ),
    );
    expect(updateItemSpy.mock.calls[1][3]).toMatchObject({
      stateStatus: "Package Withdrawn",
      finalDispositionDate: "2026-09-03T04:00:00.000Z",
    });
  });

  it("waits for a newer SMART RAI status before reopening a withdrawn 1915(b) response", async () => {
    const document = {
      seatoolStatus: SEATOOL_STATUS.RAI_RESPONSE_WITHDRAW_REQUESTED,
      raiRequestedDate: "2026-09-03T04:00:00.000Z",
      raiWithdrawnDate: "2026-09-03T20:30:00.000Z",
      makoChangedDate: "2026-09-03T20:30:00.000Z",
      locked: true,
    };
    const pendingRai = {
      status: "Pending RAI",
      rai: { formalRaiRequested: true, raiRequestedDate: "2026-09-03" },
    };
    await handleMspStatusUpdated(
      createWaiverContext(
        "1915(b)",
        {
          status: "Pending - Second Clock",
          statusChangedAt: "2026-09-03T21:00:00.000Z",
          rai: {
            formalRaiRequested: true,
            raiRequestedDate: "2026-09-04",
            raiRecords: [{ raiRecordId: "future-cycle", raiSentDate: "2026-09-04" }],
          },
        },
        document,
      ),
    );
    const blocked = updateItemSpy.mock.calls[0][3];
    expect(blocked).toEqual({
      smartStatus: "Pending - Second Clock",
      smartStatusChangedAt: "2026-09-03T21:00:00.000Z",
    });
    const afterBlocked = { ...document, ...blocked };
    await handleMspStatusUpdated(
      createWaiverContext(
        "1915(b)",
        { ...pendingRai, statusChangedAt: "2026-09-03T20:45:00.000Z" },
        afterBlocked,
      ),
    );
    expect(updateItemSpy).toHaveBeenCalledTimes(1);

    const accepted = createWaiverContext(
      "1915(b)",
      { ...pendingRai, statusChangedAt: "2026-09-03T21:15:00.000Z" },
      afterBlocked,
    );
    await handleMspStatusUpdated(accepted);
    const updates = updateItemSpy.mock.calls[1][3];
    expect(updates).toMatchObject({ stateStatus: "RAI Issued", locked: false });
    expect(updates).not.toHaveProperty("raiWithdrawnDate");
    expect(
      getAvailableActions(TEST_STATE_SUBMITTER_USER, {
        ...accepted.existence.mainById!._source,
        ...updates,
      }),
    ).toContain(Action.RESPOND_TO_RAI);
  });

  it.each([
    ["1915(b)", "2026-09-02"],
    ["1915(c)", "2026-09-02"],
    ["1915(b)", "2026-09-03T15:00:00.000Z"],
    ["1915(c)", "2026-09-03T15:00:00.000Z"],
  ] as const)(
    "keeps a %s State response when a delayed RAI was issued before it at %s",
    async (authority, raiRequestedDate) => {
      const document = {
        seatoolStatus: SEATOOL_STATUS.PENDING,
        raiRequestedDate: "2026-09-01T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        smartIssuedRai: { id: "first-rai", requestedDay: "2026-09-01" },
      };
      const statusChangedAt = "2026-09-04T20:00:00.000Z";
      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          {
            status: "Pending RAI",
            statusChangedAt,
            rai: {
              formalRaiRequested: true,
              raiRequestedDate,
              raiRecords: [{ raiRecordId: "older-rai", raiSentDate: raiRequestedDate }],
            },
          },
          document,
        ),
      );
      expect(updateItemSpy.mock.calls[0][3]).toEqual({
        smartStatus: "Pending RAI",
        smartStatusChangedAt: statusChangedAt,
      });
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "keeps a %s State response after SEA Tool has resumed review",
    async (authority) => {
      const requestedDay = "2026-09-03";
      const document = {
        seatoolStatus: SEATOOL_STATUS.PENDING,
        raiRequestedDate: "2026-09-01T04:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        smartIssuedRai: { id: "first-rai", requestedDay: "2026-09-01" },
      };
      const statusChangedAt = "2026-09-03T17:00:00.000Z";
      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          {
            status: "Pending RAI",
            statusChangedAt,
            rai: {
              formalRaiRequested: true,
              raiRequestedDate: requestedDay,
              raiRecords: [{ raiRecordId: "second-rai", raiSentDate: requestedDay }],
            },
          },
          document,
        ),
      );
      expect(updateItemSpy.mock.calls[0][3]).toEqual({
        smartStatus: "Pending RAI",
        smartStatusChangedAt: statusChangedAt,
      });
    },
  );

  it.each(["1915(b)", "1915(c)"] as const)(
    "keeps the current %s RAI ID when Second Clock carries an earlier same-day timestamp",
    async (authority) => {
      const document = {
        seatoolStatus: SEATOOL_STATUS.PENDING,
        raiRequestedDate: "2026-09-03T17:00:00.000Z",
        raiReceivedDate: "2026-09-03T18:00:00.000Z",
        smartIssuedRai: { id: "current-rai", requestedDay: "2026-09-03" },
      };
      const olderRequest = "2026-09-03T09:00:00-04:00";
      await handleMspStatusUpdated(
        createWaiverContext(
          authority,
          {
            status: "Pending - Second Clock",
            rai: {
              formalRaiRequested: true,
              raiRequestedDate: olderRequest,
              raiRecords: [{ raiRecordId: "older-rai", raiSentDate: olderRequest }],
            },
          },
          document,
        ),
      );
      const updates = updateItemSpy.mock.calls[0][3];
      expect(updates).toMatchObject({ stateStatus: "Under Review", secondClock: true });
      expect(updates).not.toHaveProperty("raiRequestedDate");
      expect(updates).not.toHaveProperty("smartIssuedRai");
      expect(updates).not.toHaveProperty("raiReceivedDate");
    },
  );

  it("does not regress a newer SMART status event", async () => {
    const newerTimestamp = "2026-09-04T20:26:46.223Z";
    await handleMspStatusUpdated(
      createContext({
        existence: {
          mainById: packageById({ smartStatusChangedAt: newerTimestamp }),
          mainBySpaWaiverId: packageSearch({ smartStatusChangedAt: newerTimestamp }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(createItemSpy).not.toHaveBeenCalled();
  });

  it("publishes validation for conflicting statuses at the same timestamp", async () => {
    await handleMspStatusUpdated(
      createContext({
        existence: {
          mainById: packageById({
            smartStatusChangedAt: STATUS_CHANGED_AT,
            smartStatus: "Approved",
          }),
          mainBySpaWaiverId: packageSearch({
            smartStatusChangedAt: STATUS_CHANGED_AT,
            smartStatus: "Approved",
          }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION", payload: event }),
    );
    expect(logErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: sink.ErrorType.VALIDATION }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
  });

  it("does not reapply an identical status event after a OneMAC State response", async () => {
    const pendingRaiEvent = {
      ...event,
      status: "Pending RAI",
      rai: {
        formalRaiRequested: true,
        raiRequestedDate: "2026-09-03",
        raiResponseReceivedDate: null,
        raiResponseWithdrawnDate: null,
      },
    };
    const afterStateResponse = {
      smartStatus: pendingRaiEvent.status,
      smartStatusChangedAt: STATUS_CHANGED_AT,
      raiReceivedDate: "2026-09-04T16:00:00.000Z",
      seatoolStatus: SEATOOL_STATUS.SUBMITTED,
    };

    await handleMspStatusUpdated(
      createContext({
        event: pendingRaiEvent,
        existence: {
          mainById: packageById(afterStateResponse),
          mainBySpaWaiverId: packageSearch(afterStateResponse),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("creates a hidden reservation when the status arrives before the package", async () => {
    await handleMspStatusUpdated(
      createContext({
        existence: {
          mainById: undefined,
          mainBySpaWaiverId: emptySearch,
          changelogById: emptySearch,
        },
      }),
    );

    expect(createItemSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-main",
      expect.objectContaining({
        id: PACKAGE_ID,
        origin: "SMART",
        smartRecordType: SMART_RECORD_TYPE.RESERVATION,
        seatoolStatus: SEATOOL_STATUS.PENDING,
        smartStatus: "Pending - First Clock",
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
  });

  it.each([
    "Pending Third Clock",
    "Pending",
    "Pending - Concurrence",
    "Pending - Approval",
    "Pending - Disapproval",
  ])(
    "publishes validation for unsupported Medicaid status %s instead of writing",
    async (status) => {
      const invalidEvent = { ...event, status } as SmartOnemacEvent;
      await handleMspStatusUpdated(createContext({ event: invalidEvent }));

      expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ errorCode: "VALIDATION", payload: invalidEvent }),
      );
      expect(updateItemSpy).not.toHaveBeenCalled();
      expect(createItemSpy).not.toHaveBeenCalled();
    },
  );

  it("rethrows OpenSearch failures so Kafka retries the event", async () => {
    const outage = new Error("OpenSearch unavailable");
    updateItemSpy.mockRejectedValueOnce(outage);

    await expect(handleMspStatusUpdated(createContext())).rejects.toThrow(outage);
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });
});
