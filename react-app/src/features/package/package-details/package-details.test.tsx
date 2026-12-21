import { screen, waitForElementToBeRemoved, within } from "@testing-library/react";
import {
  EXISTING_ITEM_APPROVED_AMEND_ID,
  EXISTING_ITEM_TEMPORARY_EXTENSION_ID,
  HELP_DESK_USER_USERNAME,
  setMockUsername,
  TEST_1915B_ITEM,
  TEST_1915C_ITEM,
  TEST_REVIEWER_USERNAME,
  TEST_STATE_SUBMITTER_USERNAME,
} from "mocks";
import items from "mocks/data/items";
import { opensearch, SEATOOL_STATUS } from "shared-types";
import { beforeEach, describe, expect, it, test, vi } from "vitest";

import * as gaUtils from "@/utils";
import { renderWithQueryClient } from "@/utils/test-helpers";

import { PackageDetails } from ".";
const sendGAEventSpy = vi.spyOn(gaUtils, "sendGAEvent");

const TEST_1915C_APPK_ITEM = items[EXISTING_ITEM_APPROVED_AMEND_ID] as opensearch.main.ItemResult;
const TEST_TEMPORARY_EXTENSION_ITEM = items[
  EXISTING_ITEM_TEMPORARY_EXTENSION_ID
] as opensearch.main.ItemResult;

const setup = async (submission: opensearch.main.Document) => {
  const rendered = renderWithQueryClient(<PackageDetails submission={submission} />);
  if (screen.queryAllByLabelText("three-dots-loading")?.length > 0) {
    await waitForElementToBeRemoved(() => screen.queryAllByLabelText("three-dots-loading"));
  }
  return rendered;
};

describe("package details", () => {
  describe.each([
    ["State Submitter", "statesubmitter", TEST_STATE_SUBMITTER_USERNAME],
    ["CMS Reviewer", "cmsreviewer", TEST_REVIEWER_USERNAME],
  ])("as %s", (title, role, user) => {
    beforeEach(() => {
      setMockUsername(user);
      sendGAEventSpy.mockClear();
      window.gtag = vi.fn();
    });

    it("should send a GA event on load", async () => {
      await setup(TEST_1915B_ITEM._source);

      expect(sendGAEventSpy).toHaveBeenCalledWith("package_details_view", {
        package_id: TEST_1915B_ITEM._source.id,
        package_type: TEST_1915B_ITEM._source.authority,
        state: TEST_1915B_ITEM._source.state,
        user_role: role,
      });

      expect(screen.getByText("1915(b) Package Details")).toBeInTheDocument();
    });

    test.each([
      ["1915(b)", "1915(b) Package Details", TEST_1915B_ITEM._source],
      ["1915(c)", "1915(c) Package Details", TEST_1915C_ITEM._source],
      [
        "1915(c) Appendix K Amendment",
        "1915(c) Appendix K Amendment Package Details",
        TEST_1915C_APPK_ITEM._source,
      ],
      [
        "Temporary Extension Request",
        "Temporary Extension Request Details",
        TEST_TEMPORARY_EXTENSION_ITEM._source,
      ],
    ])("renders package details for a %s", async (title, header, item) => {
      const { asFragment } = await setup(item);
      expect(screen.getByText(header)).toBeInTheDocument();
      expect(asFragment()).toMatchSnapshot();
    });

    it("shows the approved waiver number for a temporary extension draft from saved draft data", async () => {
      const temporaryExtensionDraft = {
        ...TEST_TEMPORARY_EXTENSION_ITEM._source,
        seatoolStatus: SEATOOL_STATUS.DRAFT,
        originalWaiverNumber: undefined,
        draft: {
          savedAt: "2026-03-16T20:56:00.000Z",
          data: {
            ids: {
              validAuthority: {
                waiverNumber: "AL-2200.R00.00",
                authority: "",
              },
            },
          },
        },
      } as opensearch.main.Document;

      await setup(temporaryExtensionDraft);

      expect(screen.getByText("Approved Initial or Renewal Number")).toBeInTheDocument();
      expect(screen.getByText("AL-2200.R00.00")).toBeInTheDocument();
    });

    it("shows the approved waiver number for a temporary extension draft from direct saved draft data", async () => {
      const temporaryExtensionDraft = {
        ...TEST_TEMPORARY_EXTENSION_ITEM._source,
        seatoolStatus: SEATOOL_STATUS.DRAFT,
        originalWaiverNumber: undefined,
        draft: {
          savedAt: "2026-03-16T20:56:00.000Z",
          data: {
            waiverNumber: "AL-3300.R00.00",
          },
        },
      } as opensearch.main.Document;

      await setup(temporaryExtensionDraft);

      expect(screen.getByText("Approved Initial or Renewal Number")).toBeInTheDocument();
      expect(screen.getByText("AL-3300.R00.00")).toBeInTheDocument();
    });
  });

  it("shows Created By instead of Submitted By for draft packages", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    const draftSubmission = {
      ...TEST_1915B_ITEM._source,
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      submitterName: "Latest Saver",
      draft: {
        savedAt: "2026-03-06T00:00:00.000Z",
        createdByName: "Original Draft Creator",
        data: { id: TEST_1915B_ITEM._source.id },
      },
    } as opensearch.main.Document;

    await setup(draftSubmission);

    expect(screen.getByText("Created By")).toBeInTheDocument();
    expect(screen.queryByText("Submitted By")).not.toBeInTheDocument();
    expect(screen.getByText("Original Draft Creator")).toBeInTheDocument();
  });

  it.each([
    ["CMS reviewers", TEST_REVIEWER_USERNAME],
    ["Help Desk users", HELP_DESK_USER_USERNAME],
  ])("shows the external system identifier to %s", async (_role, username) => {
    setMockUsername(username);

    await setup({
      ...TEST_1915B_ITEM._source,
      spaWaiverId: "a0ncp000006WdfVAAS",
    });

    const field = screen.getByText("External System Identifier").closest("dl");
    expect(field).not.toBeNull();
    expect(within(field!).getByText("a0ncp000006WdfVAAS")).toBeInTheDocument();
  });

  it("does not show the external system identifier to State users", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    await setup({
      ...TEST_1915B_ITEM._source,
      spaWaiverId: "a0ncp000006WdfVAAS",
    });

    expect(screen.queryByText("External System Identifier")).not.toBeInTheDocument();
    expect(screen.queryByText("a0ncp000006WdfVAAS")).not.toBeInTheDocument();
  });

  it("renders CMS Subject and Description as full-width formatted text", async () => {
    setMockUsername(TEST_REVIEWER_USERNAME);
    sendGAEventSpy.mockClear();
    window.gtag = vi.fn();

    const submission = {
      ...TEST_1915B_ITEM._source,
      subject: "Subject line one\r\nSubject line two",
      description: "Description paragraph one\r\nDescription paragraph two",
    } as opensearch.main.Document;

    await setup(submission);

    const subjectField = screen.getByText("Subject").closest("dl");
    const descriptionField = screen.getByText("Description").closest("dl");

    expect(subjectField).toHaveClass("sm:col-span-2");
    expect(descriptionField).toHaveClass("sm:col-span-2");

    const subjectValue = subjectField?.querySelector("dd p");
    const descriptionValue = descriptionField?.querySelector("dd p");

    expect(subjectValue).toHaveClass("whitespace-pre-line", "break-words");
    expect(descriptionValue).toHaveClass("whitespace-pre-line", "break-words");
    expect(subjectValue?.textContent).toMatch(/Subject line one\r?\nSubject line two/);
    expect(descriptionValue?.textContent).toMatch(
      /Description paragraph one\r?\nDescription paragraph two/,
    );
  });

  it("shows SMART CHIP Subject, Type, and Subtype to CMS reviewers", async () => {
    setMockUsername(TEST_REVIEWER_USERNAME);
    await setup({
      ...TEST_1915B_ITEM._source,
      authority: "CHIP SPA",
      actionType: undefined,
      subject: "SMART CHIP subject",
      types: [{ SPA_TYPE_ID: 123, SPA_TYPE_NAME: "CHIP Eligibility" }],
      subTypes: [{ TYPE_ID: 456, TYPE_NAME: "MAGI" }],
    });

    for (const [label, value] of [
      ["Subject", "SMART CHIP subject"],
      ["Type", "CHIP Eligibility"],
      ["Subtype", "MAGI"],
    ]) {
      const field = screen.getByText(label).closest("dl");
      expect(field).not.toBeNull();
      expect(within(field!).getByText(value)).toBeInTheDocument();
    }
  });

  it("shows Proposed Effective Date from draft data for draft packages", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    const draftSubmission = {
      ...TEST_1915B_ITEM._source,
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      proposedDate: undefined,
      draft: {
        savedAt: "2026-03-06T00:00:00.000Z",
        data: {
          id: TEST_1915B_ITEM._source.id,
          proposedEffectiveDate: 1774396800000,
        },
      },
    } as unknown as opensearch.main.Document;

    await setup(draftSubmission);

    expect(screen.getByText("Proposed Effective Date")).toBeInTheDocument();
    expect(screen.getByText("March 25, 2026")).toBeInTheDocument();
    expect(screen.queryByText("Pending")).not.toBeInTheDocument();
  });

  it("displays cleared CHIP effective dates even when the record has old draft data", async () => {
    setMockUsername(TEST_REVIEWER_USERNAME);
    await setup({
      ...TEST_1915B_ITEM._source,
      authority: "CHIP SPA",
      seatoolStatus: SEATOOL_STATUS.SUBMITTED,
      proposedDate: null,
      approvedEffectiveDate: null,
      draft: {
        data: { proposedEffectiveDate: 1774396800000 },
      },
    } as unknown as opensearch.main.Document);

    for (const label of ["Proposed Effective Date", "Approved Effective Date"]) {
      const field = screen.getByText(label).closest("dl");
      expect(field).not.toBeNull();
      expect(within(field!).getByText("-- --")).toBeInTheDocument();
    }
  });

  it("shows Amendment Title from saved draft data for App K draft packages", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    const appKDraftSubmission = {
      ...TEST_1915C_APPK_ITEM._source,
      event: "app-k",
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      title: undefined,
      draft: {
        savedAt: "2026-04-01T20:30:00.000Z",
        data: {
          id: TEST_1915C_APPK_ITEM._source.id,
          title: "this is a app k package",
        },
      },
    } as opensearch.main.Document;

    await setup(appKDraftSubmission);

    expect(screen.getByText("Amendment Title")).toBeInTheDocument();
    expect(screen.getByText("this is a app k package")).toBeInTheDocument();
  });

  it("shows -- -- for a blank Amendment Title on App K draft packages", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    const appKDraftSubmission = {
      ...TEST_1915C_APPK_ITEM._source,
      event: "app-k",
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      title: undefined,
      draft: {
        savedAt: "2026-04-02T20:30:00.000Z",
        data: {
          id: TEST_1915C_APPK_ITEM._source.id,
          title: "   ",
        },
      },
    } as opensearch.main.Document;

    await setup(appKDraftSubmission);

    const amendmentTitleField = screen.getByText("Amendment Title").closest("dl");

    expect(amendmentTitleField).not.toBeNull();
    expect(within(amendmentTitleField!).getByText("-- --")).toBeInTheDocument();
  });

  it("shows -- -- for a missing draft proposed effective date", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    const draftSubmission = {
      ...TEST_1915B_ITEM._source,
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      proposedDate: undefined,
      draft: {
        savedAt: "2026-03-06T00:00:00.000Z",
        data: {
          id: TEST_1915B_ITEM._source.id,
        },
      },
    } as unknown as opensearch.main.Document;

    await setup(draftSubmission);

    const proposedEffectiveDateField = screen.getByText("Proposed Effective Date").closest("dl");

    expect(proposedEffectiveDateField).not.toBeNull();
    expect(within(proposedEffectiveDateField!).getByText("-- --")).toBeInTheDocument();
    expect(screen.queryByText("Pending")).not.toBeInTheDocument();
  });

  it("shows CEntra request type and hides authority", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    await setup({
      ...TEST_1915B_ITEM._source,
      id: "MD-CE-26-001",
      authority: "CE_HARDSHIP_EXCEPTION",
      actionType: undefined,
      hardshipKind: "CE_UNEMPLOYMENT",
      proposedDate: 1774396800000,
    } as opensearch.main.Document);

    expect(
      screen.getByText("Community Engagement Short-Term Hardship Exception Details"),
    ).toBeInTheDocument();
    expect(screen.queryByText("CE Hardship Exception")).not.toBeInTheDocument();
    expect(screen.getByText("High Unemployment Requests")).toBeInTheDocument();
    expect(screen.getByText("Submission Date")).toBeInTheDocument();
    expect(screen.queryByText("CE_HARDSHIP_EXCEPTION")).not.toBeInTheDocument();
    expect(screen.queryByText("Formal RAI Response Date")).not.toBeInTheDocument();
    expect(screen.queryByText("Final Disposition Date")).not.toBeInTheDocument();
    expect(screen.queryByText("Approved Effective Date")).not.toBeInTheDocument();
    expect(screen.queryByText("CPOC")).not.toBeInTheDocument();
  });

  it("shows CEntra draft request type from saved draft data", async () => {
    setMockUsername(TEST_STATE_SUBMITTER_USERNAME);

    await setup({
      ...TEST_1915B_ITEM._source,
      id: "MD-CE-26-002",
      authority: "CE_HARDSHIP_EXCEPTION",
      actionType: undefined,
      seatoolStatus: SEATOOL_STATUS.DRAFT,
      stateStatus: "Draft",
      cmsStatus: "Draft",
      hardshipKind: undefined,
      proposedDate: undefined,
      draft: {
        savedAt: "2026-03-06T00:00:00.000Z",
        createdByName: "Original Draft Creator",
        data: {
          hardshipKind: "CE_SADE",
        },
      },
    } as unknown as opensearch.main.Document);

    expect(screen.getByText("Stafford Act Disaster and Emergency Requests")).toBeInTheDocument();
    expect(screen.getByText("Created By")).toBeInTheDocument();
  });
});
