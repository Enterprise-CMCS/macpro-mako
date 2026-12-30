import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CE_HARDSHIP_KIND_LABELS, CE_PACKAGE_ID_FORMAT_MESSAGE } from "shared-types";
import { beforeAll, describe, expect, test, vi } from "vitest";

import * as components from "@/components";
import { formSchemas } from "@/formSchemas";
import { CE_ATTACHMENT_REQUIRED_MESSAGE } from "@/formSchemas/ce-attachments";
import { renderFormWithPackageSectionAsync } from "@/utils/test-helpers";
import { mockApiRefinements, skipCleanup } from "@/utils/test-helpers/skipCleanup";
import { uploadFiles } from "@/utils/test-helpers/uploadFiles";

import { CentraForm } from "./Centra";
import {
  CENTRA_FORM_DESCRIPTION,
  CENTRA_FORM_TITLE,
  CENTRA_SUCCESS_HEADER,
  NEW_SUBMISSION_PROGRESS_LOSS_REMINDER,
} from "./content";

vi.mock("@/hooks/useFeatureFlag", () => ({
  useFeatureFlag: (flag: string) => flag === "SAVE_IN_PROGRESS",
}));

const upload = uploadFiles<(typeof formSchemas)["ce-record-submitted"]>();

describe("Centra form", () => {
  beforeAll(async () => {
    skipCleanup();
    mockApiRefinements();
    await renderFormWithPackageSectionAsync(<CentraForm />);
  });

  test("renders the CEntra intro, request types, and draft actions", async () => {
    expect(screen.getByTestId("detail-section-title")).toHaveTextContent(CENTRA_FORM_TITLE);
    expect(screen.getByTestId("detail-section")).toHaveTextContent(CENTRA_FORM_DESCRIPTION);
    expect(screen.getByTestId("detail-section")).toHaveTextContent(
      NEW_SUBMISSION_PROGRESS_LOSS_REMINDER,
    );
    const infoBanner = screen
      .getAllByRole("alert")
      .find((alert) => alert.textContent?.includes(CENTRA_FORM_DESCRIPTION));
    expect(infoBanner).toHaveTextContent(CENTRA_FORM_DESCRIPTION);
    expect(infoBanner).toHaveTextContent(NEW_SUBMISSION_PROGRESS_LOSS_REMINDER);
    expect(screen.getByTestId("ceTemplate-label")).toHaveTextContent("Short-Term Hardship Request");
    expect(screen.getByTestId("other-label")).toHaveTextContent("Other Supporting Documentation");
    expect(screen.getByTestId("save-draft-form")).toHaveTextContent("Save");
    expect(screen.getByTestId("submit-action-form")).toHaveTextContent("Save & Submit");
    expect(screen.getByTestId("submit-action-form")).toBeDisabled();

    await userEvent.click(screen.getByRole("combobox", { name: "Request Type" }));
    expect(
      await screen.findByRole("option", { name: CE_HARDSHIP_KIND_LABELS.CE_SADE }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      CE_HARDSHIP_KIND_LABELS.CE_UNEMPLOYMENT,
      CE_HARDSHIP_KIND_LABELS.CE_NEA,
      CE_HARDSHIP_KIND_LABELS.CE_SADE,
    ]);
    await userEvent.click(screen.getByRole("option", { name: CE_HARDSHIP_KIND_LABELS.CE_SADE }));
  });

  test("validates the submission id without a state field", async () => {
    const idInput = screen.getByLabelText(/Submission ID/);

    await userEvent.type(idInput, "MD-CE-26-0001");
    expect(await screen.findByText(CE_PACKAGE_ID_FORMAT_MESSAGE)).toBeInTheDocument();

    await userEvent.clear(idInput);
    await userEvent.type(idInput, "MD-CE-26-001");

    await waitFor(() => {
      expect(screen.queryByText(CE_PACKAGE_ID_FORMAT_MESSAGE)).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("combobox", { name: "State" })).not.toBeInTheDocument();
  });

  test("enables Save & Submit without additional information", async () => {
    expect(screen.getByTestId("additional-info")).toHaveTextContent("Additional Information");
    expect(screen.getByTestId("additional-info").querySelector(".text-red-600")).toBeNull();

    const idInput = screen.getByLabelText(/Submission ID/);
    await userEvent.clear(idInput);
    await userEvent.type(idInput, "MD-CE-26-101");

    expect(screen.getByTestId("submit-action-form")).toBeDisabled();

    await upload("ceTemplate");

    await waitFor(() => expect(screen.getByTestId("submit-action-form")).toBeEnabled());
    expect(screen.getByTestId("submit-action-form")).toHaveTextContent("Save & Submit");
    expect(CENTRA_SUCCESS_HEADER).toMatch(/Request submitted\./);
  });

  test("shows the file error above the attachment types once every file is removed", async () => {
    vi.spyOn(components, "userPrompt").mockImplementation(({ onAccept }) => onAccept());
    expect(screen.queryByText(CE_ATTACHMENT_REQUIRED_MESSAGE)).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("ceTemplate-remove-file-proposal.png"));

    const error = await screen.findByText(CE_ATTACHMENT_REQUIRED_MESSAGE);
    expect(screen.getByTestId("attachments-section")).not.toContainElement(error);
    expect(screen.getByTestId("submit-action-form")).toBeDisabled();

    await upload("other");

    await waitFor(() =>
      expect(screen.queryByText(CE_ATTACHMENT_REQUIRED_MESSAGE)).not.toBeInTheDocument(),
    );

    await userEvent.click(screen.getByTestId("other-remove-file-proposal.png"));

    const otherError = await screen.findByText(CE_ATTACHMENT_REQUIRED_MESSAGE);
    expect(screen.getByTestId("attachments-section")).not.toContainElement(otherError);
    expect(screen.getByTestId("submit-action-form")).toBeDisabled();

    await upload("ceTemplate");

    await waitFor(() =>
      expect(screen.queryByText(CE_ATTACHMENT_REQUIRED_MESSAGE)).not.toBeInTheDocument(),
    );
  });
});
