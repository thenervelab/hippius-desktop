"use client";

import React, { forwardRef, useImperativeHandle, useState } from "react";
import { Trash2 } from "lucide-react";

import FramedDialog from "@/components/ui/FramedDialog";
import { Button } from "@/components/ui/button";
import {
  Input,
  inputFieldControlClassName,
  inputFieldShellClassName,
} from "@/components/ui/input";
import { Ticket as TicketIcon, DocumentUpload } from "@/components/ui/icons";
import { SelectOptions } from "@/components/ui/select/SelectOptions";
import { cn } from "@/lib/utils";
import { getFilePartsFromFileName } from "@/app/lib/utils/getFilePartsFromFileName";
import { selectFilePath } from "@/app/lib/utils/tauri";
import { ticketCategories } from "./ticketCategories";
import { toast } from "sonner";
import { TICKET_ATTACHMENT_HINT } from "@/app/lib/ticketAttachmentHint";
import { pickedAttachmentRefusal } from "./pickedAttachment";

export interface CreateTicketData {
  subject: string;
  priority: "low" | "normal" | "high" | "urgent";
  category: string;
  description: string;
  attachment?: { path: string; name: string } | null;
  // When true, the backend bundles the app's recent (redacted) logs and
  // attaches them to the new ticket so support gets diagnostics up front.
  includeLogs: boolean;
}

type Props = {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: CreateTicketData) => void;
  isLoading?: boolean;
  // The last send was refused by a security check in front of the API.
  blocked?: boolean;
  /**
   * The ticket was created but its file was not attached, and why. The form
   * is then done: only the file can be tried again or removed.
   */
  attachmentFailure?: string | null;
  /** Whether Try again can reach the ticket's message. */
  canRetryAttachment?: boolean;
  onRetryAttachment?: () => void;
  /** Close, leaving the created ticket without the file. */
  onSkipAttachment?: () => void;
};

const severities: Array<{
  value: CreateTicketData["priority"];
  label: string;
}> = [
  { value: "low", label: "Low" },
  { value: "normal", label: "Normal" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
];

export interface CreateTicketModalRef {
  resetForm: () => void;
}

const labelClassName =
  "text-sm font-medium leading-5 tracking-[-0.28px] text-grey-dark-800 dark:text-[#a3a3a3]";

// Strip the 4px halo from inputFieldShellClassName for this dialog —
// the framed-blue-border dialog already gives controls plenty of visual
// containment, so the soft grey ring just adds noise.
const controlClassName =
  "mt-1.5 min-h-14 items-center !shadow-none focus-within:!shadow-none dark:!shadow-none dark:focus-within:!shadow-none";

const controlTextClassName =
  "text-base leading-[22px] tracking-[-0.32px] placeholder:text-grey-dark-800 dark:placeholder:text-[#7d7d7d]";

export const BLOCKED_COPY =
  "Your ticket couldn't be sent. Remove pasted logs, file paths or code from the description, then try again. Tick the box above to send logs as a file.";

const truncateFilename = (rawName: string): string => {
  const { fileName, fileFormat } = getFilePartsFromFileName(rawName);

  if (rawName.length > 25) {
    return `${fileName.slice(0, 10)}...${fileName.slice(-6)}${
      fileFormat
        ? "." +
          (fileFormat.length > 6
            ? fileFormat.slice(0, 3) + "..."
            : fileFormat)
        : ""
    }`;
  }

  return rawName;
};

const CreateTicketModal = forwardRef<CreateTicketModalRef, Props>(
  (
    {
      open,
      onClose,
      onSubmit,
      isLoading = false,
      blocked = false,
      attachmentFailure = null,
      canRetryAttachment = false,
      onRetryAttachment,
      onSkipAttachment,
    },
    ref
  ) => {
    const created = attachmentFailure != null;
    const formDisabled = isLoading || created;
    const [subject, setSubject] = useState("");
    const [category, setCategory] = useState("");
    const [severity, setSeverity] = useState<CreateTicketData["priority"] | "">(
      ""
    );
    const [description, setDescription] = useState("");
    const [attachment, setAttachment] = useState<{
      path: string;
      name: string;
    } | null>(null);
    // Opt-out (default on): most users benefit from sending logs, and the
    // backend redacts secrets before upload. They can untick to keep logs local.
    const [includeLogs, setIncludeLogs] = useState(true);

    const resetForm = () => {
      setSubject("");
      setCategory("");
      setSeverity("");
      setDescription("");
      setAttachment(null);
      setIncludeLogs(true);
    };

    useImperativeHandle(ref, () => ({
      resetForm,
    }));

    const handleSubmit = () => {
      if (!subject || !category || !severity || !description) {
        return;
      }

      onSubmit({
        subject,
        priority: severity,
        category,
        description,
        attachment,
        includeLogs,
      });
    };

    const handlePickAttachment = async () => {
      if (formDisabled) return;
      // Unfiltered, matching the reply dialog (`TicketMessagesDialog`) and what
      // the backend accepts (it uploads any bytes as application/octet-stream).
      // An images-only filter here made a user's own log/diagnostic zip
      // unselectable — the picker greys it out, so the attempt reads as "I sent
      // it and it never arrived" rather than as a rejection.
      const selected = await selectFilePath(false);
      if (!selected) return;
      // A file the server would refuse is refused now, not after the ticket
      // is created. A photo over 1 MB is made smaller when it is sent.
      const refusal = await pickedAttachmentRefusal(selected.path, selected.name);
      if (refusal) {
        toast.error(refusal);
        return;
      }
      setAttachment(selected);
    };

    const handleRemoveAttachment = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setAttachment(null);
    };

    const handleClose = () => {
      if (created) {
        onSkipAttachment?.();
        return;
      }
      resetForm();
      onClose();
    };

    const isSubmitDisabled =
      isLoading || !subject || !category || !severity || !description;

    return (
      <FramedDialog
        open={open}
        onClose={handleClose}
        title="Create a Ticket"
        icon={<TicketIcon className="size-[21.33px] text-white" />}
        maxWidth="max-w-[600px]"
      >
        <div className="flex flex-col gap-[10px] font-sans">
          <div>
            <label className={labelClassName}>Ticket Subject</label>
            <Input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Choose a subject for this ticket"
              disabled={formDisabled}
              wrapperClassName={controlClassName}
              className={controlTextClassName}
            />
          </div>

          <div className="grid grid-cols-1 gap-[10px] sm:grid-cols-2">
            <div>
              <label className={labelClassName}>Ticket Category</label>
              <SelectOptions
                value={category}
                onValueChange={setCategory}
                options={ticketCategories}
                placeholder="Choose category"
                disabled={formDisabled}
                triggerClassName={controlClassName}
                ariaLabel="Ticket category"
              />
            </div>

            <div>
              <label className={labelClassName}>Ticket Severity</label>
              <SelectOptions
                value={severity}
                onValueChange={(value) =>
                  setSeverity(value as CreateTicketData["priority"])
                }
                options={severities}
                placeholder="Choose severity"
                disabled={formDisabled}
                triggerClassName={controlClassName}
                ariaLabel="Ticket severity"
              />
            </div>
          </div>

          <div>
            <label className={labelClassName}>Ticket Description</label>
            <div
              className={cn(
                inputFieldShellClassName,
                "mt-1.5 min-h-[126px] items-start",
                "!shadow-none focus-within:!shadow-none dark:!shadow-none dark:focus-within:!shadow-none",
                formDisabled && "cursor-not-allowed opacity-60"
              )}
            >
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the issue you are facing"
                rows={3}
                disabled={formDisabled}
                className={cn(
                  inputFieldControlClassName,
                  controlTextClassName,
                  "min-h-[94px] resize-none"
                )}
              />
            </div>
          </div>

          <div>
            {/* Tauri-native file picker. Button-as-row matches the Figma
                attachment pill (gray bg, upload icon on the right, trash
                icon swap when a file is attached). */}
            {created ? (
              <p className="mb-2 text-[14px] leading-5 text-grey-10 dark:text-white">
                Your ticket was created, but the file wasn&apos;t attached.
              </p>
            ) : null}
            <button
              type="button"
              onClick={handlePickAttachment}
              disabled={formDisabled}
              className={cn(
                "flex h-12 w-full items-center justify-between rounded-[8px] bg-[#F4F4F4] px-4 py-3 text-grey-10 transition-colors hover:bg-[#EBEBEB] dark:bg-[#2C2C2C] dark:text-white dark:hover:bg-[#363636]",
                formDisabled && "pointer-events-none",
                isLoading && "opacity-60",
                created && "ring-1 ring-error-50/60"
              )}
            >
              <div className="min-w-0 flex-1 text-left">
                <span className="block truncate text-[14px] font-medium leading-[16.8px] text-grey-10 dark:text-white">
                  {attachment
                    ? truncateFilename(attachment.name)
                    : "Attach a File"}
                </span>
              </div>

              {attachment && !created ? (
                <span
                  role="button"
                  tabIndex={0}
                  aria-label="Remove attachment"
                  onClick={handleRemoveAttachment}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      handleRemoveAttachment(
                        e as unknown as React.MouseEvent
                      );
                    }
                  }}
                  className="ml-4 shrink-0 cursor-pointer text-grey-10/60 transition-colors hover:text-grey-10 dark:text-white/60 dark:hover:text-white"
                >
                  <Trash2 className="size-6" strokeWidth={1.75} />
                </span>
              ) : (
                <DocumentUpload className="ml-4 size-6 shrink-0 text-grey-10/60 dark:text-white/60" />
              )}
            </button>
            {created ? (
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <p role="alert" className="min-w-0 flex-1 text-[13px] leading-[18px] text-error-50">
                  {attachmentFailure}
                </p>
                <div className="flex shrink-0 gap-3">
                  {canRetryAttachment ? (
                    <button
                      type="button"
                      onClick={onRetryAttachment}
                      disabled={isLoading}
                      className="text-[13px] font-medium text-primary-50 hover:underline disabled:opacity-50"
                    >
                      Try again
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={onSkipAttachment}
                    disabled={isLoading}
                    className="text-[13px] font-medium text-grey-10/70 hover:underline disabled:opacity-50 dark:text-white/70"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-1.5 text-[12px] leading-4 text-grey-dark-800 dark:text-[#a3a3a3]">
                {TICKET_ATTACHMENT_HINT}
              </p>
            )}
          </div>

          {/* Consent for sending logs. Default on; the backend redacts secrets
              (mnemonics, tokens, keys) before the bundle is uploaded. */}
          <label className="flex cursor-pointer items-start gap-2.5 pt-0.5">
            <input
              type="checkbox"
              checked={includeLogs}
              onChange={(e) => setIncludeLogs(e.target.checked)}
              disabled={formDisabled}
              className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary-50 disabled:cursor-not-allowed"
            />
            <span className="text-[13px] leading-[18px] tracking-[-0.26px] text-grey-dark-800 dark:text-[#a3a3a3]">
              Include application logs to help us debug (recommended). Secrets
              are removed before they are sent.
            </span>
          </label>
        </div>

        <div className="mt-6 space-y-3">
          {blocked && (
            <p
              role="alert"
              className="rounded-[8px] bg-red-50 px-4 py-3 text-[14px] leading-5 text-red-700 dark:bg-red-950/40 dark:text-red-300"
            >
              {BLOCKED_COPY}
            </p>
          )}
          {created ? null : (
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isSubmitDisabled}
            variant="primary"
            size="auto"
            className="h-[52px] w-full rounded-[8px] px-4 text-[18px] font-medium leading-5 tracking-[-0.36px] shadow-[0px_4px_4px_0px_rgba(4,65,149,0.1)]"
          >
            {isLoading ? "Submitting..." : "Submit Ticket"}
          </Button>
          )}

          <Button
            type="button"
            onClick={handleClose}
            disabled={isLoading}
            variant="defaultStable"
            size="auto"
            dotColor="rgba(0, 0, 0, 0.37)"
            className="h-[52px] w-full rounded-[8px] border border-grey-80 bg-white px-4 text-[18px] font-normal leading-5 tracking-[-0.36px] text-grey-10 hover:bg-grey-90 hover:rounded-[8px] dark:border-[#494949] dark:bg-[#2c2c2c] dark:text-white dark:hover:bg-[#373737]"
          >
            {created ? "Done" : "Cancel"}
          </Button>
        </div>
      </FramedDialog>
    );
  }
);

CreateTicketModal.displayName = "CreateTicketModal";

export default CreateTicketModal;
