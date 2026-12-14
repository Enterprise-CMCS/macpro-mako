import { KafkaEvent } from "shared-types";
import { z } from "zod";

import { getClient } from "../libs/opensearch-lib";
import {
  projectRecord,
  reportSourceSchema,
  requireEnv,
  sourceIndex,
  SOURCES,
} from "./macpro-appian-report/model";

export const handler = async (event: KafkaEvent): Promise<void> => {
  if (!reportSourceSchema(requireEnv("STAGE_NAME"))) {
    throw new Error(
      "MacPro Appian report ingestion is enabled only on main, val, or the dedicated validation stage",
    );
  }
  const client = await getClient(requireEnv("osDomain"));
  if (Object.values(event.records).every((records) => records.length === 0)) {
    throw new Error("Comparison ingestion received no records");
  }
  for (const records of Object.values(event.records)) {
    for (const topic of new Set(records.map((record) => record.topic))) {
      const source = Object.values(SOURCES).find((candidate) => candidate.topic === topic);
      if (!source) {
        throw new Error(`Unsupported comparison topic: ${topic}`);
      }
      const index = sourceIndex(source);
      const documents = records
        .filter((record) => record.topic === topic)
        .map((record) =>
          projectRecord(
            record.topic,
            record.key ? Buffer.from(record.key, "base64").toString("utf8") : null,
            record.value ? Buffer.from(record.value, "base64").toString("utf8") : null,
            record.offset,
            record.partition,
          ),
        );
      const created = await client.indices.create(
        {
          index,
          body: {
            mappings: {
              dynamic: "strict",
              properties: {
                id: { type: "keyword" },
                spaId: { type: "keyword" },
                spaPackageId: { type: "keyword" },
                submissionType: { type: "keyword" },
                currentStatus: { type: "keyword" },
                submissionDate: { type: "date" },
                isCurrentVersion: { type: "boolean" },
                deleted: { type: "boolean" },
                version: { type: "long" },
                partition: { type: "integer" },
              },
            },
          },
        },
        { ignore: [400] },
      );
      if (created.statusCode === 400) {
        z.object({
          error: z.object({ type: z.literal("resource_already_exists_exception") }),
        }).parse(created.body);
      }
      const response = await client.bulk({
        index,
        body: documents.flatMap((document) => [
          {
            index: {
              _id: document.id,
              version: document.version,
              version_type: "external_gte",
            },
          },
          document,
        ]),
      });
      const result = z
        .object({
          errors: z.boolean(),
          items: z.array(z.object({ index: z.object({ status: z.number().int() }) })),
        })
        .parse(response.body);
      if (
        result.items.length !== documents.length ||
        result.items.some(
          ({ index: item }) => item.status !== 409 && (item.status < 200 || item.status >= 300),
        )
      ) {
        throw new Error("Comparison projection write failed");
      }
    }
  }
};
