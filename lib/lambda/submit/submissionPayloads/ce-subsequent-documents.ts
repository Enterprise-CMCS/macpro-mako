import { type APIGatewayEvent } from "aws-lambda";
import { getPackage, isActiveMainNonDraftPackage } from "libs/api/package";
import { CE_HARDSHIP_EXCEPTION_AUTHORITY, SEATOOL_STATUS } from "shared-types";
import { events } from "shared-types/events";

import { authorizeCeSubmitter } from "./authorize-ce-submitter";

export const ceSubsequentDocuments = async (event: APIGatewayEvent) => {
  if (!event.body) {
    return;
  }

  const parsedResult = events["ce-subsequent-documents"].baseSchema.safeParse(
    JSON.parse(event.body),
  );
  if (!parsedResult.success) {
    throw parsedResult.error;
  }

  const user = await authorizeCeSubmitter(event, parsedResult.data.id, parsedResult.data.state);

  const existing = await getPackage(parsedResult.data.id);
  // same condition as arUploadSubsequentDocuments; keep the two in step
  if (
    !isActiveMainNonDraftPackage(existing) ||
    existing?._source.authority !== CE_HARDSHIP_EXCEPTION_AUTHORITY ||
    existing._source.seatoolStatus !== SEATOOL_STATUS.SUBMITTED
  ) {
    throw "Item Doesn't Exist";
  }

  return events["ce-subsequent-documents"].schema.parse({
    ...parsedResult.data,
    hardshipKind: existing?._source.hardshipKind,
    submitterName: user.fullName,
    submitterEmail: user.email,
    timestamp: Date.now(),
  });
};
