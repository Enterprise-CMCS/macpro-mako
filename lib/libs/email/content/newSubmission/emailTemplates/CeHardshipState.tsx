import { CommonEmailVariables, Events } from "shared-types";

import {
  Attachments,
  BasicFooter,
  LoginInstructions,
  PackageDetails,
} from "../../email-components";
import { BaseEmailTemplate } from "../../email-templates";

export const CeHardshipStateEmail = (props: {
  variables: Events["CeRecordSubmitted"] & CommonEmailVariables;
}) => {
  const variables = props.variables;
  const previewText = `Medicaid Community Engagement Hardship Request ${variables.id} Submitted`;
  const heading =
    "The OneMAC Submission Portal received a Medicaid Community Engagement Hardship Request submission:";

  return (
    <BaseEmailTemplate
      previewText={previewText}
      heading={heading}
      applicationEndpointUrl={variables.applicationEndpointUrl}
      footerContent={<BasicFooter />}
    >
      <LoginInstructions
        appEndpointURL={variables.applicationEndpointUrl}
        useThisLink
        onSpaTab
        omitEua
      />
      <PackageDetails
        details={{
          State: variables.territory,
          Name: variables.submitterName,
          Email: variables.submitterEmail,
          "Community Engagement Hardship Request ID": variables.id,
          Summary: variables.additionalInformation || "No additional information",
        }}
      />
      <Attachments attachments={variables.attachments} />
    </BaseEmailTemplate>
  );
};
