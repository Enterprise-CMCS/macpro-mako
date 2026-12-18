import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SendRawEmailCommand, SESClient } from "@aws-sdk/client-ses";
import { createHash, randomUUID } from "crypto";
import { getSecret } from "shared-utils";
import { z } from "zod";

import { comparePackages, reportSourceSchema, requireEnv } from "./macpro-appian-report/model";
import { loadSnapshot } from "./macpro-appian-report/snapshot";
import { formatEasternCalendarDatePath } from "./seatool-missing-record/cadence";

const s3 = new S3Client({});
const ses = new SESClient({});
const header = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !/[\r\n]/.test(value));
const configuration = z.object({
  sourceEmail: z.union([header, z.array(header).min(1)]),
  macproAppianDailyReport: z.object({
    to: z.array(z.string().trim().email()).min(1).max(50),
    ready: z.boolean(),
  }),
});
const invocation = z.object({ mode: z.enum(["daily", "inspect"]).default("daily") }).strict();

function csvCell(value: string | number): string {
  const raw = String(value);
  const safe = /^[\s]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

async function sendReport(
  from: string,
  to: string[],
  subject: string,
  text: string,
  csv?: string,
): Promise<string> {
  const boundary = `report_${randomUUID()}`;
  const raw = [
    `From: ${from}`,
    `To: ${to.join(", ")}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "",
    text,
    ...(csv === undefined
      ? []
      : [
          `--${boundary}`,
          'Content-Type: text/csv; charset="UTF-8"; name="missing-packages.csv"',
          'Content-Disposition: attachment; filename="missing-packages.csv"',
          "Content-Transfer-Encoding: base64",
          "",
          Buffer.from(csv)
            .toString("base64")
            .match(/.{1,76}/g)!
            .join("\r\n"),
        ]),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  if (Buffer.byteLength(raw) > 9_000_000) {
    throw new Error("Report exceeds the SES attachment size limit");
  }
  const response = await ses.send(
    new SendRawEmailCommand({
      Source: from,
      Destinations: to,
      RawMessage: { Data: Buffer.from(raw) },
    }),
  );
  if (!response.MessageId) {
    throw new Error("SES did not acknowledge the report");
  }
  return response.MessageId;
}

export async function handler(event: unknown = {}) {
  const { mode } = invocation.parse(event);
  const stage = requireEnv("STAGE_NAME");
  const sourceSchema = reportSourceSchema(stage);
  if (!sourceSchema) {
    throw new Error(
      "MacPro Appian daily reporting is enabled only on main, val, or the dedicated validation stage",
    );
  }
  const bucket = requireEnv("MACPRO_APPIAN_REPORT_BUCKET_NAME");
  const config = configuration.parse(
    JSON.parse(await getSecret(requireEnv("emailAddressLookupSecretName"))),
  );
  const from = Array.isArray(config.sourceEmail) ? config.sourceEmail[0] : config.sourceEmail;
  const email = from.match(/<([^<>]+)>$/)?.[1] ?? from;
  z.string().email().parse(email);
  const { to, ready } = config.macproAppianDailyReport;
  const now = new Date();
  if (mode === "inspect") {
    const snapshot = await loadSnapshot();
    const digest = (ids: string[]) =>
      createHash("sha256")
        .update([...new Set(ids)].sort().join("\n"))
        .digest("hex");
    return {
      status: "INSPECTION_ONLY",
      bootstrapCertified: ready,
      stage,
      sourceSchema,
      generatedAt: now.toISOString(),
      appianPackageCount: snapshot.appian.length,
      seatoolPresenceCount: snapshot.seatoolIds.size,
      appianIdDigest: digest(snapshot.appian.map((pkg) => pkg.id)),
      seatoolIdDigest: digest([...snapshot.seatoolIds]),
      offsets: snapshot.offsets,
      comparison: comparePackages(snapshot.appian, snapshot.seatoolIds, now, stage),
    };
  }
  const { year, month, day } = formatEasternCalendarDatePath(now);
  const prefix = `macpro-appian-daily-report/${stage}/${year}/${month}/${day}`;
  const marker = `${prefix}/sent.json`;
  try {
    await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: marker }));
    return { status: "ALREADY_SENT" };
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "NotFound") {
      throw error;
    }
  }
  const archive = async (name: string, body: string, contentType = "application/json") =>
    s3.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `${prefix}/${name}`,
        Body: body,
        ContentType: contentType,
        ServerSideEncryption: "AES256",
      }),
    );

  let report;
  let snapshot;
  try {
    if (!ready) {
      throw new Error("MacPro Appian source bootstrap is not certified");
    }
    snapshot = await loadSnapshot();
    report = comparePackages(snapshot.appian, snapshot.seatoolIds, now, stage);
    if (report.invalidSubmissionDates > 0) {
      throw new Error("Eligible Appian packages contain invalid submission dates");
    }
  } catch (error) {
    console.error("MacPro Appian daily report incomplete", error);
    await archive(
      "summary.json",
      JSON.stringify({ status: "INCOMPLETE", stage, generatedAt: now.toISOString() }),
    );
    await sendReport(
      from,
      to,
      `[${stage}] INCOMPLETE MacPro Appian / SEA Tool comparison`,
      `No discrepancy count is available. Source data or bootstrap certification is incomplete.\nRun evidence: s3://${bucket}/${prefix}/summary.json\nExisting individual alerts are unchanged.`,
    );
    throw error;
  }

  const packages = new Map(snapshot.appian.map((pkg) => [pkg.id, pkg]));
  const csv = [
    [
      "spaId",
      "packageIds",
      "oldestSubmissionDateUTC",
      "daysSinceSubmitEastern",
      "currentVersionFlags",
      "deletedFlags",
    ].join(","),
    ...report.missing.map((row) =>
      [
        row.id,
        row.packageIds.join("; "),
        row.submissionDate,
        row.daysSinceSubmit,
        row.packageIds.map((id) => `${id}:${packages.get(id)!.isCurrentVersion}`).join("; "),
        row.packageIds.map((id) => `${id}:${packages.get(id)!.deleted}`).join("; "),
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\r\n");
  const summary = {
    status: "COMPLETE",
    stage,
    sourceSchema,
    generatedAt: now.toISOString(),
    seatoolPresenceCount: snapshot.seatoolIds.size,
    offsets: snapshot.offsets,
    ...report,
  };
  await archive("missing-packages.csv", csv, "text/csv");
  await archive("summary.json", JSON.stringify(summary));
  const messageId = await sendReport(
    from,
    to,
    `[${stage}] MacPro Appian / SEA Tool: ${report.missing.length} missing`,
    `${report.missing.length} missing SPA IDs among ${report.eligiblePackages} eligible Appian package rows.\nSource: ${summary.sourceSchema}; generated ${summary.generatedAt}.\nAge is Eastern calendar days since Appian submission. Window: less than 17,366,000 seconds; no four-day minimum.\nThis compares ingested source projections, not a direct database query or an atomic cross-system snapshot.\nRun evidence: s3://${bucket}/${prefix}/summary.json\nExisting individual alerts are unchanged.`,
    csv,
  );
  await archive("sent.json", JSON.stringify({ messageId, sentAt: new Date().toISOString() }));
  console.log("MacPro Appian daily report accepted by SES", {
    missingCount: report.missing.length,
    messageId,
    prefix,
  });
  console.log(
    JSON.stringify({
      _aws: {
        Timestamp: Date.now(),
        CloudWatchMetrics: [
          {
            Namespace: "OneMAC/MacproAppianDailyReport",
            Dimensions: [["Stage"]],
            Metrics: [{ Name: "ReportAccepted", Unit: "Count" }],
          },
        ],
      },
      Stage: stage,
      ReportAccepted: 1,
    }),
  );
  return { status: "SENT", missingCount: report.missing.length };
}
