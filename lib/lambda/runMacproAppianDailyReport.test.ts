import { HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SendRawEmailCommand, SESClient } from "@aws-sdk/client-ses";
import { getSecret } from "shared-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { loadSnapshot } from "./macpro-appian-report/snapshot";
import { handler } from "./runMacproAppianDailyReport";

vi.mock("shared-utils", () => ({ getSecret: vi.fn() }));
vi.mock("./macpro-appian-report/snapshot", () => ({ loadSnapshot: vi.fn() }));

const s3Send = vi.spyOn(S3Client.prototype, "send");
const sesSend = vi.spyOn(SESClient.prototype, "send");
const config = {
  sourceEmail: ['"OneMAC" <source@example.com>'],
  macproAppianDailyReport: { to: ["observer@example.com"], ready: true },
  osgEmail: ["must-not-receive@example.com"],
};

beforeEach(() => {
  vi.stubEnv("STAGE_NAME", "main");
  vi.stubEnv("MACPRO_APPIAN_REPORT_BUCKET_NAME", "reports");
  vi.stubEnv("MACPRO_APPIAN_SOURCE_SCHEMA", "MACPROTEST1");
  vi.useFakeTimers().setSystemTime(new Date("2026-12-14T13:00:00Z"));
  vi.mocked(getSecret).mockResolvedValue(JSON.stringify(config));
  vi.mocked(loadSnapshot).mockResolvedValue({
    appian: [],
    seatoolIds: new Set(),
    offsets: [],
  });
  s3Send.mockReset().mockImplementation(async (command) => {
    if (command instanceof HeadObjectCommand) {
      throw Object.assign(new Error("not found"), { name: "NotFound" });
    }
    return {};
  });
  sesSend.mockReset().mockResolvedValue({ MessageId: "message-id" } as never);
});

afterEach(() => vi.unstubAllEnvs());

describe("dev-only MacPro Appian daily email", () => {
  it("sends a zero-discrepancy CSV only to diagnostic recipients and archives the run", async () => {
    await expect(handler()).resolves.toMatchObject({ status: "SENT", missingCount: 0 });
    const command = sesSend.mock.calls[0][0];
    expect(command).toBeInstanceOf(SendRawEmailCommand);
    const input = (command as SendRawEmailCommand).input;
    expect(input.Destinations).toEqual(["observer@example.com"]);
    const raw = Buffer.from(input.RawMessage!.Data!).toString("utf8");
    expect(raw).toContain("[main]");
    expect(raw).toContain("0 missing");
    expect(raw).not.toContain("must-not-receive");
    expect(s3Send.mock.calls.filter(([sent]) => sent instanceof PutObjectCommand)).toHaveLength(3);
  });

  it("never turns an unavailable source into a zero-discrepancy email", async () => {
    vi.mocked(loadSnapshot).mockRejectedValue(new Error("consumer has not caught up"));
    await expect(handler()).rejects.toThrow(/caught up/);
    const input = (sesSend.mock.calls[0][0] as SendRawEmailCommand).input;
    const raw = Buffer.from(input.RawMessage!.Data!).toString("utf8");
    expect(raw).toContain("INCOMPLETE");
    expect(raw).not.toContain("0 missing");
  });

  it("requires bootstrap certification before querying data", async () => {
    vi.mocked(getSecret).mockResolvedValue(
      JSON.stringify({
        ...config,
        macproAppianDailyReport: { to: ["observer@example.com"], ready: false },
      }),
    );
    await expect(handler()).rejects.toThrow(/certif/i);
    expect(loadSnapshot).not.toHaveBeenCalled();
  });

  it("does not fall back to user mailboxes when diagnostic recipients are absent", async () => {
    vi.mocked(getSecret).mockResolvedValue(JSON.stringify({ osgEmail: ["user@example.com"] }));
    await expect(handler()).rejects.toThrow();
    expect(sesSend).not.toHaveBeenCalled();
  });

  it("refuses production, even when manually invoked", async () => {
    vi.stubEnv("STAGE_NAME", "production");
    await expect(handler()).rejects.toThrow(/main/);
    expect(sesSend).not.toHaveBeenCalled();
  });

  it.each(["val", "macpro-appian-daily-report"])(
    "supports observer-only reporting on %s",
    async (stage) => {
      vi.stubEnv("STAGE_NAME", stage);
      await expect(handler()).resolves.toMatchObject({ status: "SENT" });
      const input = (sesSend.mock.calls[0][0] as SendRawEmailCommand).input;
      expect(input.Destinations).toEqual(["observer@example.com"]);
      expect(Buffer.from(input.RawMessage!.Data!).toString("utf8")).toContain(`[${stage}]`);
      expect(
        s3Send.mock.calls.some(
          ([command]) =>
            command instanceof PutObjectCommand &&
            command.input.Key?.startsWith(`macpro-appian-daily-report/${stage}/`),
        ),
      ).toBe(true);
    },
  );

  it("inspects uncertified bootstrap without sending email, setting a marker, or bypassing source errors", async () => {
    vi.mocked(getSecret).mockResolvedValue(
      JSON.stringify({
        ...config,
        macproAppianDailyReport: { to: ["observer@example.com"], ready: false },
      }),
    );
    await expect(handler({ mode: "inspect" })).resolves.toMatchObject({
      status: "INSPECTION_ONLY",
      bootstrapCertified: false,
      appianPackageCount: 0,
      seatoolPresenceCount: 0,
    });
    expect(s3Send).not.toHaveBeenCalled();
    expect(sesSend).not.toHaveBeenCalled();
    vi.mocked(loadSnapshot).mockRejectedValue(new Error("not caught up"));
    await expect(handler({ mode: "inspect" })).rejects.toThrow(/caught up/);
    expect(sesSend).not.toHaveBeenCalled();
  });

  it("skips a previously accepted daily report and propagates SES rejection", async () => {
    s3Send.mockResolvedValueOnce({ Body: {} } as never);
    await expect(handler()).resolves.toMatchObject({ status: "ALREADY_SENT" });
    expect(sesSend).not.toHaveBeenCalled();
    s3Send.mockRejectedValueOnce(Object.assign(new Error("missing"), { name: "NotFound" }));
    sesSend.mockRejectedValue(new Error("SES rejected"));
    await expect(handler()).rejects.toThrow(/SES rejected/);
    expect(
      s3Send.mock.calls.some(
        ([command]) =>
          command instanceof PutObjectCommand && command.input.Key?.endsWith("/sent.json"),
      ),
    ).toBe(false);
  });

  it("neutralizes spreadsheet formulas and includes source flags in the CSV", async () => {
    vi.mocked(loadSnapshot).mockResolvedValue({
      appian: [
        {
          id: "=1+1",
          spaId: "MD-26-0001",
          spaPackageId: "MD2026MS0001O",
          submissionType: "Official",
          currentStatus: "Submitted",
          submissionDate: "2026-12-13T13:00:00Z",
          isCurrentVersion: false,
          deleted: true,
        },
      ],
      seatoolIds: new Set(),
      offsets: [],
    });
    await handler();
    const csv = s3Send.mock.calls.find(
      ([command]) => command instanceof PutObjectCommand && command.input.Key?.endsWith(".csv"),
    )?.[0] as PutObjectCommand;
    expect(csv.input.Body).toContain('"\'=1+1"');
    expect(csv.input.Body).toContain('"\'=1+1:false"');
    expect(csv.input.Body).toContain('"\'=1+1:true"');
  });

  it("rejects header injection and does not interpret S3 permission errors as missing markers", async () => {
    vi.mocked(getSecret).mockResolvedValueOnce(
      JSON.stringify({
        ...config,
        sourceEmail: "source@example.com\r\nBcc: other@example.com",
      }),
    );
    await expect(handler()).rejects.toThrow();
    expect(sesSend).not.toHaveBeenCalled();
    s3Send.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "AccessDenied" }));
    await expect(handler()).rejects.toThrow(/denied/);
    expect(sesSend).not.toHaveBeenCalled();
  });

  it("treats eligible invalid submission dates as incomplete rather than excluding them silently", async () => {
    vi.mocked(loadSnapshot).mockResolvedValue({
      appian: [
        {
          id: "1",
          spaId: "MD-26-0001",
          spaPackageId: "MD2026MS0001O",
          submissionType: "Official",
          currentStatus: "Submitted",
          submissionDate: null,
          isCurrentVersion: true,
          deleted: false,
        },
      ],
      seatoolIds: new Set(),
      offsets: [],
    });
    await expect(handler()).rejects.toThrow(/invalid submission dates/);
    const input = (sesSend.mock.calls[0][0] as SendRawEmailCommand).input;
    expect(Buffer.from(input.RawMessage!.Data!).toString("utf8")).toContain("INCOMPLETE");
  });
});
