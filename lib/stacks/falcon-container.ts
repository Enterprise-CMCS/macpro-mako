import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";

/**
 * Existing account secret (JSON keys: cid, provisioningToken, image).
 * This app does not create or manage it. Values are resolved by CloudFormation
 * at deploy time via dynamic references, so synth never calls Secrets Manager.
 */
export const FALCON_SECRET_ID = "crowdstrike/falcon"; // pragma: allowlist secret

export const FALCON_SENSOR_APPLICATION_TAG = "onemac";
export const FALCON_VOLUME_NAME = "crowdstrike-falcon-volume";
export const FALCON_INIT_CONTAINER_NAME = "crowdstrike-falcon-init-container";
export const FALCON_MOUNT_PATH = "/tmp/CrowdStrike";
export const FALCON_CID_ENV = "FALCON_CID";
export const FALCON_PROVISIONING_TOKEN_ENV = "FALCON_PROVISIONING_TOKEN";
export const FALCON_TAGS_ENV = "FALCON_TAGS";

/** x86_64 init command produced by the Falcon container patcher. */
export const FALCON_INIT_ENTRY_POINT = [
  "/bin/bash",
  "-c",
  "chmod u+rwx /tmp/CrowdStrike && mkdir -p /tmp/CrowdStrike/rootfs/lib  && cp -r /bin /etc /lib64 /usr /entrypoint-ecs.sh /tmp/CrowdStrike/rootfs && chmod -R a=rX /tmp/CrowdStrike",
] as const;

/** x86_64 Falcon wrapper. It assembles FALCONCTL_OPTS from ECS-injected secrets at startup. */
export const FALCON_APP_ENTRY_POINT = [
  "/bin/bash",
  "-c",
  'export FALCONCTL_OPTS="--provisioning-token=${FALCON_PROVISIONING_TOKEN} --tags=${FALCON_TAGS} --cid=${FALCON_CID}"; exec /tmp/CrowdStrike/rootfs/lib64/ld-linux-x86-64.so.2 --library-path /tmp/CrowdStrike/rootfs/lib64 /tmp/CrowdStrike/rootfs/bin/bash /tmp/CrowdStrike/rootfs/entrypoint-ecs.sh "$@"',
  "--",
] as const;

export type FalconSecretField = "cid" | "provisioningToken" | "image"; // pragma: allowlist secret

/** CloudFormation dynamic reference to one field of the Falcon secret. */
export function falconSecretField(field: FalconSecretField): string {
  return cdk.SecretValue.secretsManager(FALCON_SECRET_ID, { jsonField: field }).unsafeUnwrap();
}

/** Tags are application,environment,cluster with no spaces. */
export function falconSensorTags(stage: string, clusterName: string): string {
  return `${FALCON_SENSOR_APPLICATION_TAG},${stage},${clusterName}`;
}

export function addFalconVolume(taskDefinition: cdk.aws_ecs.TaskDefinition): void {
  taskDefinition.addVolume({ name: FALCON_VOLUME_NAME });
}

export function mountFalconVolume(
  container: cdk.aws_ecs.ContainerDefinition,
  readOnly: boolean,
): void {
  container.addMountPoints({
    containerPath: FALCON_MOUNT_PATH,
    readOnly,
    sourceVolume: FALCON_VOLUME_NAME,
  });
}

/** Non-essential init container that copies the sensor into the shared volume. */
export function addFalconInitContainer(
  taskDefinition: cdk.aws_ecs.TaskDefinition,
): cdk.aws_ecs.ContainerDefinition {
  const initContainer = taskDefinition.addContainer(FALCON_INIT_CONTAINER_NAME, {
    image: cdk.aws_ecs.ContainerImage.fromRegistry(falconSecretField("image")),
    essential: false,
    user: "0:0",
    readonlyRootFilesystem: true,
    entryPoint: [...FALCON_INIT_ENTRY_POINT],
  });
  mountFalconVolume(initContainer, false);
  return initContainer;
}

/**
 * Applies the Falcon entrypoint, sensor options, and SYS_PTRACE to an app container.
 * `command` is required because the Falcon entrypoint replaces the image entrypoint
 * and must be handed the original process to exec.
 */
export function withFalconAppSettings(
  scope: Construct,
  linuxParametersId: string,
  options: cdk.aws_ecs.ContainerDefinitionOptions & { command: string[] },
  { stage, clusterName }: { stage: string; clusterName: string },
): cdk.aws_ecs.ContainerDefinitionOptions {
  const linuxParameters =
    options.linuxParameters ?? new cdk.aws_ecs.LinuxParameters(scope, linuxParametersId);
  linuxParameters.addCapabilities(cdk.aws_ecs.Capability.SYS_PTRACE);
  const falconSecret = cdk.aws_secretsmanager.Secret.fromSecretNameV2(
    scope,
    "CrowdStrikeFalconSecret",
    FALCON_SECRET_ID,
  );
  return {
    ...options,
    entryPoint: [...FALCON_APP_ENTRY_POINT],
    environment: {
      ...options.environment,
      [FALCON_TAGS_ENV]: falconSensorTags(stage, clusterName),
    },
    secrets: {
      ...options.secrets,
      [FALCON_CID_ENV]: cdk.aws_ecs.Secret.fromSecretsManager(falconSecret, "cid"),
      [FALCON_PROVISIONING_TOKEN_ENV]: cdk.aws_ecs.Secret.fromSecretsManager(
        falconSecret,
        "provisioningToken",
      ),
    },
    linuxParameters,
  };
}

export function requireFalconInit(
  container: cdk.aws_ecs.ContainerDefinition,
  initContainer: cdk.aws_ecs.ContainerDefinition,
): void {
  container.addContainerDependencies({
    container: initContainer,
    condition: cdk.aws_ecs.ContainerDependencyCondition.COMPLETE,
  });
}

/**
 * Adds the Falcon init container, shared volume, and app wiring to a task.
 * Call this for every ECS task definition in the app.
 */
export function addFalconAppContainer(
  scope: Construct,
  id: string,
  taskDefinition: cdk.aws_ecs.TaskDefinition,
  options: cdk.aws_ecs.ContainerDefinitionOptions & { command: string[] },
  falcon: { stage: string; clusterName: string },
): cdk.aws_ecs.ContainerDefinition {
  addFalconVolume(taskDefinition);
  const initContainer = addFalconInitContainer(taskDefinition);
  const appContainer = taskDefinition.addContainer(
    id,
    withFalconAppSettings(scope, `${id}FalconLinuxParameters`, options, falcon),
  );
  mountFalconVolume(appContainer, true);
  requireFalconInit(appContainer, initContainer);
  return appContainer;
}
