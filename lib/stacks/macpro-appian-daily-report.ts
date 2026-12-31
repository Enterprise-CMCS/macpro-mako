import * as cdk from "aws-cdk-lib";
import { NodejsFunction } from "aws-cdk-lib/aws-lambda-nodejs";
import { Construct } from "constructs";
import { join } from "path";

import { commonBundlingOptions } from "../config/bundling-config";
import { reportSourceSchema, SOURCES } from "../lambda/macpro-appian-report/model";

export interface MacproAppianDailyReportProps {
  project: string;
  stage: string;
  brokerString: string;
  indexNamespace: string;
  openSearchDomainArn: string;
  openSearchDomainEndpoint: string;
  reportBucket: cdk.aws_s3.IBucket;
  emailAddressLookupSecretName: string;
  alertsTopic: cdk.aws_sns.ITopic;
  vpc: cdk.aws_ec2.IVpc;
  privateSubnets: cdk.aws_ec2.ISubnet[];
  lambdaSecurityGroup: cdk.aws_ec2.ISecurityGroup;
}

export function createMacproAppianDailyReport(
  parent: Construct,
  props: MacproAppianDailyReportProps,
): void {
  const sourceSchema = reportSourceSchema(props.stage);
  if (!sourceSchema) {
    return;
  }
  const scope = new Construct(parent, "MacproAppianDailyReport");
  const stack = cdk.Stack.of(scope);
  const deadLetterQueue = new cdk.aws_sqs.Queue(scope, "Failures", {
    encryption: cdk.aws_sqs.QueueEncryption.SQS_MANAGED,
    enforceSSL: true,
    retentionPeriod: cdk.Duration.days(14),
  });
  const sharedEnvironment = {
    STAGE_NAME: props.stage,
    indexNamespace: props.indexNamespace,
    osDomain: `https://${props.openSearchDomainEndpoint}`,
  };
  const createFunction = (id: string, environment: Record<string, string>) =>
    new NodejsFunction(scope, id, {
      functionName: `${props.project}-${props.stage}-api-${id}`,
      entry: join(__dirname, `../lambda/${id}.ts`),
      handler: "handler",
      runtime: cdk.aws_lambda.Runtime.NODEJS_22_X,
      memorySize: 1024,
      timeout: cdk.Duration.minutes(10),
      vpc: props.vpc,
      vpcSubnets: { subnets: props.privateSubnets },
      securityGroups: [props.lambdaSecurityGroup],
      bundling: commonBundlingOptions,
      environment: { ...sharedEnvironment, ...environment },
      logGroup: new cdk.aws_logs.LogGroup(scope, `${id}Logs`, {
        logGroupName: `/aws/lambda/${props.project}-${props.stage}-api-${id}`,
        retention: cdk.aws_logs.RetentionDays.ONE_YEAR,
        removalPolicy: cdk.RemovalPolicy.RETAIN,
      }),
      ...(id === "runMacproAppianDailyReport" ? { reservedConcurrentExecutions: 1 } : {}),
    });
  const sink = createFunction("sinkMacproComparison", {});
  const report = createFunction("runMacproAppianDailyReport", {
    brokerString: props.brokerString,
    emailAddressLookupSecretName: props.emailAddressLookupSecretName,
    MACPRO_APPIAN_REPORT_BUCKET_NAME: props.reportBucket.bucketName,
    MACPRO_APPIAN_SOURCE_SCHEMA: sourceSchema,
  });
  const indices = Object.values(SOURCES).map(
    (source) => `${props.openSearchDomainArn}/${props.indexNamespace}${source.index}`,
  );
  sink.addToRolePolicy(
    new cdk.aws_iam.PolicyStatement({
      actions: ["es:ESHttpPut", "es:ESHttpPost"],
      resources: indices.flatMap((index) => [index, `${index}/_bulk`]),
    }),
  );
  report.addToRolePolicy(
    new cdk.aws_iam.PolicyStatement({
      actions: ["es:ESHttpGet", "es:ESHttpPost"],
      resources: indices.flatMap((index) => [`${index}/_search`, `${index}/_refresh`]),
    }),
  );
  report.addToRolePolicy(
    new cdk.aws_iam.PolicyStatement({
      actions: ["es:ESHttpGet", "es:ESHttpPost", "es:ESHttpDelete"],
      resources: [`${props.openSearchDomainArn}/_search/scroll`],
    }),
  );
  sink.addToRolePolicy(
    new cdk.aws_iam.PolicyStatement({
      actions: ["ec2:DescribeSecurityGroups", "ec2:DescribeSubnets", "ec2:DescribeVpcs"],
      resources: ["*"],
    }),
  );
  for (const [name, source] of Object.entries(SOURCES)) {
    new cdk.aws_lambda.CfnEventSourceMapping(scope, `${name}Source`, {
      functionName: sink.functionName,
      topics: [source.topic],
      batchSize: 100,
      enabled: true,
      startingPosition: "TRIM_HORIZON",
      selfManagedKafkaEventSourceConfig: {
        consumerGroupId: `--mako--${props.stage}--${source.group}`,
      },
      selfManagedEventSource: {
        endpoints: { kafkaBootstrapServers: props.brokerString.split(",") },
      },
      sourceAccessConfigurations: [
        ...props.privateSubnets.map((subnet) => ({ type: "VPC_SUBNET", uri: subnet.subnetId })),
        {
          type: "VPC_SECURITY_GROUP",
          uri: `security_group:${props.lambdaSecurityGroup.securityGroupId}`,
        },
      ],
    });
  }
  cdk.aws_secretsmanager.Secret.fromSecretNameV2(
    scope,
    "EmailConfiguration",
    props.emailAddressLookupSecretName,
  ).grantRead(report);
  const reportPrefix = `macpro-appian-daily-report/${props.stage}/*`;
  props.reportBucket.grantRead(report, reportPrefix);
  props.reportBucket.grantPut(report, reportPrefix);
  report.addToRolePolicy(
    new cdk.aws_iam.PolicyStatement({
      actions: ["ses:SendRawEmail"],
      resources: [`arn:${stack.partition}:ses:${stack.region}:${stack.account}:identity/*`],
    }),
  );
  report.configureAsyncInvoke({
    retryAttempts: 0,
    onFailure: new cdk.aws_lambda_destinations.SqsDestination(deadLetterQueue),
  });
  const scheduleRole = new cdk.aws_iam.Role(scope, "ScheduleRole", {
    assumedBy: new cdk.aws_iam.ServicePrincipal("scheduler.amazonaws.com", {
      conditions: {
        StringEquals: { "aws:SourceAccount": stack.account },
        ArnLike: {
          "aws:SourceArn": `arn:${stack.partition}:scheduler:${stack.region}:${stack.account}:schedule-group/*`,
        },
      },
    }),
  });
  report.grantInvoke(scheduleRole);
  deadLetterQueue.grantSendMessages(scheduleRole);
  new cdk.aws_scheduler.CfnSchedule(scope, "DailySchedule", {
    name: `${props.project}-${props.stage}-macpro-appian-daily-report`,
    description:
      "Nonproduction diagnostic Appian / SEA Tool comparison; existing alerts unchanged.",
    flexibleTimeWindow: { mode: "OFF" },
    scheduleExpression: "cron(0 8 * * ? *)",
    scheduleExpressionTimezone: "America/New_York",
    state: "ENABLED",
    target: {
      arn: report.functionArn,
      roleArn: scheduleRole.roleArn,
      retryPolicy: { maximumRetryAttempts: 0 },
      deadLetterConfig: { arn: deadLetterQueue.queueArn },
      input: "{}",
    },
  });
  const alarm = (id: string, metric: cdk.aws_cloudwatch.IMetric, threshold: number) => {
    const resource = new cdk.aws_cloudwatch.Alarm(scope, id, {
      metric,
      threshold,
      evaluationPeriods: 1,
      treatMissingData: cdk.aws_cloudwatch.TreatMissingData.NOT_BREACHING,
    });
    resource.addAlarmAction(new cdk.aws_cloudwatch_actions.SnsAction(props.alertsTopic));
  };
  for (const fn of [sink, report]) {
    alarm(`${fn.node.id}Errors`, fn.metricErrors({ period: cdk.Duration.minutes(5) }), 1);
    alarm(`${fn.node.id}Throttles`, fn.metricThrottles({ period: cdk.Duration.minutes(5) }), 1);
  }
  alarm("UndeliveredReports", deadLetterQueue.metricApproximateNumberOfMessagesVisible(), 1);
  const missingReport = new cdk.aws_cloudwatch.Alarm(scope, "MissingDailyReport", {
    alarmDescription:
      "No SES-accepted Appian report in the daily window. Check bootstrap, Scheduler, DLQ, and sent marker.",
    metric: new cdk.aws_cloudwatch.Metric({
      namespace: "OneMAC/MacproAppianDailyReport",
      metricName: "ReportAccepted",
      dimensionsMap: { Stage: props.stage },
      statistic: "Sum",
      period: cdk.Duration.days(1),
    }),
    threshold: 1,
    comparisonOperator: cdk.aws_cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
    evaluationPeriods: 1,
    treatMissingData: cdk.aws_cloudwatch.TreatMissingData.BREACHING,
  });
  missingReport.addAlarmAction(new cdk.aws_cloudwatch_actions.SnsAction(props.alertsTopic));
}
