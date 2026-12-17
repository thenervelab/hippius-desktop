import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const invoke = vi.fn();
const openUrl = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (...args: unknown[]) => openUrl(...args) }));

import HelpLinks, { STATUS_URL } from "../HelpLinks";

function renderLinks() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HelpLinks />
    </QueryClientProvider>,
  );
}

describe("HelpLinks", () => {
  beforeEach(() => {
    invoke.mockReset();
    openUrl.mockReset();
  });
  afterEach(cleanup);

  it.each([
    ["operational", "All systems normal"],
    ["degraded", "Some services are slow"],
    ["outage", "Service outage"],
    ["unknown", "Status unavailable"],
  ])("says the status page's %s state in the System status card", async (state, line) => {
    invoke.mockResolvedValue(state);
    renderLinks();
    const status = await screen.findByTestId("service-state");
    expect(status).toHaveAttribute("data-state", state);
    expect(status).toHaveTextContent(line);
    expect(invoke).toHaveBeenCalledWith("get_service_status");
  });

  it("reads a failed or unexpected answer as unavailable, never an error", async () => {
    invoke.mockRejectedValue(new Error("no route"));
    renderLinks();
    expect(await screen.findByText("Status unavailable")).toBeInTheDocument();

    cleanup();
    invoke.mockResolvedValue("sunny");
    renderLinks();
    expect(await screen.findByText("Status unavailable")).toBeInTheDocument();
  });

  it("opens the full status page in the browser", async () => {
    invoke.mockResolvedValue("operational");
    renderLinks();
    fireEvent.click(await screen.findByRole("button", { name: /System status/ }));
    expect(openUrl).toHaveBeenCalledWith(STATUS_URL);
  });
});
