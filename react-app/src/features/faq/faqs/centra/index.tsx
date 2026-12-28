import { CentraAttachments } from "./centra-attachments";
import { CentraIdFormat } from "./centra-id-format";
import { CentraLocation } from "./centra-location";
import { CentraStatus } from "./centra-status";
import { CentraTerritories } from "./centra-territories";

export const centraContent = [
  {
    anchorText: "centra-id-format",
    question:
      "What format is used to enter the submission ID for Community Engagement Short-Term Hardship Exception requests?",
    label: "New",
    labelColor: "blue",
    answerJSX: <CentraIdFormat />,
  },
  {
    anchorText: "centra-attachments",
    question: "What are the attachments for a Community Engagement Short-Term Hardship Exception?",
    label: "New",
    labelColor: "blue",
    answerJSX: <CentraAttachments />,
  },
  {
    anchorText: "centra-territories",
    question: "Can territories submit a Community Engagement Short-Term Hardship Exception?",
    label: "New",
    labelColor: "blue",
    answerJSX: <CentraTerritories />,
  },
  {
    anchorText: "centra-location",
    question:
      "Where can I locate my state's Community Engagement Short-Term Hardship Exceptions in OneMAC?",
    label: "New",
    labelColor: "blue",
    answerJSX: <CentraLocation />,
  },
  {
    anchorText: "centra-status",
    question:
      "Why does the status of my Community Engagement Short-Term Hardship Exception Request continue to show as 'Submitted'?",
    label: "New",
    labelColor: "blue",
    answerJSX: <CentraStatus />,
  },
];
