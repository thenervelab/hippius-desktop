"use client";

import { useEffect, useRef, ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";

/** Starts Rust's block subscription, once per window. */
export function PolkadotApiProvider({ children }: { children: ReactNode }) {
  const initiatedRef = useRef(false);

  useEffect(() => {
    if (initiatedRef.current) return;
    initiatedRef.current = true;

    invoke("start_block_subscription").catch((err) => {
      console.warn("[PolkadotApi] Failed to start block subscription:", err);
    });

    // No `block_number_updated` listener here. Nothing in this window reads
    // the block number, and on Windows every distinct event a webview
    // receives leaves its script in WebView2 for good: a block every ~6 s,
    // for as long as the app runs. The tray popover, which does show it,
    // listens only while it is open (`useTrayPanelData`).
  }, []);

  return children;
}
