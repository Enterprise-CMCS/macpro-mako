import { XCircleIcon } from "lucide-react";
import { ReactQueryApiError } from "shared-types";

import * as UI from "@/components";

const DEFAULT_ERROR_MESSAGE = "An error has occurred";

const resolveErrorMessage = (error: ReactQueryApiError): string => {
  const message = error?.response?.data?.message;
  return typeof message === "string" ? message : DEFAULT_ERROR_MESSAGE;
};

export const ErrorAlert = ({ error }: { error: ReactQueryApiError }) => {
  const message = resolveErrorMessage(error);
  return (
    <UI.Alert className="border-2" variant="destructive">
      <XCircleIcon className="w-6 h-6" />
      <UI.AlertTitle>Error</UI.AlertTitle>
      <UI.AlertDescription>{message}</UI.AlertDescription>
    </UI.Alert>
  );
};
