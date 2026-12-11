import * as os from "libs/opensearch-lib";
import * as sink from "libs/sink-lib";
import { opensearch, SEATOOL_STATUS, SMART_RECORD_TYPE } from "shared-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SmartOnemacEventContext } from "./evaluateSmartPackageExistence";
import { handleMspRaiWithdrawalToggled } from "./mspRaiWithdrawalToggled";
import { SmartOnemacEvent } from "./parseSmartOnemacEvent";
import * as publishSmartIngestErrorModule from "./publishSmartIngestError";

const TOPIC_PARTITION = "aws.mulesoft.onemac.events-0";
const PACKAGE_ID = "AL-26-0001-GATT";
const EXTERNAL_ID = "a0ncp000006RG8TAAW";
const RAI_ID = "a0qcp000005GbK5AAK";
const TOGGLE_DATE = "2026-08-17T16:11:46.000Z";
const TOGGLE_TIMESTAMP = Date.parse(TOGGLE_DATE);

const baseEvent = Object.freeze({
  spaWaiverId: EXTERNAL_ID,
  id: PACKAGE_ID,
  correlationId: "",
  origin: "SMART",
  authority: "Medicaid SPA",
  status: "Pending Second Clock",
  createdAt: TOGGLE_DATE,
  createdByUserId: "005cp00000Jqq9HAAR",
  createdByName: "Alice Jones",
  createdByEmail: "alice.j@globalalliantinc.com",
  operationType: "MSP_RAI_WITHDRAWAL_TOGGLED",
  raiId: RAI_ID,
  raiName: `${PACKAGE_ID}-RAI`,
  raiWithdrawnToggle: true,
  raiWithdrawnToggleDate: TOGGLE_DATE,
} satisfies SmartOnemacEvent);

const packageDocument = {
  id: PACKAGE_ID,
  origin: "OneMAC",
  authority: "Medicaid SPA",
  state: "AL",
  seatoolStatus: SEATOOL_STATUS.PENDING,
  cmsStatus: "Pending",
  stateStatus: "Under Review",
  raiRequestedDate: "2026-07-01T12:00:00.000Z",
  raiReceivedDate: "2026-08-01T12:00:00.000Z",
  raiWithdrawEnabled: false,
  spaWaiverId: EXTERNAL_ID,
  deleted: false,
} as opensearch.main.Document;

interface PackageOverrides extends Omit<Partial<opensearch.main.Document>, "raiReceivedDate"> {
  raiReceivedDate?: string | null;
}

const basePackageById = (
  overrides: PackageOverrides = {},
): Awaited<ReturnType<typeof os.getItem>> =>
  ({
    found: true,
    _id: PACKAGE_ID,
    _source: { ...packageDocument, ...overrides },
  }) as Awaited<ReturnType<typeof os.getItem>>;

const emptySearch = { hits: { hits: [] } };
const basePackageSearch = (
  overrides: PackageOverrides = {},
): Awaited<ReturnType<typeof os.search>> =>
  ({
    hits: {
      hits: [{ _id: PACKAGE_ID, _source: { ...packageDocument, ...overrides } }],
    },
  }) as Awaited<ReturnType<typeof os.search>>;

const updateItemSpy = vi.spyOn(os, "updateItem");
const createItemSpy = vi.spyOn(os, "createItem");
const bulkUpdateDataSpy = vi.spyOn(os, "bulkUpdateData");
const logErrorSpy = vi.spyOn(sink, "logError").mockImplementation(() => undefined);
const publishSmartIngestErrorSpy = vi
  .spyOn(publishSmartIngestErrorModule, "publishSmartIngestError")
  .mockResolvedValue(undefined);

const testToggleAuthority = (authority: "Medicaid SPA" | "CHIP SPA") => {
  const event = { ...baseEvent, authority };
  const packageById = (overrides: PackageOverrides = {}) =>
    basePackageById({ authority, ...overrides });
  const packageSearch = (overrides: PackageOverrides = {}) =>
    basePackageSearch({ authority, ...overrides });
  const createContext = (
    overrides: Partial<SmartOnemacEventContext> = {},
  ): SmartOnemacEventContext => ({
    event,
    existence: {
      mainById: packageById(),
      mainBySpaWaiverId: packageSearch(),
      changelogById: emptySearch,
    },
    topicPartition: TOPIC_PARTITION,
    kafkaKey: PACKAGE_ID,
    kafkaOffset: 42,
    kafkaTimestamp: TOGGLE_TIMESTAMP,
    ...overrides,
  });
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

  it("enables withdrawal on the existing package without replacing status or origin", async () => {
    await handleMspRaiWithdrawalToggled(createContext());

    expect(updateItemSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({
        raiWithdrawEnabled: true,
        raiId: RAI_ID,
        raiName: event.raiName,
        raiWithdrawnToggleDate: TOGGLE_DATE,
        makoChangedDate: TOGGLE_DATE,
      }),
    );
    const mainUpdates = updateItemSpy.mock.calls[0][3];
    expect(mainUpdates).not.toHaveProperty("origin");
    expect(mainUpdates).not.toHaveProperty("seatoolStatus");
    expect(mainUpdates).not.toHaveProperty("cmsStatus");
    expect(mainUpdates).not.toHaveProperty("stateStatus");
    expect(mainUpdates).not.toHaveProperty("operationType");
    expect(mainUpdates).not.toHaveProperty("authority");
    expect(mainUpdates).not.toHaveProperty("submissionDate");
    expect(mainUpdates).not.toHaveProperty("raiReceivedDate");
    expect(mainUpdates).not.toHaveProperty("raiWithdrawnDate");
    expect(mainUpdates).not.toHaveProperty("secondClock");
    expect(mainUpdates).not.toHaveProperty("locked");
    expect(createItemSpy).not.toHaveBeenCalled();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("writes the existing admin-change shape with the SMART event timestamp", async () => {
    await handleMspRaiWithdrawalToggled(createContext());

    expect(bulkUpdateDataSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-changelog",
      [
        expect.objectContaining({
          id: `${PACKAGE_ID}-smart-rai-toggle-${RAI_ID}-${TOGGLE_TIMESTAMP}-enabled`,
          packageId: PACKAGE_ID,
          event: "toggle-withdraw-rai",
          timestamp: TOGGLE_TIMESTAMP,
          isAdminChange: true,
          raiWithdrawEnabled: true,
          raiId: RAI_ID,
          submitterName: event.createdByName,
          changeMade: "Enabled State package action to withdraw formal RAI response",
        }),
      ],
      { throwOnBulkError: true },
    );
  });

  it("disables withdrawal and records a disable admin change", async () => {
    const disabledEvent = { ...event, raiWithdrawnToggle: false };

    await handleMspRaiWithdrawalToggled(
      createContext({
        event: disabledEvent,
        existence: {
          mainById: packageById({ raiWithdrawEnabled: true }),
          mainBySpaWaiverId: packageSearch({ raiWithdrawEnabled: true }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({ raiWithdrawEnabled: false }),
    );
    expect(bulkUpdateDataSpy.mock.calls[0][2][0]).toEqual(
      expect.objectContaining({
        raiWithdrawEnabled: false,
        changeMade: "Disabled State package action to withdraw formal RAI response",
      }),
    );
  });

  it("falls back to an untouched package ID and backfills spaWaiverId", async () => {
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({ spaWaiverId: undefined }),
          mainBySpaWaiverId: emptySearch,
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({
        spaWaiverId: EXTERNAL_ID,
        raiWithdrawEnabled: true,
      }),
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("falls back to createdAt when raiWithdrawnToggleDate is absent", async () => {
    const eventWithoutToggleDate = { ...event, raiWithdrawnToggleDate: undefined };

    await handleMspRaiWithdrawalToggled(createContext({ event: eventWithoutToggleDate }));

    expect(updateItemSpy.mock.calls[0][3]).toEqual(
      expect.objectContaining({ raiWithdrawnToggleDate: event.createdAt }),
    );
    expect(bulkUpdateDataSpy.mock.calls[0][2][0]).toEqual(
      expect.objectContaining({ timestamp: Date.parse(event.createdAt) }),
    );
  });

  it("publishes validation for an invalid raiWithdrawnToggleDate", async () => {
    const invalidEvent = { ...event, raiWithdrawnToggleDate: "2026-13-40T25:61:61Z" };

    await handleMspRaiWithdrawalToggled(createContext({ event: invalidEvent }));

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION", payload: invalidEvent }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
  });

  it("uses the same admin document ID for an idempotent replay", async () => {
    const context = createContext();

    await handleMspRaiWithdrawalToggled(context);
    await handleMspRaiWithdrawalToggled(context);

    expect(bulkUpdateDataSpy).toHaveBeenCalledTimes(2);
    expect(bulkUpdateDataSpy.mock.calls[0][2][0].id).toBe(bulkUpdateDataSpy.mock.calls[1][2][0].id);
  });

  it("does not reapply an enable replay after OneMAC has reset withdrawal", async () => {
    const reset = {
      raiWithdrawEnabled: false,
      raiId: RAI_ID,
      raiWithdrawnToggleDate: TOGGLE_DATE,
      makoChangedDate: "2026-08-18T17:00:00.000Z",
    };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(reset),
          mainBySpaWaiverId: packageSearch(reset),
          changelogById: {
            hits: {
              hits: [
                {
                  _id: `${PACKAGE_ID}-original-toggle`,
                  _source: {
                    event: "toggle-withdraw-rai",
                    timestamp: TOGGLE_TIMESTAMP,
                    raiId: RAI_ID,
                    raiWithdrawEnabled: true,
                  },
                },
              ],
            },
          },
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it.each(["respond-to-rai", "withdraw-rai"])(
    "repairs a partial toggle write after a later OneMAC %s reset",
    async (stateAction) => {
      const reset = {
        raiWithdrawEnabled: false,
        raiId: RAI_ID,
        raiWithdrawnToggleDate: TOGGLE_DATE,
      };
      await handleMspRaiWithdrawalToggled(
        createContext({
          existence: {
            mainById: packageById(reset),
            mainBySpaWaiverId: packageSearch(reset),
            changelogById: {
              hits: {
                hits: [
                  {
                    _id: `${PACKAGE_ID}-state-action`,
                    _source: { event: stateAction, timestamp: TOGGLE_TIMESTAMP + 1 },
                  },
                ],
              },
            },
          },
        }),
      );
      expect(updateItemSpy).not.toHaveBeenCalled();
      expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
      expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
    },
  );

  it("repairs a missing admin entry without reapplying an already persisted toggle", async () => {
    const stored = {
      raiWithdrawEnabled: true,
      raiId: RAI_ID,
      raiWithdrawnToggleDate: TOGGLE_DATE,
    };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(stored),
          mainBySpaWaiverId: packageSearch(stored),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("records stale activity without regressing the latest package toggle", async () => {
    const newerDate = "2026-08-18T16:11:46.000Z";

    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({
            raiWithdrawEnabled: false,
            raiId: RAI_ID,
            raiWithdrawnToggleDate: newerDate,
          }),
          mainBySpaWaiverId: packageSearch({
            raiWithdrawEnabled: false,
            raiId: RAI_ID,
            raiWithdrawnToggleDate: newerDate,
          }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
  });

  it.each(["respond-to-rai", "withdraw-rai"])(
    "does not apply a first-delivered enable from before a newer OneMAC %s",
    async (stateAction) => {
      const previousToggleDate = new Date(TOGGLE_TIMESTAMP - 3600000).toISOString();
      const actionTimestamp = TOGGLE_TIMESTAMP + 3600000;
      const reset: PackageOverrides = {
        raiWithdrawEnabled: false,
        raiId: RAI_ID,
        raiWithdrawnToggleDate: previousToggleDate,
        raiReceivedDate:
          stateAction === "respond-to-rai" ? new Date(actionTimestamp).toISOString() : null,
      };
      await handleMspRaiWithdrawalToggled(
        createContext({
          existence: {
            mainById: packageById(reset),
            mainBySpaWaiverId: packageSearch(reset),
            changelogById: {
              hits: {
                hits: [
                  {
                    _id: "old-toggle",
                    _source: {
                      event: "toggle-withdraw-rai",
                      timestamp: Date.parse(previousToggleDate),
                      raiId: RAI_ID,
                      raiWithdrawEnabled: true,
                    },
                  },
                  {
                    _id: "newer-state-action",
                    _source: { event: stateAction, timestamp: actionTimestamp },
                  },
                ],
              },
            },
          },
        }),
      );

      expect(updateItemSpy).not.toHaveBeenCalled();
      expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
      expect(bulkUpdateDataSpy.mock.calls[0][2][0]).toMatchObject({
        timestamp: TOGGLE_TIMESTAMP,
        raiWithdrawEnabled: true,
        isAdminChange: true,
      });
      expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
    },
  );

  it.each(["raiReceivedDate", "raiWithdrawnDate"] as const)(
    "uses the current %s timestamp when the response history is unavailable",
    async (field) => {
      const newer: PackageOverrides = {
        raiReceivedDate: null,
        raiWithdrawnDate: null,
        raiWithdrawnToggleDate: undefined,
        [field]: new Date(TOGGLE_TIMESTAMP + 3600000).toISOString(),
      };
      await handleMspRaiWithdrawalToggled(
        createContext({
          existence: {
            mainById: packageById(newer),
            mainBySpaWaiverId: packageSearch(newer),
            changelogById: emptySearch,
          },
        }),
      );
      expect(updateItemSpy).not.toHaveBeenCalled();
      expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
      expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
    },
  );

  it("does not infer event ordering from a date-only response value", async () => {
    const state: PackageOverrides = { raiReceivedDate: "2026-08-18" };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(state),
          mainBySpaWaiverId: packageSearch(state),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).toHaveBeenCalledWith(
      expect.anything(),
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({ raiWithdrawEnabled: true }),
    );
  });

  it("uses the current withdrawal request when its activity has not reached search", async () => {
    const withdrawn: PackageOverrides = {
      seatoolStatus: SEATOOL_STATUS.RAI_RESPONSE_WITHDRAW_REQUESTED,
      locked: true,
      raiReceivedDate: null,
      raiWithdrawnDate: null,
      makoChangedDate: new Date(TOGGLE_TIMESTAMP + 3600000).toISOString(),
    };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(withdrawn),
          mainBySpaWaiverId: packageSearch(withdrawn),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("accepts a same-second enable when SMART's timestamp has no subsecond precision", async () => {
    const state: PackageOverrides = {
      raiReceivedDate: new Date(TOGGLE_TIMESTAMP + 500).toISOString(),
    };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(state),
          mainBySpaWaiverId: packageSearch(state),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).toHaveBeenCalledWith(
      expect.anything(),
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({ raiWithdrawEnabled: true }),
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("orders an enable with a precise timestamp against a newer same-second response", async () => {
    const preciseEvent = {
      ...event,
      raiWithdrawnToggleDate: new Date(TOGGLE_TIMESTAMP + 100).toISOString(),
    };
    const state: PackageOverrides = {
      raiReceivedDate: new Date(TOGGLE_TIMESTAMP + 200).toISOString(),
    };
    await handleMspRaiWithdrawalToggled(
      createContext({
        event: preciseEvent,
        existence: {
          mainById: packageById(state),
          mainBySpaWaiverId: packageSearch(state),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("uses the current GET state when the external-ID search is stale", async () => {
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({
            raiWithdrawEnabled: false,
            raiId: RAI_ID,
            raiWithdrawnToggleDate: "2026-08-19T16:11:46.000Z",
          }),
          mainBySpaWaiverId: packageSearch(),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("does not toggle a package deleted since its external-ID search snapshot", async () => {
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({ deleted: true }),
          mainBySpaWaiverId: packageSearch(),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION" }),
    );
  });

  it("uses optimistic concurrency for a versioned package GET", async () => {
    const versioned = { ...packageById()!, _seq_no: 12, _primary_term: 2 };
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: versioned,
          mainBySpaWaiverId: packageSearch(),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({ raiWithdrawEnabled: true }),
      { ifSeqNo: 12, ifPrimaryTerm: 2 },
    );
  });

  it("preserves a later package activity timestamp when consuming an older toggle", async () => {
    const activityDate = "2026-08-19T16:11:46.000Z";
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({ makoChangedDate: activityDate }),
          mainBySpaWaiverId: packageSearch({ makoChangedDate: activityDate }),
          changelogById: emptySearch,
        },
      }),
    );
    expect(updateItemSpy.mock.calls[0][3]).toMatchObject({
      raiWithdrawEnabled: true,
      makoChangedDate: activityDate,
    });
  });

  it("rejects an authority mismatch without changing the package", async () => {
    const oppositeAuthority = authority === "CHIP SPA" ? "Medicaid SPA" : "CHIP SPA";
    await handleMspRaiWithdrawalToggled(
      createContext({
        event: { ...event, authority: oppositeAuthority },
      }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION" }),
    );
  });

  it("does not regress a newer toggle from the existing OneMAC changelog", async () => {
    const newerTimestamp = Date.parse("2026-08-18T16:11:46.000Z");
    const currentPackage = { raiWithdrawEnabled: true, raiWithdrawnToggleDate: undefined };
    const staleDisableEvent = { ...event, raiWithdrawnToggle: false };

    await handleMspRaiWithdrawalToggled(
      createContext({
        event: staleDisableEvent,
        existence: {
          mainById: packageById(currentPackage),
          mainBySpaWaiverId: packageSearch(currentPackage),
          changelogById: {
            hits: {
              hits: [
                {
                  _id: `${PACKAGE_ID}-${newerTimestamp}`,
                  _source: {
                    id: `${PACKAGE_ID}-${newerTimestamp}`,
                    packageId: PACKAGE_ID,
                    event: "toggle-withdraw-rai",
                    timestamp: newerTimestamp,
                    raiWithdrawEnabled: true,
                  },
                },
              ],
            },
          },
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
  });

  it("allows a later re-enable after OneMAC withdraws and receives another RAI response", async () => {
    const previousToggleDate = "2026-08-17T16:00:00.000Z";
    const previousToggleTimestamp = Date.parse(previousToggleDate);
    const reEnableDate = "2026-08-17T17:00:00.000Z";
    const reEnableEvent = {
      ...event,
      createdAt: reEnableDate,
      raiWithdrawnToggleDate: reEnableDate,
    };
    const resetMainState = {
      raiWithdrawEnabled: false,
      raiId: RAI_ID,
      raiWithdrawnToggleDate: previousToggleDate,
      raiReceivedDate: "2026-08-17T16:45:00.000Z",
    };

    await handleMspRaiWithdrawalToggled(
      createContext({
        event: reEnableEvent,
        existence: {
          mainById: packageById(resetMainState),
          mainBySpaWaiverId: packageSearch(resetMainState),
          changelogById: {
            hits: {
              hits: [
                {
                  _id: `${PACKAGE_ID}-smart-rai-toggle-${previousToggleTimestamp}-enabled`,
                  _source: {
                    id: `${PACKAGE_ID}-smart-rai-toggle-${previousToggleTimestamp}-enabled`,
                    packageId: PACKAGE_ID,
                    event: "toggle-withdraw-rai",
                    timestamp: previousToggleTimestamp,
                    raiWithdrawEnabled: true,
                    raiId: RAI_ID,
                  },
                },
              ],
            },
          },
        },
      }),
    );

    expect(updateItemSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-main",
      PACKAGE_ID,
      expect.objectContaining({
        raiWithdrawEnabled: true,
        raiWithdrawnToggleDate: reEnableDate,
      }),
    );
    expect(bulkUpdateDataSpy).toHaveBeenCalledWith(
      "https://search.example.test",
      "test-changelog",
      [
        expect.objectContaining({
          timestamp: Date.parse(reEnableDate),
          raiWithdrawEnabled: true,
        }),
      ],
      { throwOnBulkError: true },
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("prefers a strictly newer main toggle when its changelog write is missing", async () => {
    const olderTimestamp = Date.parse("2026-08-17T15:00:00.000Z");
    const newerMainDate = "2026-08-18T16:11:46.000Z";
    const staleDisableEvent = { ...event, raiWithdrawnToggle: false };
    const newerMainState = {
      raiWithdrawEnabled: true,
      raiId: RAI_ID,
      raiWithdrawnToggleDate: newerMainDate,
    };

    await handleMspRaiWithdrawalToggled(
      createContext({
        event: staleDisableEvent,
        existence: {
          mainById: packageById(newerMainState),
          mainBySpaWaiverId: packageSearch(newerMainState),
          changelogById: {
            hits: {
              hits: [
                {
                  _id: `${PACKAGE_ID}-${olderTimestamp}`,
                  _source: {
                    id: `${PACKAGE_ID}-${olderTimestamp}`,
                    packageId: PACKAGE_ID,
                    event: "toggle-withdraw-rai",
                    timestamp: olderTimestamp,
                    raiWithdrawEnabled: false,
                    raiId: RAI_ID,
                  },
                },
              ],
            },
          },
        },
      }),
    );

    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("rejects a conflicting toggle at the same timestamp", async () => {
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById({
            raiWithdrawEnabled: false,
            raiId: RAI_ID,
            raiWithdrawnToggleDate: TOGGLE_DATE,
          }),
          mainBySpaWaiverId: packageSearch({
            raiWithdrawEnabled: false,
            raiId: RAI_ID,
            raiWithdrawnToggleDate: TOGGLE_DATE,
          }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION", payload: event }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
  });

  it.each([
    ["a missing package", undefined, emptySearch],
    [
      "a hidden SMART reservation",
      packageById({ origin: "SMART", smartRecordType: SMART_RECORD_TYPE.RESERVATION }),
      packageSearch({ origin: "SMART", smartRecordType: SMART_RECORD_TYPE.RESERVATION }),
    ],
    ["a deleted package", packageById({ deleted: true }), packageSearch({ deleted: true })],
  ])("publishes validation for %s instead of creating a package", async (_, mainById, search) => {
    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById,
          mainBySpaWaiverId: search,
          changelogById: emptySearch,
        },
      }),
    );

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION" }),
    );
    expect(logErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ type: sink.ErrorType.VALIDATION }),
    );
    expect(createItemSpy).not.toHaveBeenCalled();
    expect(updateItemSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
  });

  it("rejects another package that owns spaWaiverId", async () => {
    const conflictingSearch = {
      hits: {
        hits: [
          {
            _id: "AL-26-9999",
            _source: { ...packageDocument, id: "AL-26-9999" },
          },
        ],
      },
    };

    await handleMspRaiWithdrawalToggled(
      createContext({
        existence: {
          mainById: packageById(),
          mainBySpaWaiverId: conflictingSearch,
          changelogById: emptySearch,
        },
      }),
    );

    expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "VALIDATION" }),
    );
    expect(updateItemSpy).not.toHaveBeenCalled();
  });

  it.each(["raiId", "raiName", "raiWithdrawnToggle"])(
    "publishes validation when %s is missing",
    async (field) => {
      const invalidEvent = { ...event } as Record<string, unknown>;
      delete invalidEvent[field];

      await handleMspRaiWithdrawalToggled(
        createContext({ event: invalidEvent as SmartOnemacEvent }),
      );

      expect(publishSmartIngestErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ errorCode: "VALIDATION", payload: invalidEvent }),
      );
      expect(updateItemSpy).not.toHaveBeenCalled();
      expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
    },
  );

  it("supports CHIP SPA packages", async () => {
    const chipEvent = { ...event, authority: "CHIP SPA" };

    await handleMspRaiWithdrawalToggled(
      createContext({
        event: chipEvent,
        existence: {
          mainById: packageById({ authority: "CHIP SPA" }),
          mainBySpaWaiverId: packageSearch({ authority: "CHIP SPA" }),
          changelogById: emptySearch,
        },
      }),
    );

    expect(updateItemSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.stringMatching(/main$/),
      PACKAGE_ID,
      expect.objectContaining({ raiWithdrawEnabled: true }),
    );
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });

  it("rethrows OpenSearch failures so Kafka can retry", async () => {
    const outage = new Error("OpenSearch unavailable");
    updateItemSpy.mockRejectedValueOnce(outage);

    await expect(handleMspRaiWithdrawalToggled(createContext())).rejects.toThrow(outage);

    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
    expect(bulkUpdateDataSpy).not.toHaveBeenCalled();
  });

  it("rethrows changelog failures so a Kafka retry can repair the partial write", async () => {
    const outage = new Error("OpenSearch changelog unavailable");
    bulkUpdateDataSpy.mockRejectedValueOnce(outage);

    await expect(handleMspRaiWithdrawalToggled(createContext())).rejects.toThrow(outage);

    expect(updateItemSpy).toHaveBeenCalledOnce();
    expect(publishSmartIngestErrorSpy).not.toHaveBeenCalled();
  });
};

describe.each(["Medicaid SPA", "CHIP SPA"] as const)(
  "handleMspRaiWithdrawalToggled for %s",
  testToggleAuthority,
);
