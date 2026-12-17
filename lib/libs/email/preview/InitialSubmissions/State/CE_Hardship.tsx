import { CE_ATTACHMENT_LABELS } from "shared-types";

import { CeHardshipStateEmail } from "../../../content/newSubmission/emailTemplates";
import * as attachments from "../../../mock-data/attachments";
import { emailTemplateValue } from "../../../mock-data/new-submission";

const CeHardshipStateEmailPreview = () => {
  return (
    <CeHardshipStateEmail
      variables={{
        ...emailTemplateValue,
        id: "CO-CE-26-001",
        state: "CO",
        event: "ce-record-submitted",
        operationType: "CE_RECORD_SUBMITTED",
        authority: "CE_HARDSHIP_EXCEPTION",
        hardshipKind: "CE_UNEMPLOYMENT",
        actionType: "New",
        attachments: {
          ceTemplate: { ...attachments.coverLetter, label: CE_ATTACHMENT_LABELS.ceTemplate },
          other: { ...attachments.other, label: CE_ATTACHMENT_LABELS.other },
        },
      }}
    />
  );
};

export default CeHardshipStateEmailPreview;
