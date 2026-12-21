# Repository Guidelines

## Project Structure & Module Organization

- Root configs (`package.json`, `turbo.json`, `bunfig.toml`) coordinate shared tooling for the Bun monorepo.
- `lib/` contains reusable TypeScript packages, AWS CDK stacks, and Lambda code with co-located `__tests__` folders.
- `react-app/` hosts the Vite UI, Storybook stories, and UI tests; static assets stay under `react-app/src/assets`.
- `bin/cli/` publishes the `mako` CLI, while `mocks/` and `test/` expose MSW handlers and Playwright helpers shared across suites.

## Branching Strategy

- Name feature branches with stage-safe tokens (letters, numbers, hyphens) so `./run ui` can derive a valid stage; e.g., use `JIRAID-stage-sync` instead of `feature/JIRAID-stage-sync`.
- Avoid characters that break CDK/SSM paths (slashes, spaces, uppercase); they prevent `.env.local` from being generated and block deploys.
- When you must use an existing stage (like `main`), pass it explicitly: `./run ui --stage main`.

## Infrastructure (CDK)

- `lib/stacks/parent.ts` orchestrates the deployment: it wires networking, alerts, uploads, data, api, auth, email, and UI infra nested stacks and publishes outputs to SSM for other services.
- `lib/stacks/data.ts` provisions OpenSearch (or consumes the shared domain), Kafka consumers, and Cognito resources; it uses the shared bundling config in `lib/config/bundling-config.ts`.
- `lib/stacks/api.ts` builds API Gateway, Lambda execution roles, log groups, and Node.js handlers with VPC access, secrets, and attachments bucket permissions.
- Shared deployment knobs live in `lib/config/deployment-config.ts`; the `./run deploy --stage <stage>` wrapper synthesizes these stacks via Bun before CDK deploy.
- Run `bun run build` ahead of CDK commands to ensure Lambda bundles (and `bun.lockb`) are up to date.
- Every ECS task definition must use `addFalconAppContainer` from `lib/stacks/falcon-container.ts` (CrowdStrike Falcon sensor). It resolves the existing `crowdstrike/falcon` secret (`cid`, `provisioningToken`, `image`) for deploy: CID and provisioning token are injected through ECS `secrets`, while the image remains a deploy-time dynamic reference. The secret must exist in each target account before deploying; synth never reads it.
- Amplify is **not** provisioned in CDK; the React app only imports the Amplify JS client to talk to the Cognito user pool and API Gateway described above.

### SMART Kafka consumer operations

- A normal deploy starts the SMART event source mapping at `LATEST`.
- To reset offsets, delete the SMART event source mapping and recreate it with a new consumer group ID.
- Reusing the same consumer group resumes its committed offsets; `StartingPosition` is ignored.
- Use `TRIM_HORIZON` or `AT_TIMESTAMP` only for a deliberate replay.
- U1 is locked: do not remap or overwrite package status in this slice.
- SMART reservations stay out of every list and package detail. Completed SMART packages use the normal visibility rules.
- U8 is locked: derive the two-letter state from the uppercased ID prefix and require a known `STATE_CODES` value.
- U11 is locked: do not add SMART to reindex or `createTriggers`. Replay is manual.
- Collision handling adds only missing `spaWaiverId` and `correlationId`. There is no collision log group.

## Backend Lambdas

- `lib/lambda/index.ts` exports all handlers so the stacks can bundle them; domains are grouped under subfolders like `submit/`, `update/`, and `user-management/`.
- Core read/search handlers (`search.ts`, `getForm.ts`, `getAllForms.ts`) rely on shared utilities in `lib/lambda/libs/**` and OpenSearch helpers from `libs/opensearch-lib`.
- Submission flows (`lib/lambda/submit/*`) generate payloads, handle missing attachments, and publish Kafka events; update flows live under `lib/lambda/update/*`.
- Kafka sink processors (`sinkMain.ts`, `sinkChangelog.ts`, etc.) and maintenance jobs (`runReindex.ts`, `setupIndex.ts`) share middleware in `lib/lambda/middleware/` for auth, permissions, and normalization.
- Unit tests for each handler sit beside the source (e.g., `getAttachmentUrl.test.ts`); run `./run test --run lib/lambda` or `bun run build && bun run lint` before deploying backend changes.
- When adding a new Lambda function, also add its entry to `.agents/skills/splunk/references/source-mapping.md` so Splunk log searches can locate it.

## Build, Test, and Development Commands

Prefer the root `./run` wrapper for day-to-day tasks. It validates `direnv`, Node (from `.nvmrc`), and Bun before compiling the CLI in `bin/cli` and dispatching the requested command.

### Environment setup

- `direnv allow .` — load shared environment variables for the workspace.
- `nvm use` — switch to the Node version pinned in `.nvmrc` (`v20.17.0` at time of writing).
- `./run install` — install dependencies across packages with Bun.
- `bun run build` — compile TypeScript across workspaces before packaging Lambdas or synthesizing CDK.
- If `./run` reports `node not found` or a version mismatch, run `direnv allow .` and/or `nvm use` before retrying.

### UI workflows

- `./run ui --mocked` — run the React app against MSW handlers (starts Vite on port 5173).
- `./run ui [--stage <stage>]` — run the React app against the specified deployed API; defaults to the branch-derived stage and writes the correct `.env.local` for Amplify/Vite.
- `./run storybook [--ci|--build-only]` — build Storybook assets and optionally launch the dev server (installs Playwright Chromium first).
- `./run emails` — launch the transactional email preview server (requires AWS credentials unless mocked data is used downstream).

### Testing

- `./run test` — execute Vitest suites; add `--coverage`, `--ui`, or `--storybook` for alternate modes. Use `--run` to disable watch mode. Support file filtering: `./run test --run getReportUrl` or `./run test --run lib/lambda/specific.test.ts` (storybook mode prebuilds the UI and installs Playwright binaries).
- `./run e2e` — mocked Playwright journeys (no AWS); pass `--ui`, `--shard`, `--grep`, `--run-agents`, `--test-list[-invert]`.
- `./run e2e --deployed [--stage]` — deployed-tier journeys against the stage app; requires AWS credentials and sets `E2E_BASE_URL` from SSM.
- Journey authoring: planner → `test/specs/*.md`, generator → `test/e2e/journeys/`; heal locally only; commit `page.perform` caches so CI can replay with `runAgents: 'none'`. See `test/README.md`.
- `AGENT_MODE=mocked ./run e2e [--ui]` — run the mocked Playwright project (the CEntra spec) against `./run ui --mocked`; no AWS credentials needed.
- `bun run lint` / `bun run format:check` — enforce ESLint and Prettier; prefer `bun run format:write` when you need to apply fixes.

### Documentation and support tooling

- `./run open-app` / `./run open-kibana` — open the stage-specific application or Kibana URLs retrieved from SSM (requires MACPro AWS credentials).
- `./run logs --functionName <name> [--stage <stage>]` — tail CloudWatch logs for a tagged Lambda; interactive when multiple functions match.
- `./run get-cost [--stage <stage>]` — print the last 14 days of AWS costs for the tagged stack.

### AWS orchestration

- `./run deploy --stage <stage>` — deploy CDK infrastructure and publish the built React app to S3/CloudFront.
- `./run destroy --stage <stage> [--no-wait|--no-secgroup|--no-verify]` — tear down non-production stacks; waits for completion and cleans the security group by default.
- `./run watch [--stage <stage>]` — run `cdk watch` with stage-aware environment provisioning.

## Coding Style & Naming Conventions

- Keep types strict, prefer interfaces for exported contracts, and avoid default exports in shared packages.
- Prettier defaults (two-space indent, semicolons) and ESLint rules in `eslint.config.mjs` are the source of truth.
- Follow `camelCase` for variables, `PascalCase` for components, and `SCREAMING_SNAKE_CASE` for environment variables.

## Testing Guidelines

- Place unit tests as `*.test.ts(x)` beside source; rely on MSW fixtures in `mocks/` to isolate network calls.
- Use `./run test --storybook` for visual and axe coverage; update snapshots only after confirming UI changes.
- Playwright journeys live in `test/e2e/journeys`; capture failing artifacts from `test/playwright-reports/` or blob/HTML CI artifacts when filing issues.

## Commit & Pull Request Guidelines

- Follow Conventional Commit prefixes (`feat:`, `fix:`, `chore:`) to keep semantic-release automation intact.
- Before pushing, run `bun run lint` and `./run test`; include `cdk diff` summaries when infrastructure changes.
- Pull requests should describe context, solution, linked Jira/GitHub work, and testing evidence (logs or screenshots).

## Jira Formatting

- When creating or updating Jira work items, use real paragraphs and bullet lists so the description reads cleanly in Jira.
- Do not write literal `\n` sequences into issue text; send actual newline characters or ADF-formatted content instead.
- Keep issue descriptions concise, structured, and professional, with clear sections for context, findings, next steps, and acceptance criteria when needed.

## Security & Configuration Tips

- Store secrets outside the repo; export `AGENT_MODE`, `STAGE_NAME`, and AWS credentials through your shell profile.
- Validate infrastructure with `bun run cdk synth` prior to review and ensure IAM boundaries remain intact.

## Agents

Canonical, provider-neutral agent material lives under `.agents/`:

```text
.agents/
  agents/     # custom agents (e.g. Playwright planner, generator, healer)
  skills/     # skills (onemac-admin-*, splunk, …)
  mcp.json    # shared MCP server definitions
```

Read those paths directly. Do not look for committed copies under `.cursor`, `.claude`, `.codex`, or `.github/skills` — those directories are local/untracked wiring only.

### Skills

- Each skill is a directory with a `SKILL.md`; shared helpers/references for a suite live in a sibling `_`-prefixed folder (no `SKILL.md`).
- The `onemac-admin-*` suite performs production admin changes from a Jira ticket by invoking the three manual admin Lambdas (`updatePackage`, `submitNOSO`, `submitSplitSPA`). Each gathers values from the ticket (asking for gaps), shows the exact payload, requires a verbatim `Is it okay?` confirmation, invokes via `.agents/skills/_onemac-admin-common/scripts/invoke-admin-lambda.sh` (uses the production OneMAC profile from the `ONEMAC_ADMIN_PROFILE` env var or an explicit `--profile`, else the AWS default profile), handles the delete-first collision fix, and drafts the SEATool-save ticket comment for approval. Shared flow: `.agents/skills/_onemac-admin-common/references/workflow.md`.
  - `onemac-admin-update-id` — change/renumber a package id (delete-first when the target id exists).
  - `onemac-admin-delete-package` — delete a package (removes the OpenSearch doc; leaves a recoverable `-del` copy).
  - `onemac-admin-recover-package` — recover a `-del` package.
  - `onemac-admin-update-fields` — update field values (date fields must be epoch-ms).
  - `onemac-admin-submit-split-spa` — create the next Medicaid Split SPA.
  - `onemac-admin-submit-noso` — add a SEATool/MMDL package to OneMAC (NOSO).
- These admin skills set `disable-model-invocation: true`, so invoke them by name.
- Splunk log helpers: `.agents/skills/splunk/` (see that skill’s `SKILL.md` and `references/source-mapping.md`).

### Local provider symlinks (untracked)

When a tool only scans its own directory, create local symlinks (do not commit them):

```bash
mkdir -p .cursor .claude
ln -sfn ../.agents/skills .cursor/skills
ln -sfn ../.agents/agents .cursor/agents
ln -sfn ../.agents/mcp.json .cursor/mcp.json
ln -sfn ../.agents/skills .claude/skills
ln -sfn ../.agents/agents .claude/agents
ln -sfn ../.agents/skills .github/skills
```

Codex and any agent that follows this file use `.agents` with no symlink.

## Learned User Preferences

- Create feature branches off `main` (or off `val` when the change is meant to land in val first), named after the Jira ticket (e.g. `oy2-41211`); never commit directly to `production`.
- When executing an attached plan, do not edit the plan file itself.
- Enterprise JIRA (OY2/OMO): use https://jiraent.cms.gov; Confluence: https://confluenceent.cms.gov
- Show draft JIRA comments for approval before posting or transitioning tickets.
- JIRA or CSV review-only requests: assess and report only; do not implement fixes unless explicitly asked.
- Production is read-only unless the user explicitly permits changes; before any mutating command, show the exact command/payload (function, profile, stage) and wait for consent.
- Draft emails, Teams messages, and other external replies for the user to copy and send; do not send them.
- Harness spec and plan packets should use relative links only, never local absolute file paths.
- Do not record environment-specific AWS CLI profile names (OneMAC/BigMAC) in `AGENTS.md` or any committed file; keep such environment-specific details only in personal/untracked agent memory.
- Prefer loading email addresses from the existing `emailAddresses` SSM secret rather than hardcoding them in Lambdas or stacks.
- Prefer lean Playwright E2E focused on critical journeys; quarantine intermittent failures immediately (do not ignore failing tests) to protect pipeline trust.
- For selective production releases, cut the branch from `production` and cherry-pick only the intended commits (do not merge all of `val`); before merge, review the full diff for new AWS resources, IAM, and any secrets/permissions the code assumes but does not create; afterward merge `production` back into `val` to reconcile history.

## Learned Workspace Facts

- `proposedEffectiveDate` in Mako/Kafka events is epoch milliseconds; legacy OneMAC records use ISO strings. OpenSearch and the UI use `proposedDate`, which may still be either format depending on source. Date consumers should read `proposedDate` first, then `draft.data.proposedEffectiveDate`; format in UTC and treat numeric values below `1e12` as seconds when normalizing.
- Mocked journey E2E sets `globalThis.__MAKO_E2E__` so the app skips browser MSW/`setMockUsername` (Playwright + `@msw/playwright` own network); Cognito seed users live under `lib/users/`; flaky tests are listed in `test/quarantine.txt` / `@quarantine` rather than ignored.
- SEATool reference tables and TypeScript types live under `lib/packages/shared-types/seatool-tables/`.
- Environment promotion typically follows `main` → `val` → `production` (for example attachment archive rollouts).
- Before (or as part of) promoting SMART to `val`/`production`, run `bun run bootstrap:bigmac-error-queue` for that pair (`--pair val` / `--pair production`) so `mako-val` / `mako-production` get `bigmacErrorQueueUrl` and `bigmacErrorQueueArn`, then redeploy so `sinkSmart` receives `BIGMAC_ERROR_QUEUE_URL`. Prefer doing secrets before the merge; a secret-only change does not update the Lambda until redeploy. Optional keys: synth succeeds without them, but SMART ingest errors will not reach BigMAC until both are set and the stage is redeployed. Use `--ensure-producer-secret` so OneMAC is in `bigmac/{stage}/sqsProducerAccounts`.
- OneMAC Kafka topics include SMART `aws.mulesoft.onemac.events` (record key must equal payload `id`; envelope `origin` is exactly `"SMART"`, not `source`) and CEntra on the existing CDC topic `aws.onemac.migration.cdc` (same produce path as SPA/waiver; distinguish by `event` / `authority`). Stages `main`/`val`/`production` use unprefixed names; other stages prepend `--mako--<stage>--`. OneMAC produces with kafkajs (or the current equivalent); MuleSoft/Salesforce connect to topics themselves—do not build a OneMAC→Salesforce sink in the sibling connector repos for CEntra. OneMAC sends one confirmation email to the state submitter for `ce-record-submitted` and none for `ce-subsequent-documents` (`processEmails` skips it); submission payloads include `submitterName` and `submitterEmail` so downstream systems can notify the state submitter if they choose. Leave form intro copy that mentions a confirmation email for now.
- CENTRA `additionalInformation` is optional (string or null) on initial submit (`ce-record-submitted`) and required non-whitespace on subsequent documents (`ce-subsequent-documents`). Requirement is by event type, not by which attachment slots (Short-Term Hardship Request vs Other Supporting Documentation) are used.
- In OpenSearch package docs, OneMAC writes `changedDate` while SEA Tool ingest writes `changed_date` (from `STATE_PLAN.CHANGED_DATE`); a SEA Tool update is skipped when `changed_date` is earlier than OneMAC `changedDate`, and a missing `changed_date` means no matching SEA Tool record has merged.
- The SEA Tool missing-record escalation (`lib/lambda/seatool-missing-record/*`, handler `runSeatoolMissingRecordEscalation.ts`, scheduled 8:00 AM America/New_York by `lib/stacks/seatool-missing-record-escalation.ts`) emails submitted OneMAC packages (including `Submitted - Intake Needed`) that still have no `changed_date` once they are at least 4 Eastern calendar days old (`isPastMissingRecordCadence`, `MIN_CALENDAR_DAYS_SINCE_SUBMIT=4`); it excludes drafts, deleted records, temporary extensions, SMART reservations, and `ZZ`/`ZT` ids. Production sends one email per package (Medicaid SPA/waiver → `osgEmail`, CHIP SPA → `chipInbox`, CC `seatoolHelpdesk` and `dpoApprover`); other stages send one digest per authority to only `seatoolMissingRecordTo` from the `emailAddresses` secret. `osgEmail` and `chipInbox` also feed other submission emails, so do not redirect this job by rewriting them.
- Attachment downloads/archives require the S3 object's scan tag to be `CLEAN`; the bucket blocks `s3:GetObject` for any non-`CLEAN` tag (only the scanner role is exempt), and an extension/content mismatch is tagged `EXTMISMATCH` (e.g. a `.docx` that is actually a PDF), which re-scanning the same object cannot fix. Archive current state lives at `package/<id>/all/current.json` and `package/<id>/section/<sectionId>/current.json`. `ATTACHMENT_NOT_CLEAN` failures are terminal until the source is fixed; other FAILED archives (e.g. timeouts) rebuild on the next download. Scan-pending retries use `forwardAttachmentArchiveRetries` and a dedicated FIFO retry queue (FIFO rejects per-message `DelaySeconds`).
- Three admin Lambdas are invoked manually (direct-invoke payload `{"body": {...}}`, API-Gateway-style `{statusCode, body}` response, names `mako-<stage>-api-<fn>` in `us-east-1`): `updatePackage` (actions `update-id`, `delete`, `recover`, `update-values`), `submitNOSO`, and `submitSplitSPA`. `update-id` returns 400 `This ID already exists` when the target id exists, and no longer looks up package type; it now enforces only a basic id-shape check (uppercase `^[A-Z]{2}-...`) rather than the full per-type format, so the caller supplies a correctly formatted id, so legacy (`OneMACLegacy`) and pending-RAI packages whose submission event can't be derived from the changelog can now be renumbered; `submitNOSO` fails only if an existing record's origin is `OneMAC` (SEATool-origin re-submits); `submitSplitSPA` never collides but auto-increments the `-A..-Z` suffix. A `delete` admin change physically removes the OpenSearch doc, so the standard conflict fix is delete the colliding id, wait for the sink, then retry.
- Deploy workflow jobs run in a GitHub environment named after the branch: `main` requires a reviewer, `val` and `production` use deployment branch policies with no required reviewer, feature-branch environments are unprotected, and Lint/Prettier run without a GitHub environment.
- Production OpenSearch domains are VPC-only (no public endpoint); the `aws opensearch` CLI manages only the domain, not the data plane, so reading/writing documents requires a SigV4-signed HTTPS request from inside the VPC. Indices are named `<namespace><baseIndex>` with no separator (e.g. `productionmain`, `productionchangelog`).
