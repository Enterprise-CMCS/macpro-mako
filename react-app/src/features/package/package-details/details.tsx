import { ReactNode, useState } from "react";
import { Authority, opensearch, SEATOOL_STATUS } from "shared-types";
import {
  formatActionType,
  formatDateToET,
  formatDateToUTC,
  isCmsUser,
  isHelpDeskUser,
  isStateUser,
} from "shared-utils";

import { OneMacUser } from "@/api/useGetUser";
import { BLANK_VALUE } from "@/consts";
import { convertStateAbbrToFullName } from "@/utils";
import {
  formatHardshipKindLabel,
  formatPackageAuthorityLabel,
  isCeHardshipException,
  readCentraHardshipKind,
} from "@/utils/centra";

type ReviewTeamListProps = {
  reviewTeam: opensearch.main.Document["reviewTeam"];
};

const ReviewTeamList = ({ reviewTeam = [] }: ReviewTeamListProps) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const displayTeam = isExpanded ? reviewTeam : reviewTeam.slice(0, 3);

  if (displayTeam.length === 0) {
    return BLANK_VALUE;
  }

  return (
    <ul>
      {displayTeam.map((reviewer, idx) => (
        <li key={`reviewteam-ul-${reviewer.name}-${idx}`}>{reviewer.name}</li>
      ))}
      {reviewTeam.length > 3 && (
        <li className={"text-xs text-sky-700 hover:cursor-pointer"}>
          <button onClick={() => setIsExpanded(!isExpanded)}>
            {isExpanded ? "Show less" : "Show more"}
          </button>
        </li>
      )}
    </ul>
  );
};

export type LabelAndValue = {
  label: string;
  value: ReactNode;
  canView?: boolean;
  className?: string;
};

type GetLabelAndValueFromSubmission = (
  submission: opensearch.main.Document,
  user: OneMacUser,
  chipFlagEnabled: boolean,
) => LabelAndValue[];

const getDraftWaiverNumber = (submission: opensearch.main.Document) => {
  const draftData = submission.draft?.data as Record<string, unknown> | undefined;
  const nestedWaiverNumber = (
    draftData?.ids as { validAuthority?: { waiverNumber?: unknown } } | undefined
  )?.validAuthority?.waiverNumber;
  const directWaiverNumber = draftData?.waiverNumber;

  if (typeof nestedWaiverNumber === "string" && nestedWaiverNumber.trim()) {
    return nestedWaiverNumber;
  }

  return typeof directWaiverNumber === "string" && directWaiverNumber.trim()
    ? directWaiverNumber
    : undefined;
};

const getDraftTitle = (submission: opensearch.main.Document) => {
  const draftTitle = submission.draft?.data?.title;

  return typeof draftTitle === "string" && draftTitle.trim() ? draftTitle : undefined;
};

const fullWidthFormattedTextClassName = "sm:col-span-2";
const formatMemoText = (value: string | null | undefined) =>
  value ? <p className="whitespace-pre-line break-words">{value}</p> : BLANK_VALUE;

export const getSubmissionDetails: GetLabelAndValueFromSubmission = (
  submission,
  { user },
  chipFlagEnabled,
) => {
  const isEligibilityChipSubmissionType = submission.event === "new-chip-details-submission";
  const chipSubmissionTypeFromDraftData = submission.draft?.data?.chipSubmissionType;

  const hasChipSubmissionType =
    (Array.isArray(submission.chipSubmissionType) && submission.chipSubmissionType.length > 0) ||
    (Array.isArray(chipSubmissionTypeFromDraftData) && chipSubmissionTypeFromDraftData.length > 0);
  const amendmentTitle = submission.title ?? getDraftTitle(submission);
  const shouldShowAmendmentTitle = submission.event === "app-k" || amendmentTitle !== undefined;

  let chipSubmissionValue = (
    <span className="break-words">{submission.chipSubmissionType?.join(", ")}</span>
  );

  if (
    Array.isArray(chipSubmissionTypeFromDraftData) &&
    chipSubmissionTypeFromDraftData.length > 0
  ) {
    chipSubmissionValue = (
      <span className="break-words">{chipSubmissionTypeFromDraftData.join(", ")}</span>
    );
  }

  const chipSubmissionTypeField: LabelAndValue[] =
    chipFlagEnabled && (isEligibilityChipSubmissionType || hasChipSubmissionType)
      ? [
          {
            label: "CHIP Submission Type",
            value: hasChipSubmissionType ? (
              chipSubmissionValue
            ) : (
              <span className="italic text-gray-500">{BLANK_VALUE}</span>
            ),
          },
        ]
      : [];

  return [
    {
      label: "Submission ID",
      value: submission.id,
    },
    {
      label: "External System Identifier",
      value: submission.spaWaiverId ?? BLANK_VALUE,
      canView: Boolean(submission.spaWaiverId) && (isCmsUser(user) || isHelpDeskUser(user)),
    },
    {
      label: "Authority",
      value: formatPackageAuthorityLabel(submission.authority),
      canView: !isCeHardshipException(submission.authority),
    },
    {
      label: "Request Type",
      value: formatHardshipKindLabel(readCentraHardshipKind(submission)),
      canView: isCeHardshipException(submission.authority),
    },
    {
      label: "Action Type",
      value: formatActionType(submission.actionType),
      canView: ([Authority["1915b"], Authority["1915c"]] as string[]).includes(
        submission.authority,
      ),
    },
    {
      label: "State",
      value: convertStateAbbrToFullName(submission.state),
    },
    {
      label: "Amendment Title",
      value: amendmentTitle ?? BLANK_VALUE,
      canView: shouldShowAmendmentTitle,
    },
    {
      label: "Subject",
      value: formatMemoText(submission.subject),
      canView:
        isCmsUser(user) &&
        submission.actionType !== "Extend" &&
        !isCeHardshipException(submission.authority),
      className: fullWidthFormattedTextClassName,
    },
    {
      label: "Type",
      value:
        submission.types && submission.types.length ? (
          <ul className="list-disc list-outside pl-5">
            {submission.types
              .filter((type) => type?.SPA_TYPE_ID && type?.SPA_TYPE_NAME)
              .map((type) => (
                <li className="mb-2" key={type?.SPA_TYPE_ID}>
                  {type?.SPA_TYPE_NAME}
                </li>
              ))}
          </ul>
        ) : (
          BLANK_VALUE
        ),
      canView:
        submission.actionType !== "Extend" &&
        isStateUser(user) === false &&
        !isCeHardshipException(submission.authority),
    },
    {
      label: "Subtype",
      value:
        submission.subTypes && submission.subTypes.length ? (
          <ul className="list-disc list-outside pl-5">
            {submission.subTypes
              .filter((T) => T?.TYPE_ID && T?.TYPE_NAME)
              .map((T) => (
                <li className="mb-2" key={T?.TYPE_ID}>
                  {T?.TYPE_NAME}
                </li>
              ))}
          </ul>
        ) : (
          BLANK_VALUE
        ),
      canView:
        submission.actionType !== "Extend" &&
        isStateUser(user) === false &&
        !isCeHardshipException(submission.authority),
    },
    {
      label: "Approved Initial or Renewal Number",
      value: submission.originalWaiverNumber ?? getDraftWaiverNumber(submission) ?? BLANK_VALUE,
      canView: submission.actionType === "Extend",
    },
    ...chipSubmissionTypeField,
    {
      label: isCeHardshipException(submission.authority)
        ? "Submission Date"
        : "Initial Submission Date",
      value: submission.submissionDate ? formatDateToET(submission.submissionDate) : BLANK_VALUE,
    },
    {
      label: "Latest Package Activity",
      value: submission.makoChangedDate ? formatDateToET(submission.makoChangedDate) : BLANK_VALUE,
    },
    {
      label: "Formal RAI Response Date",
      value: submission.raiReceivedDate ? formatDateToET(submission.raiReceivedDate) : BLANK_VALUE,
      // CEntra has no RAI workflow; hide the empty field for that authority.
      canView: submission.actionType !== "Extend" && !isCeHardshipException(submission.authority),
    },
  ];
};

export const getApprovedAndEffectiveDetails: GetLabelAndValueFromSubmission = (submission) => [
  {
    label: "Final Disposition Date",
    value: submission.finalDispositionDate
      ? formatDateToUTC(submission.finalDispositionDate)
      : BLANK_VALUE,
    canView: submission.actionType !== "Extend" && !isCeHardshipException(submission.authority),
  },
  {
    label: "Proposed Effective Date",
    value: (() => {
      if (
        submission.authority === "CHIP SPA" &&
        submission.seatoolStatus !== SEATOOL_STATUS.DRAFT &&
        submission.proposedDate === null
      ) {
        return BLANK_VALUE;
      }
      const proposedDateFromDraftData = submission.draft?.data?.proposedEffectiveDate;
      const draftDateValue =
        typeof proposedDateFromDraftData === "string" ||
        typeof proposedDateFromDraftData === "number"
          ? proposedDateFromDraftData
          : undefined;
      const effectiveDate = submission.proposedDate ?? draftDateValue;

      return effectiveDate ? formatDateToUTC(effectiveDate) : "-- --";
    })(),
    canView: submission.actionType !== "Extend" && !isCeHardshipException(submission.authority),
  },
  {
    label: "Approved Effective Date",
    value: submission.approvedEffectiveDate
      ? formatDateToUTC(submission.approvedEffectiveDate)
      : BLANK_VALUE,
    canView: submission.actionType !== "Extend" && !isCeHardshipException(submission.authority),
  },
];

export const getDescriptionDetails: GetLabelAndValueFromSubmission = (submission, { user }) => [
  {
    label: "Description",
    value: formatMemoText(submission.description),
    canView:
      isCmsUser(user) &&
      submission.actionType !== "Extend" &&
      !isCeHardshipException(submission.authority),
    className: fullWidthFormattedTextClassName,
  },
];

export const getSubmittedByDetails: GetLabelAndValueFromSubmission = (submission, { user }) => [
  //possibly add details new drop down here
  ...(() => {
    const isDraft = submission.seatoolStatus === SEATOOL_STATUS.DRAFT;
    const createdByName =
      submission.draft?.createdByName ??
      submission.draft?.draftOwnerName ??
      submission.submitterName;
    const canViewCreatedBy = isDraft ? isStateUser(user) || isHelpDeskUser(user) : true;

    return [
      {
        label: isDraft ? "Created By" : "Submitted By",
        value: (
          <p className="text-lg">
            {(isDraft ? createdByName : submission.submitterName) || BLANK_VALUE}
          </p>
        ),
        canView: canViewCreatedBy,
      },
      {
        label: "CPOC",
        value: <p className="text-lg">{submission.leadAnalystName || BLANK_VALUE}</p>,
        canView: submission.actionType !== "Extend" && !isCeHardshipException(submission.authority),
      },
      {
        label: "SRT",
        value: <ReviewTeamList reviewTeam={submission.reviewTeam} />,
        canView:
          isCmsUser(user) &&
          submission.actionType !== "Extend" &&
          !isCeHardshipException(submission.authority),
      },
    ];
  })(),
];
