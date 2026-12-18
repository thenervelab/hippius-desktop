"use client";

import {
  useMutation,
  UseMutationOptions,
  UseMutationResult,
  useQueryClient,
} from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { useWalletAuth } from "@/lib/wallet-auth-context";

// Request payload for uploading an attachment to a ticket message
export interface UploadTicketAttachmentPayload {
  ticket_id: string;
  message_id: string;
  /** The token `pickTicketAttachment` returned, never a path. */
  attachment: string;
}

// Response type for a ticket attachment
export interface TicketAttachment {
  id: number;
  filename: string;
  file: string;
  uploaded_at: string;
}

/**
 * Hook to upload an attachment to a ticket message.
 *
 * Rust reads the file the user picked (by its token) and does the multipart
 * upload, so no URL, auth token or file path is in the frontend.
 */
export default function useUploadTicketAttachment(
  options?: Omit<
    UseMutationOptions<TicketAttachment, Error, UploadTicketAttachmentPayload>,
    "mutationFn"
  >,
): UseMutationResult<TicketAttachment, Error, UploadTicketAttachmentPayload> {
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();

  return useMutation<TicketAttachment, Error, UploadTicketAttachmentPayload>({
    mutationFn: async (payload: UploadTicketAttachmentPayload) => {
      if (!polkadotAddress) {
        throw new Error("No wallet address available");
      }

      const { ticket_id, message_id, attachment } = payload;

      return invoke<TicketAttachment>("upload_ticket_attachment", {
        accountId: polkadotAddress,
        ticketId: ticket_id,
        messageId: message_id,
        attachment,
      });
    },
    onSuccess: (data, variables) => {
      queryClient.invalidateQueries({
        // The list is kept under the ticket's number.
        queryKey: ["supportTicketMessages", Number(variables.ticket_id)],
      });
      queryClient.invalidateQueries({
        queryKey: ["ticketMessage", variables.ticket_id, variables.message_id],
      });
    },
    ...options,
  });
}
