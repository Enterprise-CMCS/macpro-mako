# MacPro Appian / SEA Tool daily diagnostic report

## Scope and safety

This feature provisions resources only for OneMAC `main` (shared dev), `val`,
and the dedicated `macpro-appian-daily-report` ephemeral dev validation stage.
Both handlers reject production and every other feature stage at runtime.
There is no production activation or per-package Step Function.

The expected source schema is `MACPROTEST1` for shared/ephemeral dev and
`MACPROVAL0` for val. Re-verify the actual upstream connector configuration
before certification. Allowing val in code does not deploy the main-based
feature branch over val: promote and review through the normal val path.

The existing OneMAC missing-record escalation, status-mismatch report, and
`seatool-compare` individual alerts are unchanged. This report never looks up
submission-user recipients or falls back to existing business mailboxes.

Source projections are independent of OneMAC's main index, whose package
visibility filters make it unsuitable as a complete SEA Tool presence list:

| Source                 | Topic                               | Projection                        | Consumer group                                   |
| ---------------------- | ----------------------------------- | --------------------------------- | ------------------------------------------------ |
| MacPro Appian packages | `aws.appian.cmcs.MCP_SPA_PCKG`      | `<indexNamespace>macproappian`    | `--mako--<stage>--macpro-appian-report-packages` |
| Full SEA Tool presence | `aws.ksqldb.seatool.agg.State_Plan` | `<indexNamespace>seatoolpresence` | `--mako--<stage>--macpro-appian-report-seatool`  |

These are operational Kafka projections, **not direct database queries**.
Consumer catch-up does not prove that the upstream JDBC/source connector is
healthy or that historical records have all been published.

## Configuration and initial bootstrap

Before authorized deployment, an operator must configure the
existing `emailAddresses` Secrets Manager secret. Preserve its other fields and
the existing `sourceEmail`; add only:

```json
{
  "macproAppianDailyReport": {
    "to": ["approved-observer@example.com"],
    "ready": false
  }
}
```

Replace the example address with the approved diagnostic recipient(s). Add QA
and helpdesk only after their exact addresses and authorization are confirmed.
Do not commit real addresses or change `osgEmail`, `chipInbox`, or other shared
recipient keys. A missing/invalid configuration fails without sending mail.

The new consumer groups deliberately start at `TRIM_HORIZON`. Reusing an
existing group resumes committed offsets; it does not perform a fresh replay.
The consumers are intentionally outside `createTriggers` and reindex workflows.
Set `ready: false` before any offset reset, projection rebuild, or source/schema
change; re-certify the replacement data before enabling complete reports again.

Before setting `ready: true`, record evidence that:

1. The dev Appian connector actually selects `MACPROTEST1` and its JDBC task is
   RUNNING; verify the SEA Tool source connector/task as well.
2. Both new event-source mappings are enabled, processing successfully, and
   have committed offsets through each topic's high-water marks.
3. Retained topic history includes a complete initial source snapshot. Earliest
   retained offsets alone do **not** establish completeness. If records were
   already removed by retention, arrange an authorized source snapshot/replay
   before certification rather than accepting a smaller projection.
4. Projection counts and representative IDs reconcile to a contemporaneous
   trusted source inventory, including old SEA Tool rows, pending/empty-title
   rows, and Appian package versions/deletion flags. Do not copy investigation
   counts as permanent expected values.
5. Known matches, missing submissions younger than four days, older missing
   submissions, corrections, and SEA Tool tombstones produce the expected result.

Until certification, the daily run sends **INCOMPLETE**, not a zero-discrepancy
report. It records incomplete evidence and fails for monitoring. Neither
certification nor a live deployment has been performed merely by merging code.

### No-send bootstrap inspection

After confirming the CLI is using the intended nonproduction account, invoke
the dedicated ephemeral dev function with:

```bash
aws lambda invoke \
  --region us-east-1 \
  --function-name mako-macpro-appian-daily-report-api-runMacproAppianDailyReport \
  --cli-binary-format raw-in-base64-out \
  --payload '{"mode":"inspect"}' \
  inspection.json
```

Inspect both the invoke metadata (`FunctionError` must be absent) and response.
This explicit mode returns `INSPECTION_ONLY`, the current certification flag,
source counts/offsets, comparison results, and ID inventory digests. It works
with `ready: false`, but never sends email, writes report/sent objects, or
certifies the bootstrap. Source failures still fail the invocation.

Inventory digests are SHA-256 of unique string IDs, sorted lexicographically,
joined with LF, with no trailing LF. Reconcile them and current candidate
results against trusted source inventories; counts alone can match by accident.
Preserve the inspection evidence securely and remove local package-data files
when finished. Substitute the corresponding main/val function only after its
approved deployment.

## Daily behavior and preserved eligibility

Scheduler invokes `mako-<stage>-api-runMacproAppianDailyReport` at **8 AM
America/New_York**, including DST adjustments.

For each run, both consumers must be committed through high-water marks captured
at the start of the comparison. The handler refreshes and fully scrolls both
indices, rejecting absent/empty projections, missing offsets, timed-out/partial
searches, malformed documents, and invalid eligible submission dates. A source
failure produces an INCOMPLETE diagnostic, never a successful empty CSV.
Scroll reads and cleanup send cursor IDs in the request body so both operations
use the exact `/_search/scroll` endpoint permitted by the report role.
Quiet dev data is not treated as an outage simply because no records changed.
The two systems are not read in a single transaction; changes during a run can
appear in a later report.

An eligible Appian package retains the legacy comparison conditions:

- submission type `Official`, case-insensitive;
- SPA package ID ends in `O`, case-insensitive;
- status exactly `Submitted`, with a nonempty SPA ID;
- valid, nonfuture submission date;
- age strictly **less than 17,366,000 seconds** (approximately 201 days).

Unlike individual reminders, this diagnostic has **no four-day minimum**.
Current-version and deletion flags are shown, not newly used as exclusion rules.
Missing packages are deduplicated by normalized SPA ID, using the oldest
eligible submission for the age. Package IDs and their version/deletion flags
remain in the CSV. Age is Eastern calendar days since Appian submission.

A complete zero-discrepancy run still sends a CSV with its header. The CSV
escapes cells and neutralizes spreadsheet formulas.

## Evidence, failures, and operations

The existing attachment-archive bucket stores a restricted report prefix:

```text
macpro-appian-daily-report/<stage>/YYYY/MM/DD/
  missing-packages.csv
  summary.json
  sent.json
```

The date is Eastern. Summary evidence includes source schema, source counts,
consumer offsets, exclusions, and discrepancies. INCOMPLETE summaries do not
contain a discrepancy count. Access is through existing authenticated AWS
tools; emails do not contain public/presigned report links.

`sent.json` is written only after SES accepts the report. Reserved concurrency
one and the daily marker suppress ordinary repeat invocations. **This is not
exactly-once email delivery**: a crash or marker-write failure after SES accepts
can leave an ambiguous send. Inspect SES acceptance logs before manually
retrying; never blindly remove a marker. SES acceptance is not proof of inbox
delivery.

Automatic Scheduler and asynchronous Lambda retries are disabled to avoid
repeated diagnostics during bootstrap and ambiguous email retries. Failed
invocations/deliveries go to the feature's encrypted 14-day SQS failure queue.
CloudWatch alarms notify the existing alerts topic for:

- projection/report Lambda errors or throttles;
- visible failure-queue messages;
- absence of the daily SES-accepted report metric.

The missing-report alarm can breach during initial bootstrap or before the
first successful daily run. Resolve the cause; do not certify incomplete
sources just to clear it. Inspect the daily S3 marker as well as the metric.

Ingestion retains SEA Tool tombstone documents so delayed retries cannot
resurrect deleted presence. Ordering uses offsets for stable keyed SEA Tool
partitions and `REPLICA_TIMESTAMP` for keyless Appian messages; offsets from
different Appian partitions are not comparable. A malformed record or partial
write fails its batch and blocks catch-up rather than silently dropping data.
Escalate poison records; do not skip them to obtain a healthy report.

Appian JDBC does not publish usable physical-delete tombstones. Hard deletes
require an authorized source reconciliation/rebuild; ordinary `DLTD_FLAG`
metadata is retained and does not change legacy eligibility. SEA Tool partition
count/key routing must remain stable for offset ordering. Repartitioning or
source timestamp resets require a new, reconciled projection/bootstrap.

## Post-merge dev acceptance and later rollout

With explicit approval for deployment, configuration, and test sends:

1. Complete bootstrap certification above with `ready: false`.
2. Verify an INCOMPLETE diagnostic contains no healthy discrepancy count and
   reaches only configured observers; confirm failure evidence/queue/alarms.
3. Certify the source snapshot, set `ready: true`, and verify a successful report
   against a same-time independent source comparison.
4. Verify a missing record appears before day four, correction removes it,
   an empty discrepancy set still emails a CSV, and same-day repeats are skipped.
5. Exercise a controlled failed-source/partial-write case in dev, confirming no
   successful zero result. Restore ingestion and verify recovery.
6. Observe the actual scheduled daily run, S3 evidence, SES acceptance, and inbox
   delivery; confirm existing individual alert routing is unchanged.

Val requires reviewed promotion/deployment, its own source/config/retention
certification, and approved observer recipients. Production remains blocked in
code and requires a separate reviewed activation change. The investigated
production schema was `MACPROP`; re-verify at rollout. Do not disable or replace
production individual alerts in this phase.
