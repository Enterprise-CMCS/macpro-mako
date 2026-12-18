import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";

import { createMacproAppianDailyReport } from "./macpro-appian-daily-report";

function synth(stage: string) {
  const app = new cdk.App();
  const stack = new cdk.Stack(app, `Report${stage}`, {
    env: { account: "123456789012", region: "us-east-1" },
  });
  const vpc = new cdk.aws_ec2.Vpc(stack, "Vpc", {
    maxAzs: 2,
    natGateways: 0,
    subnetConfiguration: [{ name: "private", subnetType: cdk.aws_ec2.SubnetType.PRIVATE_ISOLATED }],
  });
  createMacproAppianDailyReport(stack, {
    stage,
    project: "mako",
    brokerString: "broker:9094",
    indexNamespace: stage,
    openSearchDomainArn: "arn:aws:es:us-east-1:123456789012:domain/test",
    openSearchDomainEndpoint: "search-test.example.com",
    reportBucket: new cdk.aws_s3.Bucket(stack, "Reports"),
    emailAddressLookupSecretName: "emailAddresses", // pragma: allowlist secret
    alertsTopic: new cdk.aws_sns.Topic(stack, "Alerts"),
    vpc,
    privateSubnets: vpc.isolatedSubnets,
    lambdaSecurityGroup: new cdk.aws_ec2.SecurityGroup(stack, "SecurityGroup", { vpc }),
  });
  return Template.fromStack(stack);
}

describe("nonproduction MacPro Appian report infrastructure", () => {
  for (const stage of ["production", "feature-report"]) {
    it(`creates no report resources on ${stage}`, () => {
      const template = synth(stage);
      template.resourceCountIs("AWS::Lambda::Function", 0);
      template.resourceCountIs("AWS::Lambda::EventSourceMapping", 0);
      template.resourceCountIs("AWS::Scheduler::Schedule", 0);
    });
  }

  it.each([
    ["main", "MACPROTEST1"],
    ["val", "MACPROVAL0"],
    ["macpro-appian-daily-report", "MACPROTEST1"],
  ])("adds isolated replay consumers and a daily report on %s for %s", (stage, schema) => {
    const template = synth(stage);
    template.resourceCountIs("AWS::Lambda::Function", 2);
    template.resourceCountIs("AWS::Lambda::EventSourceMapping", 2);
    template.resourceCountIs("AWS::StepFunctions::StateMachine", 0);
    const policies = JSON.stringify(template.findResources("AWS::IAM::Policy"));
    expect(policies).toContain(`/macpro-appian-daily-report/${stage}/*`);
    if (stage !== "main") {
      expect(policies).not.toContain("/macpro-appian-daily-report/main/*");
    }
    template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      Topics: ["aws.ksqldb.seatool.agg.State_Plan"],
      StartingPosition: "TRIM_HORIZON",
    });
    template.hasResourceProperties("AWS::Lambda::EventSourceMapping", {
      Topics: ["aws.appian.cmcs.MCP_SPA_PCKG"],
      StartingPosition: "TRIM_HORIZON",
    });
    template.hasResourceProperties("AWS::Scheduler::Schedule", {
      ScheduleExpression: "cron(0 8 * * ? *)",
      ScheduleExpressionTimezone: "America/New_York",
      State: "ENABLED",
      Target: { RetryPolicy: { MaximumRetryAttempts: 0 }, DeadLetterConfig: Match.anyValue() },
    });
    template.hasResourceProperties("AWS::Lambda::Function", {
      FunctionName: `mako-${stage}-api-runMacproAppianDailyReport`,
      ReservedConcurrentExecutions: 1,
      Environment: {
        Variables: Match.objectLike({
          STAGE_NAME: stage,
          MACPRO_APPIAN_SOURCE_SCHEMA: schema,
        }),
      },
    });
    template.hasResourceProperties("AWS::CloudWatch::Alarm", {
      Namespace: "OneMAC/MacproAppianDailyReport",
      MetricName: "ReportAccepted",
      TreatMissingData: "breaching",
      ComparisonOperator: "LessThanThreshold",
    });
    template.hasResourceProperties("AWS::Lambda::EventInvokeConfig", {
      MaximumRetryAttempts: 0,
      DestinationConfig: { OnFailure: { Destination: Match.anyValue() } },
    });
  });
});
