import { Kafka } from "kafkajs";
import { z } from "zod";

import { getClient } from "../../libs/opensearch-lib";
import {
  AppianPackage,
  appianPackageSchema,
  consumerGroup,
  requireEnv,
  sourceIndex,
  SOURCES,
} from "./model";

export interface SourceOffset {
  topic: string;
  partition: number;
  high: string;
  committed: string;
}

export interface ComparisonSnapshot {
  appian: AppianPackage[];
  seatoolIds: Set<string>;
  offsets: SourceOffset[];
}

async function assertSourcesCaughtUp(): Promise<SourceOffset[]> {
  const admin = new Kafka({
    clientId: "macpro-appian-daily-report",
    brokers: requireEnv("brokerString").split(","),
    ssl: true,
    retry: { retries: 2 },
  }).admin();
  const offsets: SourceOffset[] = [];
  await admin.connect();
  try {
    for (const source of Object.values(SOURCES)) {
      const highOffsets = await admin.fetchTopicOffsets(source.topic);
      const committed = await admin.fetchOffsets({
        groupId: consumerGroup(source),
        topics: [source.topic],
      });
      if (highOffsets.length === 0) {
        throw new Error(`Source offsets unavailable for ${source.topic}`);
      }
      for (const high of highOffsets) {
        const offset = committed
          .find((topic) => topic.topic === source.topic)
          ?.partitions.find((partition) => partition.partition === high.partition)?.offset;
        if (
          !offset ||
          !/^\d+$/.test(offset) ||
          !/^\d+$/.test(high.offset) ||
          BigInt(offset) < BigInt(high.offset)
        ) {
          throw new Error(
            `Source consumer offsets have not caught up: ${source.topic}/${high.partition}`,
          );
        }
        offsets.push({
          topic: source.topic,
          partition: high.partition,
          high: high.offset,
          committed: offset,
        });
      }
    }
    return offsets;
  } finally {
    await admin.disconnect();
  }
}

const searchPageSchema = z.object({
  _scroll_id: z.string().optional(),
  timed_out: z.boolean(),
  _shards: z.object({ failed: z.number().int().nonnegative() }),
  hits: z.object({ hits: z.array(z.object({ _source: z.unknown() })) }),
});

async function readProjection<T>(index: string, schema: z.ZodType<T>): Promise<T[]> {
  const client = await getClient(requireEnv("osDomain"));
  const refresh = await client.indices.refresh({ index });
  if (refresh.body._shards.failed !== 0) {
    throw new Error(`Partial projection refresh: ${index}`);
  }
  const records: T[] = [];
  let scrollId: string | undefined;
  try {
    let response = await client.search({
      index,
      scroll: "2m",
      body: { size: 500, sort: ["_doc"], query: { match_all: {} } },
    });
    while (true) {
      const page = searchPageSchema.parse(response.body);
      scrollId = page._scroll_id ?? scrollId;
      if (page.timed_out !== false || page._shards?.failed !== 0 || !page.hits) {
        throw new Error(`Partial or timed out projection search: ${index}`);
      }
      for (const hit of page.hits.hits) {
        records.push(schema.parse(hit._source));
      }
      if (page.hits.hits.length === 0) {
        return records;
      }
      if (!scrollId) {
        throw new Error(`Projection search has no scroll cursor: ${index}`);
      }
      response = await client.scroll({ body: { scroll_id: scrollId, scroll: "2m" } });
    }
  } finally {
    if (scrollId) {
      await client.clearScroll({ body: { scroll_id: [scrollId] } });
    }
  }
}

export async function loadSnapshot(): Promise<ComparisonSnapshot> {
  const offsets = await assertSourcesCaughtUp();
  const appian = await readProjection(sourceIndex(SOURCES.appian), appianPackageSchema);
  const seatool = await readProjection(
    sourceIndex(SOURCES.seatool),
    z.object({ id: z.string().min(1), deleted: z.boolean() }),
  );
  if (!appian.length || !seatool.length) {
    throw new Error("A comparison source projection is empty; bootstrap must be investigated");
  }
  return {
    appian,
    seatoolIds: new Set(seatool.filter((record) => !record.deleted).map((record) => record.id)),
    offsets,
  };
}
