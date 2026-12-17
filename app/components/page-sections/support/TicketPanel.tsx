"use client";

import { useAtom } from "jotai";

import { ticketPanelTargetAtom } from "@/app/lib/global-atoms/sidePanelAtoms";

import TicketMessagesDialog from "./TicketMessagesDialog";

/**
 * The open ticket in the page's side panel slot (`ResponsiveContent`). Help
 * sets the atom, and clears it when it goes.
 */
export default function TicketPanel() {
  const [ticket, setTicket] = useAtom(ticketPanelTargetAtom);
  return <TicketMessagesDialog open={ticket !== null} onClose={() => setTicket(null)} ticket={ticket} />;
}
