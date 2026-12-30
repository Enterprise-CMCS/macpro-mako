import { attachmentSchema, CE_ATTACHMENT_LABELS } from "shared-types";
import { z } from "zod";

export const UNAUTHORIZED_STATE_MESSAGE =
  "You can only submit for a state you have access to. If you need to add another state, visit your IDM user profile to request access.";

export const DUPLICATE_SUBMISSION_ID_MESSAGE =
  "According to our records, this Submission ID already exists. Please check the Submission ID and try entering it again.";

export const CE_ATTACHMENT_REQUIRED_MESSAGE =
  "At least one file is required across Short-Term Hardship Request or Other Supporting Documentation.";

/** Optional per slot so the form can require one file across both slots. */
export const ceFormAttachmentSlotSchema = (label: string) =>
  z.object({
    label: z.string().default(label),
    files: z.array(attachmentSchema).optional(),
  });

export const ceFormAttachmentsSchema = z.object({
  ceTemplate: ceFormAttachmentSlotSchema(CE_ATTACHMENT_LABELS.ceTemplate),
  other: ceFormAttachmentSlotSchema(CE_ATTACHMENT_LABELS.other),
});
