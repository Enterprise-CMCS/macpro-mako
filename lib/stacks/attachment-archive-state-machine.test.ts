import * as cdk from "aws-cdk-lib";
import { Template } from "aws-cdk-lib/assertions";
import { describe, expect, it } from "vitest";

import {
  ATTACHMENT_ARCHIVE_WORKER_COMMAND,
  ATTACHMENT_ARCHIVE_WORKER_TASK_TIMEOUT,
  createAttachmentArchiveStateMachine,
} from "./attachment-archive-state-machine";
import {
  FALCON_APP_ENTRY_POINT,
  FALCON_INIT_CONTAINER_NAME,
  FALCON_INIT_ENTRY_POINT,
  FALCON_MOUNT_PATH,
  FALCON_VOLUME_NAME,
} from "./falcon-container";

function createInlineLambda(
  stack: cdk.Stack,
  id: string,
  functionName: string,
): cdk.aws_lambda.Function {
  return new cdk.aws_lambda.Function(stack, id, {
    runtime: cdk.aws_lambda.Runtime.NODEJS_22_X,
    handler: "index.handler",
    code: cdk.aws_lambda.Code.fromInline("exports.handler = async () => ({ status: 'ok' });"),
    functionName,
  });
}

function buildTemplate(): Template {
  const app = new cdk.App();
  const stack = new cdk.Stack(app, "AttachmentArchiveStateMachineTest", {
    env: {
      account: "123456789012",
      region: "us-east-1",
    },
  });
  const vpc = new cdk.aws_ec2.Vpc(stack, "Vpc", {
    maxAzs: 1,
    natGateways: 0,
  });
  const lambdaSecurityGroup = new cdk.aws_ec2.SecurityGroup(stack, "LambdaSecurityGroup", {
    vpc,
  });

  createAttachmentArchiveStateMachine(stack, {
    project: "mako",
    stage: "main",
    stack: "api",
    vpc,
    privateSubnets: vpc.privateSubnets,
    lambdaSecurityGroup,
    attachmentsBucketArn: "arn:aws:s3:::mako-main-attachments-123456789012",
    sharedAttachmentReadBucketArn: "arn:aws:s3:::mako-main-attachments-123456789012",
    legacyMirrorBucketArns: [
      "arn:aws:s3:::mako-main-legacy-attachments-123456789012",
      "arn:aws:s3:::mako-main-legacy-attachmentsbucket-123456789012",
    ],
    archiveWriteBucketArn: "arn:aws:s3:::mako-main-attachment-archives-123456789012",
    legacyS3AccessRoleArn: "arn:aws:iam::123456789012:role/test-legacy-role",
    legacyAttachmentBucketMap: "{}",
    archiveWorkerImage: cdk.aws_ecs.ContainerImage.fromRegistry(
      "public.ecr.aws/docker/library/alpine:latest",
    ),
    markAttachmentArchiveFailedLambda: createInlineLambda(
      stack,
      "MarkAttachmentArchiveFailed",
      "mako-main-api-markAttachmentArchiveFailed",
    ),
    validateAttachmentArchiveLambda: createInlineLambda(
      stack,
      "ValidateAttachmentArchive",
      "mako-main-api-validateAttachmentArchive",
    ),
  });

  return Template.fromStack(stack);
}

describe("Attachment archive state machine", () => {
  it("renders a 15 minute task timeout and preserves the failure catch path", () => {
    const template = buildTemplate();
    const stateMachines = template.findResources("AWS::StepFunctions::StateMachine", {
      Properties: {
        StateMachineName: "mako-main-api-attachment-archive",
      },
    });
    const stateMachine = Object.values(stateMachines)[0] as {
      Properties?: {
        DefinitionString?: {
          "Fn::Join"?: [string, Array<string | Record<string, unknown>>];
        };
      };
    };
    expect(stateMachine).toBeDefined();
    const definitionParts = stateMachine.Properties?.DefinitionString?.["Fn::Join"]?.[1] || [];
    const definitionString = definitionParts
      .map((part) => (typeof part === "string" ? part : JSON.stringify(part)))
      .join("");

    expect(ATTACHMENT_ARCHIVE_WORKER_TASK_TIMEOUT.toSeconds()).toBe(900);
    expect(definitionString).toContain('"RunAttachmentArchiveWorkerTask"');
    expect(definitionString).toContain('"TimeoutSeconds":900');
    expect(definitionString).toContain('"Next":"MarkAttachmentArchiveFailedTask"');
    expect(definitionString).toContain('"ErrorEquals":["States.ALL"]');
  });

  it("wraps the archive worker with the CrowdStrike Falcon sensor using ECS secret injection", () => {
    const template = buildTemplate();
    template.resourceCountIs("AWS::SecretsManager::Secret", 0);

    const taskDefinition = Object.values(template.findResources("AWS::ECS::TaskDefinition"))[0] as {
      Properties: {
        RuntimePlatform: Record<string, string>;
        Volumes: Array<Record<string, unknown>>;
        ContainerDefinitions: Array<Record<string, any>>;
      };
    };
    const { ContainerDefinitions, RuntimePlatform, Volumes } = taskDefinition.Properties;
    expect(RuntimePlatform).toEqual({
      CpuArchitecture: "X86_64",
      OperatingSystemFamily: "LINUX",
    });
    expect(Volumes).toEqual([{ Name: FALCON_VOLUME_NAME }]);

    const init = ContainerDefinitions.find((c) => c.Name === FALCON_INIT_CONTAINER_NAME);
    expect(init).toMatchObject({
      Image: "{{resolve:secretsmanager:crowdstrike/falcon:SecretString:image::}}",
      Essential: false,
      User: "0:0",
      ReadonlyRootFilesystem: true,
      EntryPoint: [...FALCON_INIT_ENTRY_POINT],
      MountPoints: [
        { ContainerPath: FALCON_MOUNT_PATH, ReadOnly: false, SourceVolume: FALCON_VOLUME_NAME },
      ],
    });

    const worker = ContainerDefinitions.find((c) => c.Name === "AttachmentArchiveWorkerContainer");
    expect(worker?.EntryPoint).toEqual([...FALCON_APP_ENTRY_POINT]);
    expect(worker?.Command).toEqual([...ATTACHMENT_ARCHIVE_WORKER_COMMAND]);
    expect(worker?.LinuxParameters).toEqual({ Capabilities: { Add: ["SYS_PTRACE"] } });
    expect(worker?.DependsOn).toEqual([
      { ContainerName: FALCON_INIT_CONTAINER_NAME, Condition: "COMPLETE" },
    ]);
    expect(worker?.MountPoints).toEqual([
      { ContainerPath: FALCON_MOUNT_PATH, ReadOnly: true, SourceVolume: FALCON_VOLUME_NAME },
    ]);
    expect(worker?.Environment).toEqual(
      expect.arrayContaining([
        { Name: "TZ", Value: "America/New_York" },
        {
          Name: "FALCON_TAGS",
          Value: "onemac,main,mako-main-api-attachment-archive",
        },
      ]),
    );
    expect(worker?.Environment).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          Name: "FALCONCTL_OPTS",
        }),
      ]),
    );
    const secretNames = worker?.Secrets?.map((secret: { Name: string }) => secret.Name);
    expect(secretNames).toEqual(
      expect.arrayContaining(["FALCON_CID", "FALCON_PROVISIONING_TOKEN"]),
    );
    const secretsJson = JSON.stringify(worker?.Secrets);
    expect(secretsJson).toContain("crowdstrike/falcon:cid::");
    expect(secretsJson).toContain("crowdstrike/falcon:provisioningToken::");
  });
});
