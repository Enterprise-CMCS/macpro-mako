import { useMemo } from "react";
import { opensearch, SEATOOL_STATUS, UserRoles } from "shared-types";
import { CMS_READ_ONLY_ROLES } from "shared-types/user";
import { formatDateToET, formatDateToUTC } from "shared-utils";

import { OneMacUser } from "@/api";
import { OsMainView, OsTableColumn } from "@/components";
import { BLANK_VALUE } from "@/consts";
import {
  formatHardshipKindLabel,
  formatSpaGridAuthority,
  readCentraHardshipKind,
} from "@/utils/centra";

import { CellDetailsLink, renderCellActions, renderCellDate } from "../renderCells";

const getColumns = ({ user, isCms }: OneMacUser): OsTableColumn[] => {
  if (!user || user === null) {
    return [];
  }
  const getDraftAwareSubmitterName = (data: opensearch.main.Document) =>
    data.seatoolStatus === SEATOOL_STATUS.DRAFT ? BLANK_VALUE : (data.submitterName ?? BLANK_VALUE);

  return [
    // hide actions column for: readonly,help desk
    ...(!CMS_READ_ONLY_ROLES.some((UR) => user?.role === UR)
      ? [
          {
            locked: true,
            isSystem: true,
            label: "Actions",
            cell: renderCellActions(user),
          },
        ]
      : []),
    {
      props: { className: "w-[150px]" },
      field: "id.keyword",
      label: "Package ID",
      locked: true,
      transform: (data) => data.id,
      cell: (data) => <CellDetailsLink record={data} />,
    },
    {
      field: "state.keyword",
      label: "State",
      transform: (data) => data.state ?? BLANK_VALUE,
      cell: (data) => data.state,
    },
    {
      field: "authority.keyword",
      label: "Authority",
      transform: (data) => formatSpaGridAuthority(data.authority),
      cell: (data) => formatSpaGridAuthority(data.authority),
    },
    {
      field: "hardshipKind",
      label: "Request Type",
      hidden: true,
      transform: (data) => formatHardshipKindLabel(readCentraHardshipKind(data)),
      cell: (data) => formatHardshipKindLabel(readCentraHardshipKind(data)),
    },
    {
      field: isCms ? "cmsStatus.keyword" : "stateStatus.keyword",
      label: "Status",
      transform: (data) => {
        const status = (() => {
          if (!isCms) return data.stateStatus;
          if (user?.role === UserRoles.HELPDESK) {
            return data.stateStatus;
          }
          return data.cmsStatus;
        })();

        const subStatusRAI =
          data.raiWithdrawEnabled &&
          data.seatoolStatus !== SEATOOL_STATUS.PENDING_APPROVAL &&
          data.seatoolStatus !== SEATOOL_STATUS.PENDING_CONCURRENCE
            ? " (Withdraw Formal RAI Response - Enabled)"
            : "";

        return `${status}${subStatusRAI}`;
      },
      cell: (data) => {
        const status = (() => {
          if (!isCms) return data.stateStatus;
          if (user?.role === UserRoles.HELPDESK) return data.stateStatus;
          return data.cmsStatus;
        })();

        return (
          <>
            <p className={data.seatoolStatus === SEATOOL_STATUS.DRAFT ? "italic" : ""}>{status}</p>
            {data.raiWithdrawEnabled &&
              data.seatoolStatus !== SEATOOL_STATUS.PENDING_APPROVAL &&
              data.seatoolStatus !== SEATOOL_STATUS.PENDING_CONCURRENCE && (
                <p className="text-xs opacity-65">· Withdraw Formal RAI Response - Enabled</p>
              )}
          </>
        );
      },
    },
    {
      field: "submissionDate",
      label: "Initial Submission",
      transform: (data) => {
        return data?.submissionDate
          ? formatDateToET(data.submissionDate, "MM/dd/yyyy", false)
          : BLANK_VALUE;
      },
      cell: renderCellDate("submissionDate"),
    },
    {
      field: "finalDispositionDate",
      label: "Final Disposition",
      hidden: true,
      transform: (data) =>
        data?.finalDispositionDate
          ? formatDateToUTC(data.finalDispositionDate, "MM/dd/yyyy")
          : BLANK_VALUE,
      cell: (data) =>
        data?.finalDispositionDate
          ? formatDateToUTC(data.finalDispositionDate, "MM/dd/yyyy")
          : BLANK_VALUE,
    },
    {
      field: "makoChangedDate",
      label: "Latest Package Activity",
      transform: (data) =>
        data.makoChangedDate
          ? formatDateToET(data.makoChangedDate, "MM/dd/yyyy", false)
          : BLANK_VALUE,
      cell: renderCellDate("makoChangedDate"),
    },
    {
      field: "raiRequestedDate",
      label: "Formal RAI Requested",
      hidden: true,
      transform: (data) =>
        data?.raiRequestedDate ? formatDateToUTC(data.raiRequestedDate, "MM/dd/yyyy") : BLANK_VALUE,
      cell: (data) =>
        data?.raiRequestedDate ? formatDateToUTC(data.raiRequestedDate, "MM/dd/yyyy") : BLANK_VALUE,
    },
    {
      field: "raiReceivedDate",
      label: "Formal RAI Response",
      transform: (data) => {
        return data.raiReceivedDate
          ? formatDateToET(data.raiReceivedDate, "MM/dd/yyyy", false)
          : BLANK_VALUE;
      },
      cell: renderCellDate("raiReceivedDate"),
    },
    {
      field: "leadAnalystName.keyword",
      label: "CPOC Name",
      hidden: true,
      transform: (data) => data.leadAnalystName ?? BLANK_VALUE,
      cell: (data) => data.leadAnalystName,
    },
    {
      field: "submitterName.keyword",
      label: "Submitted By",
      transform: (data) => getDraftAwareSubmitterName(data),
      cell: (data) => getDraftAwareSubmitterName(data),
    },
  ];
};

export const SpasList = ({ oneMacUser }: { oneMacUser: OneMacUser }) => {
  const columns = useMemo(() => getColumns(oneMacUser), [oneMacUser]);
  return <OsMainView columns={columns} />;
};
