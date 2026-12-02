import { Link } from "react-router";
import {
  CE_ATTACHMENT_LABELS,
  CE_EVENT,
  CE_HARDSHIP_EXCEPTION_AUTHORITY,
  CE_HARDSHIP_KIND_LABELS,
  CE_OPERATION_TYPE,
  type CeHardshipKindCode,
  isKnownStateCode,
} from "shared-types";

import {
  ActionForm,
  ActionFormFieldsArg,
  DatePicker,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
  RequiredIndicator,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components";
import { AttachmentFileFormatInstructions } from "@/components/ActionForm/actionForm.components";
import { FAQ_TAB } from "@/consts";
import { formSchemas } from "@/formSchemas";

import { getFAQLinkForAttachments } from "../faqLinks";
import {
  CENTRA_FORM_DESCRIPTION,
  CENTRA_FORM_TITLE,
  CENTRA_ID_EXAMPLE,
  CENTRA_ID_FAQ_PATH,
  CENTRA_ID_FORMAT_HINT,
  CENTRA_SUCCESS_BODY,
  CENTRA_SUCCESS_HEADER,
  NEW_SUBMISSION_PROGRESS_LOSS_REMINDER,
} from "./content";

const CENTRA_REQUEST_TYPES = [
  "CE_NEA",
  "CE_UNEMPLOYMENT",
  "CE_SADE",
] as const satisfies readonly CeHardshipKindCode[];

const emptyAttachments = {
  ceTemplate: { label: CE_ATTACHMENT_LABELS.ceTemplate, files: [] },
  other: { label: CE_ATTACHMENT_LABELS.other, files: [] },
};

const CentraFields = ({
  control,
  setValue,
}: ActionFormFieldsArg<(typeof formSchemas)["ce-record-submitted"]>) => {
  return (
    <>
      <FormField
        control={control}
        name="hardshipKind"
        render={({ field }) => (
          <FormItem className="max-w-xl">
            <FormLabel className="font-semibold" data-testid="request-type-label">
              Request Type <RequiredIndicator />
            </FormLabel>
            <Select onValueChange={field.onChange} value={field.value || undefined}>
              <FormControl>
                <SelectTrigger id="ce-request-type" aria-label="Request Type">
                  <SelectValue placeholder="Select a request type" />
                </SelectTrigger>
              </FormControl>
              <SelectContent>
                {CENTRA_REQUEST_TYPES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {CE_HARDSHIP_KIND_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="id"
        render={({ field }) => (
          <FormItem>
            <div className="flex gap-4">
              <FormLabel
                htmlFor="ce-submission-id"
                className="font-semibold"
                data-testid="submission-id-label"
              >
                Submission ID <RequiredIndicator />
              </FormLabel>
              <Link
                to={CENTRA_ID_FAQ_PATH}
                target={FAQ_TAB}
                rel="noopener noreferrer"
                className="text-blue-900 underline"
              >
                What is my Submission ID?
              </Link>
            </div>
            <FormDescription id="ce-id-formatting-desc">
              <p>{CENTRA_ID_FORMAT_HINT}</p>
              <p className="text-neutral-500">{CENTRA_ID_EXAMPLE}</p>
            </FormDescription>
            <FormControl>
              <Input
                id="ce-submission-id"
                className="max-w-sm"
                ref={field.ref}
                value={field.value}
                aria-describedby="ce-id-formatting-desc"
                onChange={(event) => {
                  const nextId = event.currentTarget.value.toUpperCase();
                  field.onChange(nextId);
                  const prefix = nextId.slice(0, 2);
                  if (isKnownStateCode(prefix)) {
                    setValue("state", prefix, { shouldDirty: true, shouldValidate: true });
                  }
                }}
              />
            </FormControl>
            <FormMessage announceOn={field.value} />
          </FormItem>
        )}
      />
      <FormField
        control={control}
        name="proposedEffectiveDate"
        render={({ field }) => (
          <FormItem className="max-w-md">
            <FormLabel
              className="text-lg font-semibold block"
              data-testid="proposedEffectiveDate-label"
            >
              Proposed Effective Date <RequiredIndicator />
            </FormLabel>
            <FormControl>
              <DatePicker
                onChange={(date) => {
                  if (!date) return;
                  field.onChange(date.getTime());
                }}
                date={field.value ? new Date(field.value) : undefined}
                dataTestId="proposedEffectiveDate"
              />
            </FormControl>
            <FormMessage />
          </FormItem>
        )}
      />
    </>
  );
};

export const CentraForm = () => (
  <ActionForm
    schema={formSchemas["ce-record-submitted"]}
    title={CENTRA_FORM_TITLE}
    breadcrumbText="Community Engagement Short-Term Hardship Exception"
    formDescription={CENTRA_FORM_DESCRIPTION}
    formDescriptionProgressLossReminder={NEW_SUBMISSION_PROGRESS_LOSS_REMINDER}
    preSubmissionMessage={CENTRA_FORM_DESCRIPTION}
    fields={CentraFields}
    defaultValues={{
      id: "",
      additionalInformation: "",
      authority: CE_HARDSHIP_EXCEPTION_AUTHORITY,
      event: CE_EVENT.RECORD_SUBMITTED,
      operationType: CE_OPERATION_TYPE.RECORD_SUBMITTED,
      attachments: emptyAttachments,
    }}
    additionalInformation={{
      required: true,
      title: "Additional Information",
      label: "Add anything else you would like to share with CMS.",
    }}
    attachments={{
      title: "Attachments",
      requiredIndicatorForTitle: true,
      instructions: [
        <p data-testid="attachments-instructions" key="centra-attachment-instructions">
          Maximum file size of 80 MB per attachment.{" "}
          <span className="font-bold">You can add multiple files per attachment type.</span> At
          least one file is required across Short-Term Hardship Request and Other Supporting
          Documentation. Read the description for each of the attachment types on the{" "}
          <Link
            to={getFAQLinkForAttachments("ce-record-submitted")}
            target={FAQ_TAB}
            rel="noopener noreferrer"
            className="text-blue-900 underline"
          >
            FAQ Page
          </Link>
          .
        </p>,
        <AttachmentFileFormatInstructions key="centra-file-formats" />,
      ],
    }}
    documentPollerArgs={{
      property: "id",
      documentChecker: (check) => check.recordExists,
    }}
    bannerPostSubmission={{
      header: CENTRA_SUCCESS_HEADER,
      body: CENTRA_SUCCESS_BODY,
      variant: "success",
    }}
    draftOptions={{
      enabled: true,
      event: CE_EVENT.RECORD_SUBMITTED,
      idLabel: "Submission ID",
    }}
  />
);
