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
import FloatingPanel from "@/components/ui/FloatingPanel";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { errorMessage, userFacingErrorOr } from "@/app/lib/utils/errorUtils";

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

interface TicketMessagesDialogProps {
  open: boolean;
  onClose: () => void;
  ticket: SupportTicket | null;
  onCloseTicket?: (ticket: SupportTicket) => void;
}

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
        label: "In Progress",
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

/** A reply being written: its text and the files picked for it. */
interface Draft {
  text: string;
  attachments: PickedAttachment[];
}

const EMPTY_DRAFT: Draft = { text: "", attachments: [] };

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

  const handleSendMessage = async () => {
    if (!messageText.trim() || !ticket) return;

    const currentText = messageText.trim();
    const currentAttachments = attachments;
    // The answer belongs to this ticket, also when another is open by then.
    const ticketId = ticket.id;

    changeDraft(ticketId, () => EMPTY_DRAFT);

    try {
      const newMessage = await postMessage({
        ticket_id: ticketId.toString(),
        message_type: "public",
        body: currentText,
      });

      if (currentAttachments.length > 0 && newMessage?.id) {
        setIsUploadingAttachments(true);

        try {
          await Promise.all(
            currentAttachments.map((att) =>
              uploadAttachment({
                ticket_id: ticketId.toString(),
                message_id: newMessage.id.toString(),
                attachment: att.token,
              })
            )
          );
        } catch (uploadError) {
          toast.error(errorMessage(uploadError));
        } finally {
          setIsUploadingAttachments(false);
        }
      }

      toast.success("Message sent successfully!");

      await refetch();

      setTimeout(() => {
        scrollToBottom();
      }, 50);
    } catch (error) {
      changeDraft(ticketId, (draft) => ({
        text: draft.text || currentText,
        attachments: [...currentAttachments, ...draft.attachments],
      }));
      toast.error(userFacingErrorOr(error, "Failed to send message"));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  const handleRemoveAttachment = (index: number) => {
    if (!ticket) return;
    changeDraft(ticket.id, (draft) => ({
      ...draft,
      attachments: draft.attachments.filter((_, i) => i !== index),
    }));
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
    <FloatingPanel
      open={open}
      onClose={onClose}
      title={ticket?.subject || "Ticket Details"}
      description="Messages for this support ticket"
      className="h-[514px]"
      bodyClassName="gap-0 p-0"
      // The conversation opens on the reply box, as before.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}
      footer={
        <div className="-mx-3 flex w-[calc(100%+1.5rem)] flex-col">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="flex h-8 w-full items-center justify-between border-t border-drive-border bg-drive-muted px-4 text-body-04 text-drive-text-muted transition-colors hover:text-drive-text disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>Refresh</span>
            <Refresh3
              className={cn("size-4", isRefreshing && "animate-spin")}
            />
          </button>

          <div className="flex flex-col gap-2 border-t border-drive-border p-2">
            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {attachments.map((att, index) => (
                  <div
                    key={`${att.name}-${index}`}
                    className="flex items-center gap-2 rounded-lg border border-drive-border bg-drive-surface px-2 py-1"
                  >
                    <span className="max-w-[220px] truncate text-body-04 text-drive-text">
                      {att.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveAttachment(index)}
                      disabled={inputDisabled}
                      className="text-drive-text-muted transition-colors hover:text-drive-text disabled:opacity-50"
                      aria-label={`Remove ${att.name}`}
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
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
        </div>
      }
    >
      {/* Messages list */}
      <div
        ref={messagesContainerRef}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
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
    </FloatingPanel>
  );
};

export default TicketMessagesDialog;
