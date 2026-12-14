import { KafkaEvent } from "shared-types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getClient } from "../libs/opensearch-lib";
import { SOURCES } from "./macpro-appian-report/model";
import { handler } from "./sinkMacproComparison";

vi.mock("../libs/opensearch-lib", () => ({ getClient: vi.fn() }));
const create = vi.fn();
const bulk = vi.fn();

function event(count = 2): KafkaEvent {
  return {
    eventSource: "SelfManagedKafka",
    bootstrapServers: "broker:9094",
    records: {
      "seatool-0": Array.from({ length: count }, (_, offset) => ({
        topic: SOURCES.seatool.topic,
        partition: 0,
        offset,
        timestamp: 0,
        timestampType: "CREATE_TIME",
        headers: [],
        key: Buffer.from(JSON.stringify(`MD-26-000${offset}`)).toString("base64"),
        value: Buffer.from('{"STATE_PLAN":{}}').toString("base64"),
      })),
    },
  };
}

beforeEach(() => {
  vi.stubEnv("STAGE_NAME", "main");
  vi.mocked(getClient).mockResolvedValue({
    indices: { create },
    bulk,
  } as unknown as Awaited<ReturnType<typeof getClient>>);
  create.mockReset().mockResolvedValue({ statusCode: 200, body: {} });
  bulk.mockReset().mockResolvedValue({
    statusCode: 200,
    body: { errors: false, items: [{ index: { status: 201 } }, { index: { status: 201 } }] },
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("isolated source projections", () => {
  it("writes every record, retaining tombstones and external versions in one indexed bulk", async () => {
    const batch = event();
    batch.records["seatool-0"][1].value = "";
    await handler(batch);
    expect(create).toHaveBeenCalledTimes(1);
    expect(bulk).toHaveBeenCalledTimes(1);
    const request = bulk.mock.calls[0][0];
    expect(request.index).toMatch(/seatoolpresence$/);
    expect(request.body).toHaveLength(4);
    expect(request.body[2].index).toMatchObject({ version: 2, version_type: "external_gte" });
    expect(request.body[3]).toMatchObject({ deleted: true });
  });

  it("fails the entire invocation on malformed records rather than silently skipping them", async () => {
    const batch = event();
    batch.records["seatool-0"][1].value = Buffer.from("invalid").toString("base64");
    await expect(handler(batch)).rejects.toThrow();
    expect(bulk).not.toHaveBeenCalled();
  });

  it("rejects partial writes while permitting stale-version conflicts during retries", async () => {
    bulk.mockResolvedValueOnce({
      statusCode: 200,
      body: { errors: true, items: [{ index: { status: 201 } }, { index: { status: 429 } }] },
    });
    await expect(handler(event())).rejects.toThrow(/write/i);
    bulk.mockResolvedValueOnce({
      statusCode: 200,
      body: { errors: true, items: [{ index: { status: 409 } }, { index: { status: 201 } }] },
    });
    await expect(handler(event())).resolves.toBeUndefined();
  });

  it("does not suppress index-creation errors other than an existing index", async () => {
    create.mockResolvedValue({
      statusCode: 400,
      body: { error: { type: "mapper_parsing_exception" } },
    });
    await expect(handler(event())).rejects.toThrow();
    expect(bulk).not.toHaveBeenCalled();
  });

  it("rejects production ingestion, empty batches, and unexpected topics", async () => {
    vi.stubEnv("STAGE_NAME", "production");
    await expect(handler(event())).rejects.toThrow(/main/);
    vi.stubEnv("STAGE_NAME", "main");
    await expect(handler(event(0))).rejects.toThrow(/no records/);
    const batch = event();
    batch.records["seatool-0"][0].topic = "other-topic";
    await expect(handler(batch)).rejects.toThrow(/topic/);
    expect(bulk).not.toHaveBeenCalled();
  });
});
