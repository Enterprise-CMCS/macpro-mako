import { UseQueryResult } from "@tanstack/react-query";
import { mockUseGetUser, TEST_PACKAGE_STATUS_ITEM } from "mocks";
import { SEATOOL_STATUS } from "shared-types";
import { describe, expect, it, vi } from "vitest";

import { OneMacUser } from "@/api";
import * as api from "@/api/useGetUser";
import { renderWithQueryClient } from "@/utils/test-helpers";

import { PackageStatusCard } from ".";

describe("Package Status test", () => {
  vi.spyOn(api, "useGetUser").mockImplementation(() => {
    const response = mockUseGetUser();
    response.data.user.role = "defaultcmsuser";
    return response as UseQueryResult<OneMacUser, unknown>;
  });
  it("The package status component is called successfully", async () => {
    const { asFragment } = renderWithQueryClient(
      <PackageStatusCard submission={TEST_PACKAGE_STATUS_ITEM._source} />,
    );
    expect(asFragment()).toMatchSnapshot();
  });

  it("does not show the RAI-withdraw sub-status while pending disapproval", () => {
    const { queryByText } = renderWithQueryClient(
      <PackageStatusCard
        submission={{
          ...TEST_PACKAGE_STATUS_ITEM._source,
          seatoolStatus: SEATOOL_STATUS.PENDING_DISAPPROVAL,
          cmsStatus: "Pending - Disapproval",
          raiWithdrawEnabled: true,
        }}
      />,
    );

    expect(queryByText("Pending - Disapproval")).toBeInTheDocument();
    expect(queryByText("Withdraw Formal RAI Response - Enabled")).not.toBeInTheDocument();
  });

  it.each([true, false])("reflects the CHIP SMART withdrawal toggle when enabled=%s", (enabled) => {
    const { getByText, queryByText } = renderWithQueryClient(
      <PackageStatusCard
        submission={{
          ...TEST_PACKAGE_STATUS_ITEM._source,
          authority: "CHIP SPA",
          seatoolStatus: SEATOOL_STATUS.PENDING,
          cmsStatus: "Pending",
          stateStatus: "Under Review",
          raiWithdrawEnabled: enabled,
        }}
      />,
    );
    expect(getByText("Pending")).toBeInTheDocument();
    if (enabled) expect(getByText("Withdraw Formal RAI Response - Enabled")).toBeInTheDocument();
    else expect(queryByText("Withdraw Formal RAI Response - Enabled")).not.toBeInTheDocument();
  });
});
