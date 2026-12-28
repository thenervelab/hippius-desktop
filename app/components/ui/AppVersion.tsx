"use client";

import { useState, useEffect } from "react";
import { getVersion } from "@tauri-apps/api/app";

/**
 * The app's version, as the bare number (`0.6.28`). `short` writes it the way
 * the sidebar does: `v0.6.28`, with the full number as its tooltip.
 */
export default function AppVersion({ short = false, className }: { short?: boolean; className?: string }) {
  const [version, setVersion] = useState<string>("");

  useEffect(() => {
    getVersion().then((v) => setVersion(v));
  }, []);

  if (!short) return <span className={className}>{version}</span>;
  const label = version ? `v${version}` : "";
  return (
    <span className={className} title={label ? `Version ${version}` : undefined}>
      {label}
    </span>
  );
}
