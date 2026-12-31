import { AssumeRoleCommand, STSClient } from "@aws-sdk/client-sts";
import { defaultProvider } from "@aws-sdk/credential-provider-node";
import { Client, Connection, errors as OpensearchErrors } from "@opensearch-project/opensearch";
import * as aws4 from "aws4";
import { aws4Interceptor } from "aws4-axios";
import axios from "axios";
import type { OutgoingHttpHeaders } from "http";
import { finalDispositionStatuses, opensearch } from "shared-types";
import { Document as OSDocument, ItemResult } from "shared-types/opensearch/main";

import { getDomainAndNamespace } from "./utils";

let client: Client;

type AwsSdkLogger = {
  debug: (...content: any[]) => void;
  info: (...content: any[]) => void;
  warn: (...content: any[]) => void;
  error: (...content: any[]) => void;
};

const isAwsSdkLogger = (logger: unknown): logger is AwsSdkLogger => {
  const candidate = logger as Partial<AwsSdkLogger> | undefined;
  if (
    candidate &&
    typeof candidate.debug === "function" &&
    typeof candidate.info === "function" &&
    typeof candidate.warn === "function" &&
    typeof candidate.error === "function"
  ) {
    return true;
  }

  return false;
};

export const getAwsSdkLogger = (): AwsSdkLogger => {
  const logger = (globalThis as { logger?: unknown }).logger;
  if (isAwsSdkLogger(logger)) {
    return logger;
  }

  return console;
};

export async function getClient(host: string) {
  return new Client({
    ...createAwsConnector(await defaultProvider()()),
    node: host,
  });
}

function createAwsConnector(credentials: any) {
  class AmazonConnection extends Connection {
    buildRequestObject(params: any) {
      const request = super.buildRequestObject(params);
      const headers: Record<string, string | string[] | undefined> =
        request.headers && !Array.isArray(request.headers)
          ? { ...(request.headers as Record<string, string | string[] | undefined>) }
          : {};
      if (typeof request.hostname === "string") {
        headers.host = request.hostname;
      }
      request.headers = headers as OutgoingHttpHeaders;
      // request.headers["Content-Type"] = "application/json; charset=UTF-8"; // Ensure Content-Type header is set

      return aws4.sign(<any>request, credentials);
    }
  }
  return {
    Connection: AmazonConnection,
  };
}

export async function updateData(host: string, indexObject: any) {
  client = client || (await getClient(host));
  // Add a document to the index.
  return await client.update(indexObject);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface Document {
  id: string;
  [key: string]: any;
}

export type CreateItemResult = { created: true } | { created: false; reason: "version_conflict" };

const getOpenSearchStatusCode = (error: unknown): number | undefined => {
  if (error instanceof OpensearchErrors.ResponseError) {
    return error.statusCode;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  ) {
    return error.statusCode;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "meta" in error &&
    typeof error.meta === "object" &&
    error.meta !== null &&
    "statusCode" in error.meta
  ) {
    return error.meta.statusCode as number | undefined;
  }

  return undefined;
};

const isVersionConflictError = (error: unknown): boolean => {
  if (getOpenSearchStatusCode(error) === 409) {
    return true;
  }

  if (error && typeof error === "object") {
    const osType = (error as { meta?: { body?: { error?: { type?: string } } } }).meta?.body?.error
      ?.type;
    if (osType === "version_conflict_engine_exception") {
      return true;
    }
  }

  return error instanceof Error && error.message.includes("version_conflict_engine_exception");
};

export interface UpdateItemOptions {
  ifSeqNo: number;
  ifPrimaryTerm: number;
}

export async function updateItem(
  host: string,
  index: string,
  id: string,
  fields: Record<string, unknown>,
  options?: UpdateItemOptions,
): Promise<void> {
  client = client || (await getClient(host));
  await client.update({
    index,
    id,
    body: { doc: fields },
    refresh: true,
    ...(options ? { if_seq_no: options.ifSeqNo, if_primary_term: options.ifPrimaryTerm } : {}),
  });
}

export async function createItem(
  host: string,
  index: string,
  document: Document,
): Promise<CreateItemResult> {
  client = client || (await getClient(host));

  try {
    await client.create({
      index,
      id: document.id,
      body: document,
      refresh: true,
    });
    return { created: true };
  } catch (error) {
    if (isVersionConflictError(error)) {
      return { created: false, reason: "version_conflict" };
    }

    throw error;
  }
}

export interface BulkUpdateOptions {
  throwOnBulkError?: boolean;
  preserveSmartAssignments?: boolean;
}

const smartAssignmentFields = [
  "leadAnalystName",
  "leadAnalystEmail",
  "leadAnalystOfficerId",
  "reviewTeam",
];

// Check assignment ownership at write time, including after a roster clear.
const mergeSeaToolRecord = `
  boolean smartOwnsAssignments = ctx._source.smartAssignmentChangedAt != null;
  for (def field : params.record.entrySet()) {
    if (!smartOwnsAssignments || !params.assignmentFields.contains(field.getKey())) {
      ctx._source[field.getKey()] = field.getValue();
    }
  }
  if (smartOwnsAssignments && params.record.containsKey('initialIntakeNeeded')) {
    def leadAnalystName = ctx._source.leadAnalystName;
    ctx._source.initialIntakeNeeded = (leadAnalystName == null || leadAnalystName.length() == 0)
      && !params.finalDispositionStatuses.contains(ctx._source.seatoolStatus);
  }
`;

export const assertBulkUpdateSucceeded = (
  result: { errors?: boolean },
  options: BulkUpdateOptions = {},
): void => {
  if (result.errors && options.throwOnBulkError) {
    throw new Error("OpenSearch bulk update completed with item errors");
  }
};

export async function bulkUpdateData(
  host: string,
  index: string,
  arrayOfDocuments: Document[],
  options: BulkUpdateOptions = {},
): Promise<void> {
  if (arrayOfDocuments.length === 0) {
    console.log("No documents to update. Skipping bulk update operation.");
    return;
  }

  client = client || (await getClient(host));

  const body: any[] = [];
  for (const doc of arrayOfDocuments) {
    if (doc.adminChangeType === "delete") {
      body.push({ delete: { _index: index, _id: doc.id } });
    } else if (options.preserveSmartAssignments) {
      body.push(
        { update: { _index: index, _id: doc.id, retry_on_conflict: 3 } },
        {
          script: {
            lang: "painless",
            source: mergeSeaToolRecord,
            params: {
              record: doc,
              assignmentFields: smartAssignmentFields,
              finalDispositionStatuses,
            },
          },
          upsert: doc,
        },
      );
    } else {
      body.push({ update: { _index: index, _id: doc.id } }, { doc: doc, doc_as_upsert: true });
    }
  }

  async function attemptBulkUpdate(retries: number = 5, delay: number = 1000): Promise<void> {
    try {
      const response = await client.bulk({ refresh: true, body: body });
      if (response.body.errors) {
        // Check for 429 status within response errors
        const hasRateLimitErrors = response.body.items.some((item: any) => {
          // Check both update and delete operations for rate limit errors
          const operation = item.update || item.delete;
          return operation?.status === 429;
        });

        if (hasRateLimitErrors && retries > 0) {
          console.log(`Rate limit exceeded, retrying in ${delay}ms...`);
          await sleep(delay);
          return attemptBulkUpdate(retries - 1, delay * 2); // Exponential backoff
        }

        console.error("Bulk update errors:", JSON.stringify(response.body.items, null, 2));
        assertBulkUpdateSucceeded(response.body, options);
      } else {
        console.log("Bulk update successful.");
      }
    } catch (error: any) {
      if (error.statusCode === 429 && retries > 0) {
        console.log(`Rate limit exceeded, retrying in ${delay}ms...`, error.message);
        await sleep(delay);
        return attemptBulkUpdate(retries - 1, delay * 2); // Exponential backoff
      }
      console.error("An error occurred:", error);
      throw error;
    }
  }

  await attemptBulkUpdate();
}

export async function deleteIndex(host: string, index: opensearch.Index) {
  client = client || (await getClient(host));
  try {
    await client.indices.delete({ index });
  } catch (error) {
    if (
      error instanceof OpensearchErrors.ResponseError &&
      error.message.includes("index_not_found_exception")
    ) {
      console.log(`Index ${index} not found.  Continuing...`);
    } else {
      throw error;
    }
  }
}

export async function mapRole(
  host: string,
  masterRoleToAssume: string,
  osRoleName: string,
  iamRoleName: string,
) {
  try {
    const sts = new STSClient({
      region: process.env.region,
      logger: getAwsSdkLogger(),
    });
    const assumedRoleCommandData = await sts.send(
      new AssumeRoleCommand({
        RoleArn: masterRoleToAssume,
        RoleSessionName: "RoleMappingSession",
        ExternalId: "foo",
      }),
    );
    const interceptor = aws4Interceptor({
      options: {
        region: process.env.region,
      },
      credentials: {
        accessKeyId: assumedRoleCommandData?.Credentials?.AccessKeyId || "",
        secretAccessKey: assumedRoleCommandData?.Credentials?.SecretAccessKey || "",
        sessionToken: assumedRoleCommandData?.Credentials?.SessionToken,
      },
    });
    axios.interceptors.request.use(interceptor);
    const patchResponse = await axios.patch(
      `${host}/_plugins/_security/api/rolesmapping/${osRoleName}`,
      [
        {
          op: "add",
          path: "/and_backend_roles",
          value: [iamRoleName],
        },
      ],
    );
    return decodeUtf8(patchResponse.data);
  } catch (error) {
    console.error("Error making PUT request:", error);
    throw error;
  }
}

type SearchIndex = opensearch.Index | `${opensearch.Index},${opensearch.Index}`;

export async function search(host: string, index: SearchIndex, query: any) {
  client = client || (await getClient(host));
  const response = await client.search({
    index: index,
    body: query,
  });
  return decodeUtf8(response.body);
}

export async function getItem(
  host: string,
  index: opensearch.Index,
  id: string,
): Promise<ItemResult | undefined> {
  try {
    client = client || (await getClient(host));
    const response = await client.get({ id, index });
    const item = decodeUtf8(response.body);
    if (item.found === false || !item._source) {
      return undefined;
    }
    return item;
  } catch (error) {
    const statusCode =
      error instanceof OpensearchErrors.ResponseError
        ? error.statusCode
        : typeof error === "object" &&
            error !== null &&
            "meta" in error &&
            typeof error.meta === "object" &&
            error.meta !== null &&
            "statusCode" in error.meta
          ? (error.meta.statusCode as number | undefined)
          : undefined;

    if (
      (error instanceof OpensearchErrors.ResponseError && error.statusCode === 404) ||
      statusCode === 404
    ) {
      console.log("Error (404) retrieving in OpenSearch:", error);
      return undefined;
    }
    throw error;
  }
}
export async function getItemAndThrowAllErrors(
  host: string,
  index: opensearch.Index,
  id: string,
): Promise<ItemResult | undefined> {
  client = client || (await getClient(host));
  const response = await client.get({ id, index });
  const item = decodeUtf8(response.body);
  if (item.found === false || !item._source) {
    return undefined;
  }
  return item;
}

export async function getItems(ids: string[]): Promise<OSDocument[]> {
  try {
    const { domain, index } = getDomainAndNamespace("main");

    client = client || (await getClient(domain));

    const response = await client.mget({
      index,
      body: {
        ids,
      },
    });

    const docs = response.body.docs as Array<{
      _id?: string;
      found?: boolean;
      _source?: OSDocument;
    }>;

    return docs.reduce<OSDocument[]>((acc, doc) => {
      if (doc && "found" in doc && doc.found && "_source" in doc && doc._source) {
        return acc.concat(doc._source as OSDocument);
      }
      const docId = "_id" in doc ? doc._id : "unknown";
      console.error(`Document with ID ${docId} not found.`);
      return acc;
    }, []);
  } catch (e) {
    console.log({ e });
    return [];
  }
}

// check it exists - then create
export async function createIndex(host: string, index: opensearch.Index) {
  client = client || (await getClient(host));
  try {
    const exists = await client.indices.exists({ index });
    if (exists.body) return;

    await client.indices.create({ index });
  } catch (error) {
    console.error("Error creating index:", error);
    throw error;
  }
}

export async function updateFieldMapping(
  host: string,
  index: opensearch.Index,
  properties: object,
) {
  client = client || (await getClient(host));
  try {
    const response = await client.indices.putMapping({
      index: index,
      body: { properties } as any,
    });

    console.log("Field mapping updated:", response);
  } catch (error) {
    console.error("Error updating field mapping:", error);
    throw error;
  }
}

export function decodeUtf8(data: any, seen = new WeakMap<object, unknown>()): any {
  if (typeof data === "string") {
    try {
      return decodeURIComponent(escape(data));
    } catch {
      return data;
    }
  }
  if (data === null || typeof data !== "object") {
    return data;
  }
  const cached = seen.get(data);
  if (cached) {
    return cached;
  }
  if (Array.isArray(data)) {
    const decodedItems: unknown[] = [];
    seen.set(data, decodedItems);
    data.forEach((item) => {
      decodedItems.push(decodeUtf8(item, seen));
    });
    return decodedItems;
  }
  const decodedObject: Record<string, unknown> = {};
  seen.set(data, decodedObject);
  return Object.keys(data).reduce((acc, key) => {
    acc[key] = decodeUtf8(data[key], seen);
    return acc;
  }, decodedObject);
}
