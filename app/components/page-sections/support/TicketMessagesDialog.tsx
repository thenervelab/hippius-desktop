"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  CircleDot,
  Clock,
  Loader2,
  MinusCircle,
  X,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import IconButton from "@/components/ui/IconButton";
import { SidePanel } from "@/components/ui/SidePanel";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  errorMessage,
  isRequestBlocked,
  plainErrorMessage,
  userFacingErrorOr,
} from "@/app/lib/utils/errorUtils";

import TicketMessageComponent from "./TicketMessage";
import {
  SupportTicket,
  TicketMessage,
} from "@/app/lib/hooks/useSupportTickets";
import useSupportTicketMessages from "@/app/lib/hooks/useSupportTicketMessages";
import usePostTicketMessage from "@/app/lib/hooks/usePostTicketMessage";
import useUploadTicketAttachment from "@/app/lib/hooks/useUploadTicketAttachment";
import { Refresh3, LinkChain } from "@/components/ui/icons";
import SendMessage from "@/components/ui/icons/SendMessage";
import { pickTicketAttachment, type PickedAttachment } from "@/app/lib/tauri/support";
import { TICKET_ATTACHMENT_HINT } from "@/app/lib/ticketAttachmentHint";

interface TicketMessagesDialogProps {
  open: boolean;
  onClose: () => void;
  ticket: SupportTicket | null;
}

const PANEL_WIDTH_PX = 380;

const PRIORITY_COLOR: Record<string, string> = {
  low: "text-drive-text-muted",
  medium: "text-drive-warning",
  normal: "text-drive-warning",
  high: "text-drive-danger",
  urgent: "font-semibold text-drive-danger",
};

const getSeverityColor = (priority: string): string =>
  PRIORITY_COLOR[priority?.toLowerCase?.()] ?? "text-drive-text-muted";

const formatSeverity = (severity: string): string =>
  severity.charAt(0).toUpperCase() + severity.slice(1).toLowerCase();

type InlineStatusConfig = {
  label: string;
  Icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  iconClassName: string;
  textClassName: string;
};

const getInlineStatus = (status: string): InlineStatusConfig => {
  const normalizedStatus = status.toLowerCase().replace(/\s+/g, "_");

  switch (normalizedStatus) {
    case "resolved":
      return {
        label: "Resolved",
        Icon: CheckCircle2,
        iconClassName: "text-drive-success",
        textClassName: "text-drive-text",
      };
    case "pending":
      return {
        label: "Pending",
        Icon: Clock,
        iconClassName: "text-drive-warning",
        textClassName: "text-drive-text",
      };
    // Legacy mid-conversation state — kept for tickets created before
    // the Open/Pending split shipped.
    case "in_progress":
      return {
        label: "In progress",
        Icon: Loader2,
        iconClassName: "text-drive-warning",
        textClassName: "text-drive-text",
      };
    case "closed":
      return {
        label: "Closed",
        Icon: XCircle,
        iconClassName: "text-drive-text-subtle",
        textClassName: "text-drive-text",
      };
    case "open":
      return {
        label: "Open",
        Icon: CircleDot,
        iconClassName: "text-drive-accent",
        textClassName: "text-drive-text",
      };
    default:
      return {
        label: status
          ? status.charAt(0).toUpperCase() + status.slice(1).toLowerCase()
          : "—",
        Icon: MinusCircle,
        iconClassName: "text-drive-text-subtle",
        textClassName: "text-drive-text",
      };
  }
};

/**
 * A file picked for a reply. One being sent is `uploading`; one whose upload
 * failed stays `failed`, with why and the message it belongs to, so it can be
 * tried again there or removed. It is never dropped in silence.
 */
interface DraftAttachment extends PickedAttachment {
  status?: "uploading" | "failed";
  error?: string;
  messageId?: string;
}

/** A reply being written: its text and the files picked for it. */
interface Draft {
  text: string;
  attachments: DraftAttachment[];
}

const ATTACH_FAILED = "The file couldn't be attached. Try again.";

const EMPTY_DRAFT: Draft = { text: "", attachments: [] };

/**
 * A ticket's conversation, in the side panel beside the list, as Insights and
 * Manage access open: the list stays readable, and the open ticket is marked
 * in it.
 */
const TicketMessagesDialog: React.FC<TicketMessagesDialogProps> = ({
  open,
  onClose,
  ticket,
}) => {
  // One draft for each ticket: a reply is never offered under another one, and
  // it is still there when its ticket is opened again.
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const { text: messageText, attachments } = (ticket && drafts[ticket.id]) || EMPTY_DRAFT;
  const changeDraft = (ticketId: number, change: (draft: Draft) => Draft) =>
    setDrafts((prev) => ({ ...prev, [ticketId]: change(prev[ticketId] ?? EMPTY_DRAFT) }));
  const [isUploadingAttachments, setIsUploadingAttachments] = useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const messagesContainerRef = React.useRef<HTMLDivElement>(null);
  const page = 1;

  const {
    data: messagesData,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useSupportTicketMessages(
    {
      ticket_id: ticket?.id || 0,
      page,
      limit: 500,
    },
    {
      enabled: !!ticket?.id && open,
    }
  );

  const { mutateAsync: postMessage, isPending: isPosting } =
    usePostTicketMessage();

  const { mutateAsync: uploadAttachment } = useUploadTicketAttachment();

  const messages: TicketMessage[] = messagesData?.results ?? [];

  const scrollToBottom = () => {
    if (messagesContainerRef.current) {
      requestAnimationFrame(() => {
        if (messagesContainerRef.current) {
          messagesContainerRef.current.scrollTop =
            messagesContainerRef.current.scrollHeight;
        }
      });
    }
  };

  // Scroll to bottom when messages load or change
  React.useEffect(() => {
    if (messages.length > 0 && !isLoading) {
      scrollToBottom();
    }
  }, [ticket?.id, messages.length, isLoading]);

  // Scroll to bottom when dialog opens
  React.useEffect(() => {
    if (open && messages.length > 0) {
      setTimeout(() => {
        scrollToBottom();
      }, 150);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Focus the input shortly after opening
  React.useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 150);
    return () => clearTimeout(timer);
  }, [open]);

  /** Change one picked file of `ticketId`'s draft. */
  const changeAttachment = (
    ticketId: number,
    token: string,
    change: Partial<DraftAttachment> | null,
  ) =>
    changeDraft(ticketId, (draft) => ({
      ...draft,
      attachments: change
        ? draft.attachments.map((att) => (att.token === token ? { ...att, ...change } : att))
        : draft.attachments.filter((att) => att.token !== token),
    }));

  /** Send one picked file to `messageId`; it leaves the draft once sent. */
  const sendAttachment = async (ticketId: number, att: DraftAttachment, messageId: string) => {
    changeAttachment(ticketId, att.token, { status: "uploading", error: undefined, messageId });
    try {
      await uploadAttachment({
        ticket_id: ticketId.toString(),
        message_id: messageId,
        attachment: att.token,
      });
      changeAttachment(ticketId, att.token, null);
      return true;
    } catch (uploadError) {
      changeAttachment(ticketId, att.token, {
        status: "failed",
        error: plainErrorMessage(uploadError, ATTACH_FAILED),
      });
      return false;
    }
  };

  const handleSendMessage = async () => {
    if (!messageText.trim() || !ticket) return;

    const currentText = messageText.trim();
    // Files not sent yet; a failed one stays with the message it was for.
    const toSend = attachments.filter((att) => !att.status);
    // The answer belongs to this ticket, also when another is open by then.
    const ticketId = ticket.id;

    // The text clears at once; the files stay listed until each is sent.
    changeDraft(ticketId, (draft) => ({ ...draft, text: "" }));

    try {
      const newMessage = await postMessage({
        ticket_id: ticketId.toString(),
        message_type: "public",
        body: currentText,
      });

      let failed = 0;
      if (toSend.length > 0 && newMessage?.id) {
        setIsUploadingAttachments(true);
        try {
          const sent = await Promise.all(
            toSend.map((att) => sendAttachment(ticketId, att, newMessage.id.toString()))
          );
          failed = sent.filter((ok) => !ok).length;
        } finally {
          setIsUploadingAttachments(false);
        }
      }

      if (failed > 0) {
        toast.error(
          failed === 1
            ? "Your message was sent, but a file wasn't attached."
            : "Your message was sent, but some files weren't attached."
        );
      } else {
        toast.success("Message sent successfully!");
      }

      await refetch();

      setTimeout(() => {
        scrollToBottom();
      }, 50);
    } catch (error) {
      // The files were never sent and are still in the draft.
      changeDraft(ticketId, (draft) => ({
        ...draft,
        text: draft.text || currentText,
      }));
      toast.error(
        isRequestBlocked(error)
          ? "Your message couldn't be sent. Remove pasted logs, file paths or code, then try again."
          : userFacingErrorOr(error, "Failed to send message")
      );
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleRemoveAttachment = (token: string) => {
    if (!ticket) return;
    changeAttachment(ticket.id, token, null);
  };

  const handleRetryAttachment = async (att: DraftAttachment) => {
    if (!ticket || !att.messageId) return;
    if (await sendAttachment(ticket.id, att, att.messageId)) {
      await refetch();
    }
  };

  const handleAttachClick = async () => {
    if (!ticket) return;
    const ticketId = ticket.id;
    try {
      const result = await pickTicketAttachment();
      if (result) {
        changeDraft(ticketId, (draft) => ({ ...draft, attachments: [...draft.attachments, result] }));
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };

  const handleRefresh = async () => {
    await refetch();
    setTimeout(() => {
      scrollToBottom();
    }, 0);
  };

  const inputDisabled =
    isPosting || isUploadingAttachments || ticket?.status === "closed";
  const couldNotLoad = isError && !messagesData;
  const isRefreshing = isFetching && !isLoading;

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      width={PANEL_WIDTH_PX}
      label={ticket?.subject || "Ticket"}
      focusKey={ticket ? String(ticket.id) : undefined}
    >
      <div className="flex shrink-0 items-start gap-1 border-b border-drive-border px-6 pb-3 pt-5">
        <h2 className="line-clamp-2 min-w-0 flex-1 break-words pt-0.5 text-[16px] font-semibold leading-[22px] tracking-[-0.2px] text-drive-text">
          {ticket?.subject}
        </h2>
        <IconButton label="Refresh messages" showTitle size="xs" onClick={handleRefresh} disabled={isRefreshing}>
          <Refresh3 className={cn(isRefreshing && "animate-spin")} />
        </IconButton>
        <IconButton label="Close" size="xs" onClick={onClose}>
          <X />
        </IconButton>
      </div>

      {/* Messages list */}
      <div
        ref={messagesContainerRef}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-4"
      >
        {isLoading ? (
          <div className="flex h-full items-center justify-center">
            <Loader2 className="size-6 animate-spin text-drive-accent" />
          </div>
        ) : couldNotLoad ? (
          <div role="alert" className="flex h-full flex-col items-center justify-center gap-3">
            <p className="text-body-03 text-drive-text-muted">
              Couldn&apos;t load the messages right now.
            </p>
            <Button variant="secondary" size="compact" onClick={handleRefresh} disabled={isRefreshing}>
              Try again
            </Button>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <p className="text-body-03 text-drive-text-muted">
              No messages yet
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {messages.map((message, index) => {
              const isStaff =
                message.author_is_staff ||
                (!message.author_is_staff && !message.author_is_requester);
              const isFirstMessage = index === 0;
              const inlineStatus = ticket
                ? getInlineStatus(ticket.status)
                : null;

              return (
                <div
                  key={message.id}
                  className={cn(
                    "flex",
                    isStaff ? "justify-start" : "justify-end",
                  )}
                >
                  {isFirstMessage && ticket && inlineStatus ? (
                    <div
                      className={cn(
                        "w-[264px] overflow-hidden border border-drive-border bg-drive-surface shadow-bevel",
                        isStaff
                          ? "rounded-br-[12px] rounded-tl-[12px] rounded-tr-[12px]"
                          : "rounded-bl-[12px] rounded-tl-[12px] rounded-tr-[12px]",
                      )}
                    >
                      <div className="flex items-center gap-2 border-b border-drive-border px-2 py-2">
                        <inlineStatus.Icon
                          className={cn(
                            "size-4 shrink-0",
                            inlineStatus.iconClassName,
                          )}
                          strokeWidth={1.8}
                        />
                        <span
                          className={cn(
                            "text-body-04",
                            inlineStatus.textClassName,
                          )}
                        >
                          {inlineStatus.label}
                        </span>
                        <div className="size-1.5 shrink-0 rounded-full bg-drive-border-strong" />
                        <span
                          className={cn(
                            "text-body-04",
                            getSeverityColor(ticket.priority),
                          )}
                        >
                          {formatSeverity(ticket.priority)}
                        </span>
                      </div>
                      <div className="px-3 py-3">
                        <TicketMessageComponent
                          isStaff={isStaff}
                          message={message}
                          showContainer={false}
                        />
                      </div>
                    </div>
                  ) : (
                    <TicketMessageComponent
                      message={message}
                      isStaff={isStaff}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 shrink-0 border-t border-drive-border px-6 py-3">
        {attachments.length > 0 ? (
          <ul className="flex flex-col gap-1.5" aria-label="Attachments">
            {attachments.map((att) => {
              const failed = att.status === "failed";
              return (
                <li
                  key={att.token}
                  className={cn(
                    "rounded-lg border bg-drive-surface px-2 py-1",
                    failed ? "border-drive-danger/30" : "border-drive-border",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {att.status === "uploading" ? (
                      <Loader2 className="size-3 shrink-0 animate-spin text-drive-text-muted" aria-hidden />
                    ) : null}
                    <span className="min-w-0 flex-1 truncate text-body-04 text-drive-text">
                      {att.name}
                    </span>
                    {att.status === "uploading" ? (
                      <span className="shrink-0 text-body-04 text-drive-text-muted">Sending</span>
                    ) : null}
                    {!att.status ? (
                      <button
                        type="button"
                        onClick={() => handleRemoveAttachment(att.token)}
                        disabled={inputDisabled}
                        className="shrink-0 text-drive-text-muted transition-colors hover:text-drive-text disabled:opacity-50"
                        aria-label={`Remove ${att.name}`}
                      >
                        <X className="size-3" />
                      </button>
                    ) : null}
                  </div>
                  {failed ? (
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                      <p role="alert" className="min-w-0 flex-1 text-body-04 text-drive-danger">
                        Not attached. {att.error}
                      </p>
                      <div className="flex shrink-0 gap-3">
                        <button
                          type="button"
                          onClick={() => handleRetryAttachment(att)}
                          disabled={inputDisabled}
                          className="text-body-04 font-medium text-drive-accent hover:underline disabled:opacity-50"
                        >
                          Try again
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveAttachment(att.token)}
                          className="text-body-04 font-medium text-drive-text-muted hover:underline"
                          aria-label={`Remove ${att.name}`}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {attachments.length > 0 ? (
          <p className="text-body-04 text-drive-text-muted">{TICKET_ATTACHMENT_HINT}</p>
        ) : null}

        <div className="flex min-h-[36px] items-center gap-2 rounded-field border border-drive-border bg-drive-surface px-3 py-2 shadow-inset-bevel focus-within:border-drive-accent">
          <input
            ref={inputRef}
            type="text"
            placeholder="Start typing"
            aria-label="Reply"
            value={messageText}
            onChange={(e) => {
              const text = e.target.value;
              if (ticket) changeDraft(ticket.id, (draft) => ({ ...draft, text }));
            }}
            onKeyDown={handleKeyDown}
            disabled={inputDisabled}
            className="min-w-0 flex-1 bg-transparent text-body-03 text-drive-text-menu placeholder:text-drive-text-subtle focus:outline-none disabled:opacity-50"
          />
          <button
            type="button"
            onClick={handleAttachClick}
            className="inline-flex shrink-0 items-center justify-center text-drive-text-muted transition-colors hover:text-drive-text disabled:cursor-not-allowed disabled:opacity-50"
            disabled={inputDisabled}
            aria-label="Attach files"
            title={TICKET_ATTACHMENT_HINT}
          >
            <LinkChain className="size-4" />
          </button>
          <button
            type="button"
            onClick={handleSendMessage}
            disabled={!messageText.trim() || inputDisabled}
            className="inline-flex shrink-0 items-center justify-center text-drive-text-muted transition-colors hover:text-drive-text disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Send message"
          >
            {isPosting || isUploadingAttachments ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <SendMessage className="size-4" />
            )}
          </button>
        </div>
      </div>
    </SidePanel>
  );
};

export default TicketMessagesDialog;
