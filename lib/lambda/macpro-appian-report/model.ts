import { z } from "zod";

import { daysSinceSubmission, parseSubmissionInstant } from "../seatool-missing-record/cadence";

export const SOURCES = {
  appian: {
    topic: "aws.appian.cmcs.MCP_SPA_PCKG",
    index: "macproappian",
    group: "macpro-appian-report-packages",
  },
  seatool: {
    topic: "aws.ksqldb.seatool.agg.State_Plan",
    index: "seatoolpresence",
    group: "macpro-appian-report-seatool",
  },
} as const;

const reportSourceSchemas = new Map([
  ["main", "MACPROTEST1"],
  ["val", "MACPROVAL0"],
  ["macpro-appian-daily-report", "MACPROTEST1"],
]);

export function reportSourceSchema(stage: string): string | undefined {
  return reportSourceSchemas.get(stage);
}

export const appianPackageSchema = z.object({
  id: z.string().min(1),
  spaId: z.string(),
  spaPackageId: z.string(),
  submissionType: z.string(),
  currentStatus: z.string(),
  submissionDate: z.string().nullable(),
  isCurrentVersion: z.boolean(),
  deleted: z.boolean(),
});

export type AppianPackage = z.infer<typeof appianPackageSchema>;

export interface MissingPackage {
  id: string;
  packageIds: string[];
  spaPackageId: string;
  submissionDate: string;
  daysSinceSubmit: number;
}

export interface ComparisonResult {
  scannedPackages: number;
  eligiblePackages: number;
  matchedPackages: number;
  invalidSubmissionDates: number;
  olderThanWindow: number;
  ignoredTestStates: number;
  missing: MissingPackage[];
}

export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} must be defined`);
  }
  return value;
}

export function sourceIndex(source: (typeof SOURCES)[keyof typeof SOURCES]): string {
  return `${requireEnv("indexNamespace")}${source.index}`;
}

export function consumerGroup(source: (typeof SOURCES)[keyof typeof SOURCES]): string {
  return `--mako--${requireEnv("STAGE_NAME")}--${source.group}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

const rawAppianSchema = z.object({
  payload: z
    .object({
      PCKG_ID: z.union([z.string().min(1), z.number().int().nonnegative()]),
      REPLICA_TIMESTAMP: z.number().int().positive().safe(),
    })
    .passthrough(),
});

export function projectRecord(
  topic: string,
  key: string | null,
  value: string | null,
  offset: number,
  partition: number,
) {
  if (topic === SOURCES.appian.topic) {
    const { payload } = rawAppianSchema.parse(value ? JSON.parse(value) : null);
    const date =
      typeof payload.SBMSSN_DATE === "number" || typeof payload.SBMSSN_DATE === "string"
        ? parseSubmissionInstant(payload.SBMSSN_DATE)
        : null;
    return {
      id: String(payload.PCKG_ID),
      spaId: text(payload.SPA_ID).trim().toUpperCase(),
      spaPackageId: text(payload.SPA_PCKG_ID),
      submissionType: text(payload.SBMSSN_TYPE),
      currentStatus: text(payload.CRNT_STUS),
      submissionDate: date?.toISOString() ?? null,
      isCurrentVersion: payload.IS_CRNT_VRSN === "Y",
      deleted: payload.DLTD_FLAG === "Y",
      // This source is keyless; offsets from different partitions are not comparable.
      version: payload.REPLICA_TIMESTAMP,
    };
  }
  if (topic !== SOURCES.seatool.topic) {
    throw new Error(`Unsupported comparison topic: ${topic}`);
  }
  const id = z
    .string()
    .trim()
    .min(1)
    .parse(key ? JSON.parse(key) : null)
    .toUpperCase();
  const deleted = !value || value === "null";
  if (!deleted) {
    z.object({ STATE_PLAN: z.object({}).passthrough() }).parse(JSON.parse(value));
  }
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(offset + 1)) {
    throw new Error("Invalid SEA Tool Kafka offset");
  }
  return { id, deleted, version: offset + 1, partition };
}

export function comparePackages(
  packages: AppianPackage[],
  seatoolIds: Set<string>,
  now: Date,
  stage: string,
): ComparisonResult {
  const result: ComparisonResult = {
    scannedPackages: packages.length,
    eligiblePackages: 0,
    matchedPackages: 0,
    invalidSubmissionDates: 0,
    olderThanWindow: 0,
    ignoredTestStates: 0,
    missing: [],
  };
  const missing = new Map<string, MissingPackage>();
  for (const pkg of packages) {
    if (
      pkg.submissionType.toLowerCase() !== "official" ||
      !pkg.spaPackageId.toLowerCase().endsWith("o") ||
      pkg.currentStatus !== "Submitted" ||
      !pkg.spaId
    ) {
      continue;
    }
    if (stage === "production" && ["ZZ", "ZT"].includes(pkg.spaId.slice(0, 2))) {
      result.ignoredTestStates++;
      continue;
    }
    const submitted = pkg.submissionDate ? parseSubmissionInstant(pkg.submissionDate) : null;
    if (!submitted || submitted > now) {
      result.invalidSubmissionDates++;
      continue;
    }
    if (now.getTime() - submitted.getTime() >= 17366000 * 1000) {
      result.olderThanWindow++;
      continue;
    }
    result.eligiblePackages++;
    if (seatoolIds.has(pkg.spaId)) {
      result.matchedPackages++;
      continue;
    }
    const previous = missing.get(pkg.spaId);
    const packageIds = [...(previous?.packageIds ?? []), pkg.id];
    if (!previous || submitted < new Date(previous.submissionDate)) {
      missing.set(pkg.spaId, {
        id: pkg.spaId,
        packageIds,
        spaPackageId: pkg.spaPackageId,
        submissionDate: submitted.toISOString(),
        daysSinceSubmit: daysSinceSubmission(submitted, now)!,
      });
    } else {
      previous.packageIds = packageIds;
    }
  }
  result.missing = [...missing.values()].sort(
    (a, b) => b.daysSinceSubmit - a.daysSinceSubmit || a.id.localeCompare(b.id),
  );
  return result;
}
