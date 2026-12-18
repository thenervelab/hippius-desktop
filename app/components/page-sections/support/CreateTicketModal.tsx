"use client";

import React, { forwardRef, useImperativeHandle, useState } from "react";
import { Trash2 } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import {
  Input,
  inputFieldCompactControlClassName,
  inputFieldCompactShellClassName,
} from "@/components/ui/input";
import { DocumentUpload } from "@/components/ui/icons";
import { Select } from "@/components/ui/select/Select";
import Checkbox from "@/components/ui/Checkbox";
import { cn } from "@/lib/utils";
import { getFilePartsFromFileName } from "@/app/lib/utils/getFilePartsFromFileName";
import { toast } from "sonner";
import { pickTicketAttachment, type PickedAttachment } from "@/app/lib/tauri/support";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { ticketCategories } from "./ticketCategories";

export interface CreateTicketData {
  subject: string;
  priority: "low" | "normal" | "high" | "urgent";
  category: string;
  description: string;
  attachment?: PickedAttachment | null;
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

const labelClassName = "text-body-04 text-drive-text-muted";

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
  ({ open, onClose, onSubmit, isLoading = false, blocked = false }, ref) => {
    const [subject, setSubject] = useState("");
    const [category, setCategory] = useState("");
    const [severity, setSeverity] = useState<CreateTicketData["priority"] | "">(
      ""
    );
    const [description, setDescription] = useState("");
    const [attachment, setAttachment] = useState<PickedAttachment | null>(null);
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
      if (isLoading) return;
      // Unfiltered, matching the reply dialog (`TicketMessagesDialog`) and what
      // the backend accepts (it uploads any bytes as application/octet-stream).
      // An images-only filter here made a user's own log/diagnostic zip
      // unselectable — the picker greys it out, so the attempt reads as "I sent
      // it and it never arrived" rather than as a rejection.
      try {
        const selected = await pickTicketAttachment();
        if (selected) setAttachment(selected);
      } catch (error) {
        toast.error(errorMessage(error));
      }
    };

    const handleRemoveAttachment = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setAttachment(null);
    };

    const handleClose = () => {
      // Not while it is being sent: if that fails, what was typed is kept.
      if (isLoading) return;
      resetForm();
      onClose();
    };

    const isSubmitDisabled =
      isLoading || !subject || !category || !severity || !description;

    return (
      <Dialog
        open={open}
        onClose={handleClose}
        header="band"
        size="lg"
        title="New ticket"
        footer={
          <>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={handleClose}
              disabled={isLoading}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="xs"
              onClick={handleSubmit}
              disabled={isSubmitDisabled}
            >
              {isLoading ? "Submitting..." : "Submit ticket"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <Input
            type="text"
            fieldSize="dialog"
            label="Subject"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Choose a subject for this ticket"
            disabled={isLoading}
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="ticket-category" className={labelClassName}>
                Category
              </label>
              <Select
                id="ticket-category"
                triggerClassName="h-[38px] rounded-panel px-2"
                value={category}
                onValueChange={setCategory}
                options={ticketCategories}
                placeholder="Choose category"
                disabled={isLoading}
                ariaLabel="Category"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="ticket-severity" className={labelClassName}>
                Priority
              </label>
              <Select
                id="ticket-severity"
                triggerClassName="h-[38px] rounded-panel px-2"
                value={severity}
                onValueChange={(value) =>
                  setSeverity(value as CreateTicketData["priority"])
                }
                options={severities}
                placeholder="Choose priority"
                disabled={isLoading}
                ariaLabel="Priority"
              />
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="ticket-description" className={labelClassName}>
              Description
            </label>
            <div
              className={cn(
                inputFieldCompactShellClassName,
                "h-auto min-h-[110px] items-start rounded-panel px-2 py-2",
                isLoading && "cursor-not-allowed opacity-60",
              )}
            >
              <textarea
                id="ticket-description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe the issue you are facing"
                rows={4}
                disabled={isLoading}
                className={cn(
                  inputFieldCompactControlClassName,
                  "h-auto min-h-[90px] resize-none",
                )}
              />
            </div>
          </div>

          {/* Tauri-native file picker: a quiet row with the upload icon on
              the right, swapped for a trash icon once a file is attached. */}
          <button
            type="button"
            onClick={handlePickAttachment}
            disabled={isLoading}
            className={cn(
              "flex h-[38px] w-full items-center justify-between rounded-panel bg-drive-muted px-2 text-drive-text-menu transition-colors hover:bg-drive-nav-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
              isLoading && "pointer-events-none opacity-60",
            )}
          >
            <span className="min-w-0 flex-1 truncate text-left text-body-03">
              {attachment ? truncateFilename(attachment.name) : "Attach a file"}
            </span>

            {attachment ? (
              <span
                role="button"
                tabIndex={0}
                aria-label="Remove attachment"
                onClick={handleRemoveAttachment}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    handleRemoveAttachment(e as unknown as React.MouseEvent);
                  }
                }}
                className="ml-3 shrink-0 cursor-pointer text-drive-text-muted transition-colors hover:text-drive-text"
              >
                <Trash2 className="size-4" strokeWidth={1.75} />
              </span>
            ) : (
              <DocumentUpload className="ml-3 size-4 shrink-0 text-drive-text-muted" />
            )}
          </button>

          {/* Consent for sending logs. Default on; the backend redacts secrets
              (mnemonics, tokens, keys) before the bundle is uploaded. */}
          <div
            className="flex cursor-pointer items-start gap-2.5"
            onClick={() => {
              if (!isLoading) setIncludeLogs((on) => !on);
            }}
          >
            <Checkbox
              checked={includeLogs}
              onChange={() => setIncludeLogs((on) => !on)}
              disabled={isLoading}
              size="md"
              ariaLabel="Include application logs"
              className="mt-0.5"
            />
            <span className="text-body-04 text-drive-text-muted">
              Include application logs to help us debug (recommended). Secrets
              are removed before they are sent.
            </span>
          </div>

          {blocked && (
            <p
              role="alert"
              className="rounded-[8px] bg-drive-danger-soft px-3 py-2.5 text-body-04 text-drive-danger"
            >
              {BLOCKED_COPY}
            </p>
          )}
        </div>
      </Dialog>
    );
  }
);

CreateTicketModal.displayName = "CreateTicketModal";

export default CreateTicketModal;
