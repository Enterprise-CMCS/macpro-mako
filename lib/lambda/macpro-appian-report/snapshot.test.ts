import { mockedAdmin } from "mocks/helpers/kafka.utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getClient } from "../../libs/opensearch-lib";
import { SOURCES } from "./model";
import { loadSnapshot } from "./snapshot";

vi.mock("../../libs/opensearch-lib", () => ({ getClient: vi.fn() }));

const search = vi.fn();
const scroll = vi.fn();
const clearScroll = vi.fn();
const refresh = vi.fn();

beforeEach(() => {
  vi.stubEnv("STAGE_NAME", "main");
  vi.mocked(getClient).mockResolvedValue({
    search,
    scroll,
    clearScroll,
    indices: { refresh },
  } as unknown as Awaited<ReturnType<typeof getClient>>);
  mockedAdmin.fetchTopicOffsets.mockResolvedValue([
    { partition: 0, low: "0", high: "2", offset: "2" },
  ]);
  mockedAdmin.fetchOffsets.mockImplementation(async ({ topics }) =>
    topics.map((topic: string) => ({
      topic,
      partitions: [{ partition: 0, offset: "2" }],
    })),
  );
  search.mockReset();
  scroll.mockReset();
  refresh.mockReset().mockResolvedValue({ body: { _shards: { failed: 0 } } });
  clearScroll.mockReset().mockResolvedValue({});
});

afterEach(() => vi.unstubAllEnvs());

function page(records: object[], id: string) {
  return {
    body: {
      _scroll_id: id,
      timed_out: false,
      _shards: { failed: 0 },
      hits: { hits: records.map((_source) => ({ _source })) },
    },
  };
}

describe("complete source snapshots", () => {
  it("refuses to report an empty result while either source has not caught up", async () => {
    mockedAdmin.fetchOffsets.mockResolvedValue([
      { topic: SOURCES.appian.topic, partitions: [{ partition: 0, offset: "1" }] },
    ]);
    await expect(loadSnapshot()).rejects.toThrow(/caught up|offset/i);
    expect(search).not.toHaveBeenCalled();
  });

  it("reads every page and releases both scroll contexts", async () => {
    search
      .mockResolvedValueOnce(
        page(
          [
            {
              id: "1",
              spaId: "MD-26-0001",
              spaPackageId: "MD2026MS0001O",
              submissionType: "Official",
              currentStatus: "Submitted",
              submissionDate: "2026-12-13T12:00:00Z",
              isCurrentVersion: true,
              deleted: false,
            },
          ],
          "appian",
        ),
      )
      .mockResolvedValueOnce(page([{ id: "MD-26-0001", deleted: false }], "seatool"));
    scroll.mockResolvedValueOnce(page([], "appian")).mockResolvedValueOnce(page([], "seatool"));
    const snapshot = await loadSnapshot();
    expect(snapshot.seatoolIds).toEqual(new Set(["MD-26-0001"]));
    expect(scroll).toHaveBeenNthCalledWith(1, {
      body: { scroll_id: "appian", scroll: "2m" },
    });
    expect(scroll).toHaveBeenNthCalledWith(2, {
      body: { scroll_id: "seatool", scroll: "2m" },
    });
    expect(clearScroll).toHaveBeenCalledTimes(2);
    expect(clearScroll).toHaveBeenNthCalledWith(1, { body: { scroll_id: ["appian"] } });
    expect(clearScroll).toHaveBeenNthCalledWith(2, { body: { scroll_id: ["seatool"] } });
    expect(mockedAdmin.disconnect).toHaveBeenCalled();
  });

  it("fails closed on partial search results and releases the context", async () => {
    search.mockResolvedValue({
      body: { ...page([], "bad").body, timed_out: true },
    });
    await expect(loadSnapshot()).rejects.toThrow(/partial|timed out/i);
    expect(clearScroll).toHaveBeenCalled();
  });

  it("does not accept absent consumer offsets as a completed bootstrap", async () => {
    mockedAdmin.fetchOffsets.mockResolvedValue([]);
    await expect(loadSnapshot()).rejects.toThrow(/offset/i);
  });

  it("does not treat empty projections as a certified zero-discrepancy report", async () => {
    search.mockResolvedValue(page([], "empty"));
    await expect(loadSnapshot()).rejects.toThrow(/empty|bootstrap/i);
  });
});
