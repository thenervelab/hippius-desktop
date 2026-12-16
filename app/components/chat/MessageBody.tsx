"use client";

import { type MouseEvent, useMemo } from "react";

import { isEmojiOnly } from "@/lib/chat/emoji";
import { plainTextToHtml, sanitizeHtml } from "@/lib/chat/html";
import { parseMatrixLink } from "@/lib/chat/links";
import type { MessageBody as Body } from "@/lib/chat/timeline";
import { cn } from "@/lib/utils";

interface MessageBodyProps {
  body: Body;
  senderName: string;
  /** Called when a `matrix.to` user link is clicked, with the user id. */
  onMentionClick?: (userId: string) => void;
  /** Called when a message permalink is clicked, with the room (id or alias) and event id. */
  onEventLinkClick?: (roomId: string, eventId: string) => void;
  /** Called when a room permalink (no event) is clicked, with the room id or alias. */
  onRoomLinkClick?: (roomId: string) => void;
  className?: string;
}

/**
 * Prose classes for message HTML: tight paragraphs, inline code, quotes,
 * mention pills (`a[data-mention]`). Kept as one string so both the
 * timeline and the thread panel render identically.
 */
export const messageProseClassName = cn(
  "break-words text-[15px] leading-[1.45] text-drive-text",
  "[&_p]:my-0 [&_p+p]:mt-2",
  "[&_a]:text-drive-accent-link [&_a]:underline [&_a]:underline-offset-2 hover:[&_a]:opacity-80",
  "[&_a[data-mention]]:no-underline [&_a[data-mention]]:rounded [&_a[data-mention]]:bg-drive-accent/10 [&_a[data-mention]]:px-1 [&_a[data-mention]]:font-medium",
  "[&_code]:rounded [&_code]:bg-drive-muted [&_code]:px-1 [&_code]:py-px [&_code]:font-mono [&_code]:text-[13px] [&_code]:text-drive-danger",
  "[&_pre]:my-1 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-drive-border [&_pre]:bg-drive-muted [&_pre]:p-2",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-drive-text",
  "[&_blockquote]:my-1 [&_blockquote]:border-l-4 [&_blockquote]:border-drive-border [&_blockquote]:pl-3 [&_blockquote]:text-drive-text-muted",
  "[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:text-[15px] [&_h3]:font-semibold",
  "[&_del]:text-drive-text-muted",
  "[&_span[data-mx-spoiler]]:rounded [&_span[data-mx-spoiler]]:bg-drive-text [&_span[data-mx-spoiler]]:text-drive-text hover:[&_span[data-mx-spoiler]]:bg-transparent",
  "[&_table]:my-1 [&_table]:border-collapse [&_td]:border [&_td]:border-drive-border [&_td]:px-2 [&_td]:py-0.5 [&_th]:border [&_th]:border-drive-border [&_th]:px-2 [&_th]:py-0.5",
);

/** Message content as safe HTML, with mention / permalink click routing. */
export default function MessageBody({ body, senderName, onMentionClick, onEventLinkClick, onRoomLinkClick, className }: MessageBodyProps) {
  const html = useMemo(() => {
    if (body.redacted || body.decryptionFailed) return "";
    const source = body.formatted ? sanitizeHtml(body.formatted) : plainTextToHtml(body.text);
    return body.emote ? `<em>${sanitizeHtml(senderName)} ${source}</em>` : source;
  }, [body, senderName]);

  if (body.redacted) {
    return <p className={cn("text-sm italic text-drive-text-muted", className)}>This message was deleted.</p>;
  }
  if (body.decryptionFailed) {
    return (
      <p className={cn("text-sm italic text-drive-text-muted", className)}>
        Unable to decrypt: the keys for this message are not on this device yet.
      </p>
    );
  }

  const big = !body.formatted && isEmojiOnly(body.text);

  // matrix.to links and `matrix:` URIs are the app's own navigation, never
  // the webview's: the sanitiser gives them no `target="_blank"`, so letting
  // the default action run would navigate the app window itself to them.
  // Percent-encoded and raw forms are decoded by `parseMatrixLink` before
  // routing. One this app cannot route (an id it does not know the form of)
  // does nothing.
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest("a");
    if (!anchor) return;
    const link = parseMatrixLink(anchor.getAttribute("href") ?? "");
    if (!link) {
      if (anchor.target !== "_blank") event.preventDefault();
      return;
    }
    event.preventDefault();
    switch (link.kind) {
      case "user":
        onMentionClick?.(link.userId);
        return;
      case "event":
        onEventLinkClick?.(link.roomId, link.eventId);
        return;
      case "room":
        onRoomLinkClick?.(link.roomId);
        return;
    }
  };

  return (
    <div
      className={cn(messageProseClassName, big && "text-[40px] leading-tight", body.notice && "text-drive-text-muted", className)}
      onClick={onClick}
      // Sanitised by `sanitizeHtml` / produced by `plainTextToHtml`; both escape text nodes.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
