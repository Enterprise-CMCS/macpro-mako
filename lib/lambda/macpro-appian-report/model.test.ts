import { describe, expect, it } from "vitest";

import { comparePackages, projectRecord, SOURCES } from "./model";

const now = new Date("2026-12-14T13:00:00Z");
const submitted = {
  id: "1",
  spaId: "MD-26-0001",
  spaPackageId: "MD2026MS0001O",
  submissionType: "Official",
  currentStatus: "Submitted",
  submissionDate: "2026-12-13T13:00:00Z",
  isCurrentVersion: false,
  deleted: true,
};

describe("MacPro Appian daily report rules", () => {
  it("reports young submissions and preserves legacy version/deletion eligibility", () => {
    const report = comparePackages([submitted], new Set(), now, "main");
    expect(report.missing).toMatchObject([
      { id: submitted.spaId, daysSinceSubmit: 1, packageIds: ["1"] },
    ]);
    expect(report.eligiblePackages).toBe(1);
  });

  it("matches normalized SEA Tool IDs and deduplicates SPAs using the oldest submission", () => {
    const report = comparePackages(
      [
        submitted,
        { ...submitted, id: "2", submissionDate: "2026-12-09T13:00:00Z" },
        { ...submitted, id: "3", spaId: "MD-26-0002" },
      ],
      new Set(["MD-26-0002"]),
      now,
      "main",
    );
    expect(report.missing).toMatchObject([
      { id: "MD-26-0001", packageIds: ["1", "2"], daysSinceSubmit: 5 },
    ]);
    expect(report.matchedPackages).toBe(1);
  });

  it("applies Official/suffix/Submitted rules, the exact legacy age limit and reports bad dates", () => {
    const report = comparePackages(
      [
        { ...submitted, submissionType: "Draft" },
        { ...submitted, spaPackageId: "DRAFT" },
        { ...submitted, currentStatus: "Pending" },
        { ...submitted, submissionDate: null },
        { ...submitted, submissionDate: "2027-01-01T00:00:00Z" },
        { ...submitted, submissionDate: new Date(now.getTime() - 17366000 * 1000).toISOString() },
        { ...submitted, submissionDate: new Date(now.getTime() - 17365999 * 1000).toISOString() },
      ],
      new Set(),
      now,
      "main",
    );
    expect(report).toMatchObject({
      eligiblePackages: 1,
      invalidSubmissionDates: 2,
      olderThanWindow: 1,
    });
  });

  it("counts test-state exclusions in production without suppressing dev test packages", () => {
    const pkg = { ...submitted, spaId: "ZZ-26-0001" };
    expect(comparePackages([pkg], new Set(), now, "main").missing).toHaveLength(1);
    expect(comparePackages([pkg], new Set(), now, "production")).toMatchObject({
      ignoredTestStates: 1,
      missing: [],
    });
  });

  it("projects complete SEA Tool presence without OneMAC status/title/authority filters", () => {
    expect(
      projectRecord(SOURCES.seatool.topic, '"md-26-0001"', '{"STATE_PLAN":{}}', 4, 1),
    ).toMatchObject({
      id: "MD-26-0001",
      deleted: false,
      version: 5,
    });
    expect(projectRecord(SOURCES.seatool.topic, '"md-26-0001"', null, 5, 1)).toMatchObject({
      id: "MD-26-0001",
      deleted: true,
      version: 6,
    });
  });

  it("uses the source timestamp for keyless MacPro Appian ordering, not partition offsets", () => {
    const raw = JSON.stringify({
      payload: {
        PCKG_ID: 1,
        SPA_ID: " md-26-0001 ",
        REPLICA_TIMESTAMP: 1797163200000,
        SBMSSN_DATE: 1797163200000,
      },
    });
    expect(projectRecord(SOURCES.appian.topic, null, raw, 99, 1)).toMatchObject({
      id: "1",
      spaId: "MD-26-0001",
      submissionDate: "2026-12-13T12:00:00.000Z",
      version: 1797163200000,
    });
    expect(() =>
      projectRecord(SOURCES.appian.topic, null, '{"payload":{"PCKG_ID":1}}', 1, 1),
    ).toThrow(/timestamp/i);
    expect(() => projectRecord("unexpected", null, raw, 1, 1)).toThrow(/topic/i);
  });
});
