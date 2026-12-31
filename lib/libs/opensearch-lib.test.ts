import {
  errorUpdateFieldMappingHandler,
  OPENSEARCH_DOMAIN,
  OPENSEARCH_INDEX_NAMESPACE,
} from "mocks";
import { mockedServiceServer as mockedServer } from "mocks/server";
import { finalDispositionStatuses, SEATOOL_STATUS } from "shared-types";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assertBulkUpdateSucceeded,
  decodeUtf8,
  getAwsSdkLogger,
  updateFieldMapping,
} from "./opensearch-lib";

const OPENSEARCH_INDEX = `${OPENSEARCH_INDEX_NAMESPACE}main`;

afterEach(() => {
  vi.doUnmock("@aws-sdk/credential-provider-node");
  vi.doUnmock("@opensearch-project/opensearch");
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function importWithMockedClient(mockedClient: {
  get?: ReturnType<typeof vi.fn>;
  search?: ReturnType<typeof vi.fn>;
  create?: ReturnType<typeof vi.fn>;
  update?: ReturnType<typeof vi.fn>;
  bulk?: ReturnType<typeof vi.fn>;
}) {
  vi.doMock("@aws-sdk/credential-provider-node", () => ({
    defaultProvider: () => async () => ({
      accessKeyId: "test-access-key",
      secretAccessKey: "test-secret-key", // pragma: allowlist secret
      sessionToken: "test-session-token",
    }),
  }));

  vi.doMock("@opensearch-project/opensearch", () => ({
    Client: class MockClient {
      constructor() {
        return mockedClient;
      }
    },
    Connection: class MockConnection {},
    errors: {
      ResponseError: class ResponseError extends Error {
        statusCode?: number;
        meta?: { statusCode?: number };

        constructor(message = "Response Error") {
          super(message);
          this.name = "Response Error";
        }
      },
    },
  }));

  return await import("./opensearch-lib");
}

describe("opensearch-lib tests", () => {
  describe("getAwsSdkLogger tests", () => {
    it("returns the global logger when it has the AWS logger methods", () => {
      const logger = {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
      };
      vi.stubGlobal("logger", logger);

      expect(getAwsSdkLogger()).toBe(logger);
    });

    it("falls back to console when the global logger is incomplete", () => {
      vi.stubGlobal("logger", {
        debug: vi.fn(),
        info: vi.fn(),
      });

      expect(getAwsSdkLogger()).toBe(console);
    });
  });

  describe("updateFieldMapping tests", () => {
    it("should handle a server error when updating a field mapping", async () => {
      mockedServer.use(errorUpdateFieldMappingHandler);

      await expect(() =>
        updateFieldMapping(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, {
          throw: "error",
        }),
      ).rejects.toThrowError("Response Error");
    });
  });

  describe("bulkUpdateData tests", () => {
    it("preserves SMART contacts and derives intake from the merged record during a SEA Tool upsert", async () => {
      const bulk = vi.fn().mockResolvedValue({ body: { errors: false } });
      const module = await importWithMockedClient({ bulk });
      const document = {
        id: "MD-0123.R00.00",
        leadAnalystName: undefined,
        leadAnalystEmail: "cpoc@example.test",
        leadAnalystOfficerId: 67890,
        reviewTeam: [{ name: "SEA Tool SRT", email: "srt@example.test" }],
        subject: "Updated title",
        seatoolStatus: SEATOOL_STATUS.PENDING,
        initialIntakeNeeded: true,
      };

      await module.bulkUpdateData(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, [document], {
        preserveSmartAssignments: true,
      });

      expect(bulk).toHaveBeenCalledWith({
        refresh: true,
        body: [
          { update: { _index: OPENSEARCH_INDEX, _id: document.id, retry_on_conflict: 3 } },
          {
            script: {
              lang: "painless",
              source: expect.stringContaining("ctx._source.smartAssignmentChangedAt != null"),
              params: {
                record: document,
                assignmentFields: [
                  "leadAnalystName",
                  "leadAnalystEmail",
                  "leadAnalystOfficerId",
                  "reviewTeam",
                ],
                finalDispositionStatuses,
              },
            },
            upsert: document,
          },
        ],
      });
      const { source } = bulk.mock.calls[0][0].body[1].script;
      expect(source).toContain("def leadAnalystName = ctx._source.leadAnalystName");
      expect(source).toContain("ctx._source.initialIntakeNeeded = (leadAnalystName == null");
      expect(source).toContain(
        "!params.finalDispositionStatuses.contains(ctx._source.seatoolStatus)",
      );
    });

    it("throws on bulk item errors when requested by a retryable consumer", () => {
      expect(() =>
        assertBulkUpdateSucceeded(
          { errors: true },
          {
            throwOnBulkError: true,
          },
        ),
      ).toThrow("OpenSearch bulk update completed with item errors");
    });

    it("retains the existing log-and-continue behavior by default", () => {
      expect(() => assertBulkUpdateSucceeded({ errors: true })).not.toThrow();
    });
  });

  describe("decodeUtf8 tests", () => {
    it("should handle decoding an invalid string", () => {
      vi.stubGlobal("decodeURIComponent", () => {
        throw new Error("Bad format");
      });

      const value = "test%20value%%";
      const decoded = decodeUtf8(value);
      expect(decoded).toEqual(value);
    });

    it("should handle cyclic objects without overflowing the call stack", () => {
      const value: Record<string, unknown> = {
        name: "test",
      };
      value.self = value;

      const decoded = decodeUtf8(value);

      expect(decoded).toMatchObject({
        name: "test",
      });
      expect(decoded.self).toBe(decoded);
    });
  });

  describe("response body decoding tests", () => {
    it("should return a decoded search body even when response meta is cyclic", async () => {
      const meta: Record<string, unknown> = {};
      meta.self = meta;
      const body = {
        aggregations: {
          values: {
            buckets: [{ key: { packageId: "MD-20-5758" } }],
          },
        },
      };
      const searchMock = vi.fn().mockResolvedValue({
        body,
        meta,
      });
      const module = await importWithMockedClient({ search: searchMock });

      const response = await module.search(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, {
        size: 0,
      });

      expect(searchMock).toHaveBeenCalledTimes(1);
      expect(response).toEqual(body);
    });

    it("should pass comma-separated multi-index searches through to OpenSearch", async () => {
      const body = {
        hits: {
          hits: [],
        },
      };
      const searchMock = vi.fn().mockResolvedValue({ body });
      const module = await importWithMockedClient({ search: searchMock });
      const multiIndex = `${OPENSEARCH_INDEX},${OPENSEARCH_INDEX_NAMESPACE}draftmain` as Parameters<
        typeof module.search
      >[1];
      const query = { size: 0 };

      const response = await module.search(OPENSEARCH_DOMAIN, multiIndex, query);

      expect(searchMock).toHaveBeenCalledWith({
        index: multiIndex,
        body: query,
      });
      expect(response).toEqual(body);
    });

    it("should return a decoded item even when get response meta is cyclic", async () => {
      const meta: Record<string, unknown> = {};
      meta.self = meta;
      const body = {
        _id: "package-id",
        _source: {
          packageId: "MD-20-5758",
        },
        found: true,
      };
      const getMock = vi.fn().mockResolvedValue({
        body,
        meta,
      });
      const module = await importWithMockedClient({ get: getMock });

      const response = await module.getItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, "package-id");

      expect(getMock).toHaveBeenCalledTimes(1);
      expect(response).toEqual(body);
    });

    it("should return a decoded item for getItemAndThrowAllErrors even when response meta is cyclic", async () => {
      const meta: Record<string, unknown> = {};
      meta.self = meta;
      const body = {
        _id: "package-id",
        _source: {
          packageId: "MD-20-5758",
        },
        found: true,
      };
      const getMock = vi.fn().mockResolvedValue({
        body,
        meta,
      });
      const module = await importWithMockedClient({ get: getMock });

      const response = await module.getItemAndThrowAllErrors(
        OPENSEARCH_DOMAIN,
        OPENSEARCH_INDEX,
        "package-id",
      );

      expect(getMock).toHaveBeenCalledTimes(1);
      expect(response).toEqual(body);
    });
  });

  describe("createItem tests", () => {
    const document = { id: "AL-26-0817-0001", origin: "SMART" };

    it("creates with op_type create and reports created", async () => {
      const createMock = vi.fn().mockResolvedValue({
        body: { result: "created" },
      });
      const module = await importWithMockedClient({ create: createMock });

      await expect(
        module.createItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, document),
      ).resolves.toEqual({ created: true });
      expect(createMock).toHaveBeenCalledWith({
        index: OPENSEARCH_INDEX,
        id: document.id,
        body: document,
        refresh: true,
      });
    });

    it("treats a 409 version conflict as a non-mutating collision", async () => {
      const createMock = vi.fn().mockRejectedValue({
        statusCode: 409,
        meta: { body: { error: { type: "version_conflict_engine_exception" } } },
      });
      const module = await importWithMockedClient({ create: createMock });

      await expect(
        module.createItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, document),
      ).resolves.toEqual({ created: false, reason: "version_conflict" });
    });

    it("rethrows non-conflict create failures", async () => {
      const createMock = vi
        .fn()
        .mockRejectedValue(Object.assign(new Error("OpenSearch down"), { statusCode: 500 }));
      const module = await importWithMockedClient({ create: createMock });

      await expect(
        module.createItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, document),
      ).rejects.toThrow("OpenSearch down");
    });
  });

  describe("updateItem tests", () => {
    it("partial-updates only the supplied fields", async () => {
      const updateMock = vi.fn().mockResolvedValue({ body: { result: "updated" } });
      const module = await importWithMockedClient({ update: updateMock });
      const fields = {
        correlationId: "fb6c75a4-c545-4f81-bb7b-a2e8609c978f",
        spaWaiverId: "a0ncp000006Wdh7AAC",
      };

      await module.updateItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, "AL-26-0817-0001", fields);

      expect(updateMock).toHaveBeenCalledWith({
        index: OPENSEARCH_INDEX,
        id: "AL-26-0817-0001",
        body: { doc: fields },
        refresh: true,
      });
    });

    it("rethrows update failures", async () => {
      const updateMock = vi.fn().mockRejectedValue(new Error("OpenSearch down"));
      const module = await importWithMockedClient({ update: updateMock });

      await expect(
        module.updateItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, "AL-26-0817-0001", {
          correlationId: "id",
        }),
      ).rejects.toThrow("OpenSearch down");
    });

    it("supports optimistic concurrency controls", async () => {
      vi.resetModules();
      const updateMock = vi.fn().mockResolvedValue({ body: { result: "updated" } });
      const module = await importWithMockedClient({ update: updateMock });
      const fields = { smartAssignmentChangedAt: "2026-09-11T02:59:31.000Z" };

      await module.updateItem(OPENSEARCH_DOMAIN, OPENSEARCH_INDEX, "AL-26-0817-0001", fields, {
        ifSeqNo: 12,
        ifPrimaryTerm: 3,
      });

      expect(updateMock).toHaveBeenCalledWith({
        index: OPENSEARCH_INDEX,
        id: "AL-26-0817-0001",
        body: { doc: fields },
        refresh: true,
        if_seq_no: 12,
        if_primary_term: 3,
      });
    });
  });
});
