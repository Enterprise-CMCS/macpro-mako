import { Context } from "aws-lambda";
import * as os from "libs/opensearch-lib";
import * as sink from "libs/sink-lib";
import { TEST_STATE_SUBMITTER_USER } from "mocks";
import { convertObjToBase64, createKafkaEvent, createKafkaRecord } from "mocks/helpers/kafka.utils";
import { Action, opensearch } from "shared-types";
import { formatNinetyDaysDate, getAvailableActions } from "shared-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handler } from "../sinkSmart";
import * as errors from "./publishSmartIngestError";

const ID = "OH-26-1112-CHIP";
const EXTERNAL_ID = "chip-lifecycle-smart-record";
const TOPIC = "aws.mulesoft.onemac.events";
const SUBMITTED_AT = "2026-11-01T18:00:00.000Z";
const file = {
  filename: "test.pdf",
  title: "Test document",
  bucket: "test-attachments",
  key: "test.pdf",
  uploadDate: Date.parse(SUBMITTED_AT),
};
const attachment = { files: [file], label: "Test document" };
type StateAction =
  | "new-chip-submission"
  | "new-chip-details-submission"
  | "upload-subsequent-documents"
  | "respond-to-rai"
  | "withdraw-rai"
  | "withdraw-package";

let document: opensearch.main.Document;
let history: Record<string, unknown>[];
let version: number;

const applyStateAction = (
  event: StateAction,
  timestamp: string,
  fields: Record<string, unknown> = {},
) => {
  const payload = {
    id: ID,
    event,
    authority: "CHIP SPA",
    origin: "mako",
    timestamp: Date.parse(timestamp),
    submitterName: "Example State User",
    submitterEmail: "state@example.com",
    additionalInformation: "State package action",
    ...fields,
  };
  const projection = opensearch.main.transforms[event].transform().parse(payload);
  document = { ...document, ...projection } as opensearch.main.Document;
  version++;
  history.push(opensearch.changelog.transforms[event].transform(history.length + 1).parse(payload));
};

const consumeSmart = async (
  status: string,
  changedAt: string,
  fields: Record<string, unknown> = {},
) => {
  const payload = {
    id: ID,
    spaWaiverId: EXTERNAL_ID,
    correlationId: `chip-status-${changedAt}`,
    origin: "SMART",
    authority: "CHIP SPA",
    operationType: "MSP_STATUS_UPDATED",
    status,
    createdAt: changedAt,
    statusChangedAt: changedAt,
    statusDate: changedAt.slice(0, 10),
    rai: { formalRaiRequested: false, raiRequestedDate: null },
    ...fields,
  };
  const record = createKafkaRecord({
    topic: TOPIC,
    key: Buffer.from(ID).toString("base64"),
    value: convertObjToBase64(payload),
  });
  await handler(createKafkaEvent({ [`${TOPIC}-0`]: [record] }), {} as Context, vi.fn());
};

const actions = () => getAvailableActions(TEST_STATE_SUBMITTER_USER, document);
const getSpy = vi.spyOn(os, "getItem");
const searchSpy = vi.spyOn(os, "search");
const updateSpy = vi.spyOn(os, "updateItem");
const createSpy = vi.spyOn(os, "createItem");
const bulkSpy = vi.spyOn(os, "bulkUpdateData");
const errorSpy = vi.spyOn(errors, "publishSmartIngestError");
vi.spyOn(sink, "logError").mockImplementation(() => undefined);

describe("CHIP lifecycle through SMART consumption and OneMAC action projections", () => {
  beforeEach(() => {
    vi.stubEnv("osDomain", "https://search.example.test");
    vi.stubEnv("indexNamespace", "test-");
    document = {} as opensearch.main.Document;
    history = [];
    version = 0;
    getSpy.mockReset().mockImplementation(async () => {
      return {
        found: true,
        _id: ID,
        _source: { ...document },
        _seq_no: version,
        _primary_term: 1,
      } as Awaited<ReturnType<typeof os.getItem>>;
    });
    searchSpy.mockReset().mockImplementation(async (_domain, index) => {
      return {
        hits: {
          hits: index.endsWith("changelog")
            ? history.map((entry) => ({ _id: entry.id, _source: entry }))
            : document.spaWaiverId === EXTERNAL_ID
              ? [{ _id: ID, _source: { ...document } }]
              : [],
        },
      } as Awaited<ReturnType<typeof os.search>>;
    });
    updateSpy.mockReset().mockImplementation(async (_domain, _index, id, updates, options) => {
      expect(id).toBe(ID);
      if (options && options.ifSeqNo !== version)
        throw new Error("version_conflict_engine_exception");
      document = { ...document, ...updates };
      version++;
    });
    createSpy.mockReset().mockResolvedValue({ created: true });
    bulkSpy.mockReset().mockImplementation(async (_domain, _index, entries) => {
      for (const entry of entries) {
        const existing = history.findIndex((stored) => stored.id === entry.id);
        if (existing >= 0) history[existing] = entry;
        else history.push(entry);
      }
    });
    errorSpy.mockReset().mockResolvedValue(undefined);
    applyStateAction("new-chip-details-submission", SUBMITTED_AT, {
      proposedEffectiveDate: Date.parse("2027-01-01T00:00:00.000Z"),
      attachments: {
        chipEligibility: attachment,
        coverLetter: attachment,
        currentStatePlan: {},
        amendedLanguage: {},
        budgetDocuments: {},
        publicNotice: {},
        tribalConsultation: {},
        other: {},
      },
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  it.each([
    { newer: "status", first: "status" },
    { newer: "status", first: "administrative" },
    { newer: "administrative", first: "status" },
    { newer: "administrative", first: "administrative" },
    { newer: "same timestamp", first: "status" },
    { newer: "same timestamp", first: "administrative" },
  ])(
    "keeps the correct CHIP details with $newer newer and $first arriving first",
    async ({ newer, first }) => {
      const snapshots = ["status", "administrative"].map((kind) => ({
        kind,
        changedAt:
          newer === "same timestamp" || kind === newer
            ? "2026-11-03T18:00:00.000Z"
            : "2026-11-02T18:00:00.000Z",
      }));
      if (first === "administrative") snapshots.reverse();
      for (const { kind, changedAt } of snapshots) {
        await consumeSmart("Pending - First Clock", changedAt, {
          operationType:
            kind === "status" ? "MSP_STATUS_UPDATED" : "MSP_ADMINISTRATIVE_FIELD_UPDATED",
          initialSubmissionDate: "2026-11-01",
          state: "Ohio",
          subject: `${kind} subject`,
          description: `${kind} description`,
          typeSelections: [
            {
              typeSelectionId: `${kind}-selection`,
              type: `${kind} type`,
              subType: `${kind} subtype`,
              isTypeActive: true,
              isSubTypeActive: true,
            },
          ],
        });
      }
      const winner = newer === "same timestamp" ? "administrative" : newer;
      expect(document).toMatchObject({
        origin: "OneMAC",
        stateStatus: "Under Review",
        subject: `${winner} subject`,
        description: `${winner} description`,
        types: [{ SPA_TYPE_ID: expect.any(Number), SPA_TYPE_NAME: `${winner} type` }],
        subTypes: [{ TYPE_ID: expect.any(Number), TYPE_NAME: `${winner} subtype` }],
        submissionDate: SUBMITTED_AT,
      });
      expect(errorSpy).not.toHaveBeenCalled();
      expect(history).toHaveLength(1);
    },
  );

  it("preserves omitted CHIP fields and supports explicit clears from status snapshots", async () => {
    await consumeSmart("Pending - First Clock", "2026-11-02T18:00:00.000Z", {
      subject: "Original subject",
      description: "Original description",
      typeSelections: [
        {
          typeSelectionId: "eligibility-selection",
          type: "Eligibility",
          subType: "MAGI",
          isTypeActive: true,
          isSubTypeActive: true,
        },
      ],
    });
    const existingTypes = document.types;
    await consumeSmart("Pending - Second Clock", "2026-11-03T18:00:00.000Z", {
      subject: "New subject",
      typeSelections: null,
    });
    expect(document).toMatchObject({ subject: "New subject", description: "Original description" });
    expect(document.types).toEqual(existingTypes);

    // An older correction can still update fields omitted by the newer status.
    await consumeSmart("Pending - Second Clock", "2026-11-02T19:00:00.000Z", {
      operationType: "MSP_ADMINISTRATIVE_FIELD_UPDATED",
      initialSubmissionDate: "2026-11-01",
      state: "Ohio",
      subject: "Older subject",
      description: "Corrected description",
    });
    expect(document).toMatchObject({
      subject: "New subject",
      description: "Corrected description",
    });

    await consumeSmart("Pending - Second Clock", "2026-11-04T18:00:00.000Z", {
      subject: null,
      description: null,
      typeSelections: [],
    });
    expect(document).toMatchObject({ subject: null, description: null, types: [], subTypes: [] });
    const afterClear = { ...document };
    await consumeSmart("Pending - First Clock", "2026-11-02T18:00:00.000Z", {
      subject: "Original subject",
    });
    expect(document).toEqual(afterClear);
    expect(document.makoChangedDate).toBe("2026-11-02T19:00:00.000Z");
    expect(document.submissionDate).toBe(SUBMITTED_AT);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(history).toHaveLength(1);
  });

  it.each(["Pending - First Clock", "Pending"])(
    "moves from Submitted through intake to %s while preserving the State's latest activity",
    async (reviewStatus) => {
      expect(document).toMatchObject({
        authority: "CHIP SPA",
        origin: "OneMAC",
        stateStatus: "Submitted",
        cmsStatus: "Submitted - Intake Needed",
        submissionDate: SUBMITTED_AT,
      });
      await consumeSmart("Intake Needed", "2026-11-01T18:01:00.000Z");
      expect(document.spaWaiverId).toBe(EXTERNAL_ID);
      expect(document.stateStatus).toBe("Submitted");
      await consumeSmart(reviewStatus, "2026-11-02T18:00:00.000Z");
      expect(document).toMatchObject({
        stateStatus: "Under Review",
        cmsStatus: "Pending",
        secondClock: false,
        locked: false,
        initialIntakeNeeded: false,
      });
      expect(actions()).toEqual([Action.UPLOAD_SUBSEQUENT_DOCUMENTS, Action.WITHDRAW_PACKAGE]);
      expect(document.makoChangedDate).toBe(SUBMITTED_AT);

      applyStateAction("upload-subsequent-documents", "2026-11-02T18:10:00.000Z", {
        attachments: { other: attachment },
      });
      expect(document.makoChangedDate).toBe("2026-11-02T18:10:00.000Z");
      expect(history.map((entry) => entry.event)).toEqual([
        "new-chip-details-submission",
        "upload-subsequent-documents",
      ]);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(createSpy).not.toHaveBeenCalled();
    },
  );

  it.each([
    { reviewStatus: "Pending - Second Clock", toggleOrder: "before" },
    { reviewStatus: "Pending - Second Clock", toggleOrder: "after" },
    { reviewStatus: "Pending", toggleOrder: "before" },
    { reviewStatus: "Pending", toggleOrder: "after" },
  ])(
    "supports the RAI lifecycle with the toggle $toggleOrder the $reviewStatus status update",
    async ({ reviewStatus, toggleOrder }) => {
      const originalDeadline = formatNinetyDaysDate(Date.parse(document.submissionDate));
      await consumeSmart("Pending - First Clock", "2026-11-02T18:00:00.000Z");
      await consumeSmart("Pending RAI", "2026-11-03T18:00:00.000Z", {
        rai: {
          formalRaiRequested: true,
          raiRequestedDate: "2026-11-03",
          raiResponseReceivedDate: "2026-10-01",
          raiResponseWithdrawnDate: "2026-10-02",
        },
      });
      expect(document).toMatchObject({
        stateStatus: "RAI Issued",
        raiReceivedDate: null,
        raiWithdrawnDate: null,
        secondClock: false,
      });
      expect(actions()).toEqual([Action.RESPOND_TO_RAI, Action.WITHDRAW_PACKAGE]);

      // A legacy withdrawn date must not survive a newly submitted response.
      document.raiWithdrawnDate = "2026-11-03T18:30:00.000Z";
      applyStateAction("respond-to-rai", "2026-11-03T19:00:00.000Z", {
        attachments: {
          revisedAmendedStatePlanLanguage: attachment,
          officialRAIResponse: attachment,
          budgetDocuments: {},
          publicNotice: {},
          tribalConsultation: {},
          other: {},
        },
      });
      expect(document).toMatchObject({
        stateStatus: "Submitted",
        raiReceivedDate: "2026-11-03T19:00:00.000Z",
        raiWithdrawnDate: null,
        locked: true,
        raiWithdrawEnabled: false,
      });

      const enableToggle = (changedAt = "2026-11-03T20:01:00.000Z") =>
        consumeSmart(reviewStatus, changedAt, {
          operationType: "MSP_RAI_WITHDRAWAL_TOGGLED",
          raiId: "chip-rai-1",
          raiName: `${ID}-RAI-1`,
          raiWithdrawnToggle: true,
          raiWithdrawnToggleDate: changedAt,
        });
      const secondClock = () =>
        consumeSmart(reviewStatus, "2026-11-03T20:00:00.000Z", {
          rai: {
            formalRaiRequested: true,
            raiRequestedDate: "2026-11-03",
            raiResponseReceivedDate: null,
            raiResponseWithdrawnDate: null,
          },
        });
      if (toggleOrder === "before") {
        await enableToggle();
        await secondClock();
      } else {
        await secondClock();
        await enableToggle();
      }
      expect(document).toMatchObject({
        stateStatus: "Under Review",
        secondClock: true,
        raiWithdrawEnabled: true,
        raiReceivedDate: "2026-11-03T19:00:00.000Z",
        locked: false,
        initialIntakeNeeded: false,
      });
      expect(actions()).toEqual([
        Action.UPLOAD_SUBSEQUENT_DOCUMENTS,
        Action.WITHDRAW_RAI,
        Action.WITHDRAW_PACKAGE,
      ]);

      await consumeSmart(reviewStatus, "2026-11-03T20:02:00.000Z", {
        operationType: "MSP_RAI_WITHDRAWAL_TOGGLED",
        raiId: "chip-rai-1",
        raiName: `${ID}-RAI-1`,
        raiWithdrawnToggle: false,
        raiWithdrawnToggleDate: "2026-11-03T20:02:00.000Z",
      });
      expect(document.stateStatus).toBe("Under Review");
      expect(actions()).toEqual([Action.UPLOAD_SUBSEQUENT_DOCUMENTS, Action.WITHDRAW_PACKAGE]);
      const activeToggleDate = "2026-11-03T20:03:00.000Z";
      await enableToggle(activeToggleDate);
      expect(actions()).toContain(Action.WITHDRAW_RAI);

      applyStateAction("withdraw-rai", "2026-11-03T21:00:00.000Z", {
        attachments: { supportingDocumentation: {} },
      });
      expect(document).toMatchObject({
        stateStatus: "Formal RAI Response - Withdrawal Requested",
        raiWithdrawEnabled: false,
        secondClock: false,
        locked: true,
      });
      expect(actions()).toEqual([]);

      const afterWithdrawal = { ...document };
      // A duplicate status snapshot must not undo the newer State request.
      await secondClock();
      expect(document).toEqual(afterWithdrawal);
      await enableToggle(activeToggleDate);
      expect(document).toEqual(afterWithdrawal);

      // This older enable was never consumed before the State withdrew.
      await enableToggle("2026-11-03T20:04:00.000Z");
      expect(document).toEqual(afterWithdrawal);

      // SMART approves the withdrawal by returning to the prior RAI workflow.
      await consumeSmart("Pending RAI", "2026-11-04T17:00:00.000Z", {
        rai: { formalRaiRequested: true, raiRequestedDate: "2026-11-03" },
      });
      expect(actions()).toEqual([Action.RESPOND_TO_RAI, Action.WITHDRAW_PACKAGE]);
      applyStateAction("respond-to-rai", "2026-11-04T18:00:00.000Z", {
        attachments: {
          revisedAmendedStatePlanLanguage: attachment,
          officialRAIResponse: attachment,
          budgetDocuments: {},
          publicNotice: {},
          tribalConsultation: {},
          other: {},
        },
      });
      expect(document.raiReceivedDate).toBe("2026-11-04T18:00:00.000Z");
      await consumeSmart(reviewStatus, "2026-11-04T19:00:00.000Z");

      const afterResubmission = { ...document };
      // An older review status must preserve the newer response and clock.
      await secondClock();
      expect(document).toEqual(afterResubmission);
      await enableToggle(activeToggleDate);
      expect(document).toEqual(afterResubmission);
      expect(actions()).not.toContain(Action.WITHDRAW_RAI);
      // First delivery must also respect the newer State response, even though
      // this event is newer than the last previously applied toggle.
      await enableToggle("2026-11-04T17:59:00.000Z");
      expect(document).toEqual(afterResubmission);
      expect(actions()).not.toContain(Action.WITHDRAW_RAI);
      await enableToggle("2026-11-04T19:01:00.000Z");
      expect(document.raiWithdrawEnabled).toBe(true);
      expect(actions()).toContain(Action.WITHDRAW_RAI);

      await consumeSmart("Pending RAI", "2026-11-05T17:00:00.000Z", {
        rai: { formalRaiRequested: true, raiRequestedDate: "2026-11-05" },
      });
      expect(document).toMatchObject({
        stateStatus: "RAI Issued",
        raiReceivedDate: null,
        raiWithdrawnDate: null,
        raiWithdrawEnabled: false,
        submissionDate: SUBMITTED_AT,
      });
      expect(actions()).toEqual([Action.RESPOND_TO_RAI, Action.WITHDRAW_PACKAGE]);
      expect(formatNinetyDaysDate(Date.parse(document.submissionDate))).toBe(originalDeadline);
      expect(document.origin).toBe("OneMAC");
      expect(history.filter((entry) => !entry.isAdminChange).map((entry) => entry.event)).toEqual([
        "new-chip-details-submission",
        "respond-to-rai",
        "withdraw-rai",
        "respond-to-rai",
      ]);
      expect(history.filter((entry) => entry.isAdminChange).map((entry) => entry.event)).toEqual([
        "toggle-withdraw-rai",
        "toggle-withdraw-rai",
        "toggle-withdraw-rai",
        "toggle-withdraw-rai",
        "toggle-withdraw-rai",
        "toggle-withdraw-rai",
      ]);
      expect(errorSpy).not.toHaveBeenCalled();
    },
  );

  it("preserves a submitted State response when the same issued-RAI Kafka event is replayed", async () => {
    const fields = { rai: { formalRaiRequested: true, raiRequestedDate: "2026-11-03" } };
    await consumeSmart("Pending RAI", "2026-11-03T18:00:00.000Z", fields);
    applyStateAction("respond-to-rai", "2026-11-03T19:00:00.000Z", {
      attachments: {
        revisedAmendedStatePlanLanguage: attachment,
        officialRAIResponse: attachment,
        budgetDocuments: {},
        publicNotice: {},
        tribalConsultation: {},
        other: {},
      },
    });
    const afterResponse = { ...document };
    await consumeSmart("Pending RAI", "2026-11-03T18:00:00.000Z", fields);
    expect(document).toEqual(afterResponse);
    expect(history).toHaveLength(2);
  });

  it("moves a State package withdrawal request to Package Withdrawn with the final business date", async () => {
    await consumeSmart("Pending - First Clock", "2026-11-02T18:00:00.000Z");
    applyStateAction("withdraw-package", "2026-11-02T19:00:00.000Z", {
      attachments: { officialWithdrawalLetter: attachment },
    });
    expect(document.stateStatus).toBe("Withdrawal Requested");
    expect(actions()).toEqual([]);
    await consumeSmart("Withdrawn", "2026-11-03T17:00:00.000Z");
    expect(document).toMatchObject({
      stateStatus: "Package Withdrawn",
      cmsStatus: "Package Withdrawn",
      finalDispositionDate: "2026-11-03T05:00:00.000Z",
      raiWithdrawEnabled: false,
      submissionDate: SUBMITTED_AT,
      makoChangedDate: "2026-11-02T19:00:00.000Z",
    });
    expect(actions()).toEqual([]);
    expect(history.map((entry) => entry.event)).toEqual([
      "new-chip-details-submission",
      "withdraw-package",
    ]);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
