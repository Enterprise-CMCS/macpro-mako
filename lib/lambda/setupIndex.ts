import { Handler } from "aws-lambda";
import * as os from "libs/opensearch-lib";
import { opensearch } from "shared-types";

export const handler: Handler = async (event, __, callback) => {
  const response = {
    statusCode: 200,
  };
  let errorResponse = null;
  try {
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}main`,
      update: {
        approvedEffectiveDate: { type: "date" },
        changedDate: { type: "date" },
        correlationId: { type: "keyword" },
        createdByUserId: { type: "keyword" },
        deleted: { type: "boolean" },
        finalDispositionDate: { type: "date" },
        proposedDate: { type: "date" },
        raiId: { type: "keyword" },
        raiName: { type: "keyword" },
        raiWithdrawnToggleDate: { type: "date" },
        spaWaiverId: { type: "keyword" },
        smartRecordType: { type: "keyword" },
        smartStatus: { type: "keyword" },
        smartStatusChangedAt: { type: "date" },
        smartAdministrativeChangedAt: { type: "date" },
        smartAdministrativePreviousId: { type: "keyword" },
        smartPackageDetailsChangedAt: { type: "date" },
        smartPackageDetailFieldChangedAt: {
          properties: {
            subject: { type: "date" },
            description: { type: "date" },
            typeSelections: { type: "date" },
          },
        },
        smartPackageDetailsPreviousId: { type: "keyword" },
        smartAssignmentChangedAt: { type: "date" },
        smartCpocContactId: { type: "keyword" },
        statusDate: { type: "date" },
        submissionDate: { type: "date" },
        hardshipKind: { type: "keyword" },
      },
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}draftmain`,
      update: {
        changedDate: { type: "date" },
        deleted: { type: "boolean" },
        makoChangedDate: { type: "date" },
        statusDate: { type: "date" },
        hardshipKind: { type: "keyword" },
      },
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}changelog`,
      update: {
        raiId: { type: "keyword" },
        raiName: { type: "keyword" },
        raiWithdrawnToggleDate: { type: "date" },
      },
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}types`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}subtypes`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}cpocs`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}insights`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}legacyinsights`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}users`,
    });
    await manageIndexResource({
      osDomain: event.osDomain,
      index: `${event.indexNamespace}roles`,
    });
  } catch (error: any) {
    response.statusCode = 500;
    errorResponse = error;
  } finally {
    callback(errorResponse, response);
  }
};

const manageIndexResource = async (resource: {
  osDomain: string;
  index: opensearch.Index;
  update?: object;
}) => {
  await os.createIndex(resource.osDomain, resource.index);
  if (!resource.update) return;
  await os.updateFieldMapping(resource.osDomain, resource.index, resource.update);
};
