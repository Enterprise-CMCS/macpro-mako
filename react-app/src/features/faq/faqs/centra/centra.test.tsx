import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { getFAQLinkForAttachments } from "@/features/forms/faqLinks";

import { CentraAttachments } from "./centra-attachments";
import { CentraIdFormat } from "./centra-id-format";
import { centraContent } from "./index";

describe("CEntra FAQ", () => {
  it("lists the Community Engagement FAQ entries", () => {
    expect(centraContent.map(({ anchorText, question }) => [anchorText, question])).toEqual([
      [
        "centra-id-format",
        "What format is used to enter the submission ID for Community Engagement Short-Term Hardship Exception requests?",
      ],
      [
        "centra-attachments",
        "What are the attachments for a Community Engagement Short-Term Hardship Exception?",
      ],
      [
        "centra-territories",
        "Can territories submit a Community Engagement Short-Term Hardship Exception?",
      ],
      [
        "centra-location",
        "Where can I locate my state's Community Engagement Short-Term Hardship Exceptions in OneMAC?",
      ],
      [
        "centra-status",
        "Why does the status of my Community Engagement Short-Term Hardship Exception Request continue to show as 'Submitted'?",
      ],
    ]);
  });

  it("describes the submission ID and attachment slots", () => {
    render(
      <>
        <CentraIdFormat />
        <CentraAttachments />
      </>,
    );

    expect(screen.getByText(/SS-CE-YY-###/)).toBeInTheDocument();
    expect(screen.getByText("Short-Term Hardship Request")).toBeInTheDocument();
    expect(screen.getByText("Other Supporting Documentation")).toBeInTheDocument();
  });

  it("links CEntra forms to the attachment FAQ", () => {
    expect(getFAQLinkForAttachments("ce-record-submitted")).toBe("/faq/centra-attachments");
    expect(getFAQLinkForAttachments("ce-subsequent-documents")).toBe("/faq/centra-attachments");
  });
});
