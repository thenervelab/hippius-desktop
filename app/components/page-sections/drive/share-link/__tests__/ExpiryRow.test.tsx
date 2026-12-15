import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { createStore, Provider } from "jotai";

const getExpiryDayRange = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/tauri/shares", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/tauri/shares")>()),
  getExpiryDayRange,
}));

import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { FinishedLinkExpiryRow } from "../ExpiryRow";

const RANGE = { min: "2099-01-02", max: "2099-12-31" };

function setup(over: Partial<ComponentProps<typeof FinishedLinkExpiryRow>> = {}, dates = true) {
  const store = createStore();
  store.set(serverCapabilitiesAtom, { shares: true, share_expiry_date: dates } as never);
  const onChange = vi.fn();
  const onDate = vi.fn();
  const row = (props: typeof over) => (
    <Provider store={store}>
      <FinishedLinkExpiryRow
        ttl="7d"
        expiresAt="2099-01-08T12:00:00Z"
        saving={false}
        onChange={onChange}
        onDate={onDate}
        {...props}
      />
    </Provider>
  );
  const view = render(row(over));
  return { onChange, onDate, update: (next: typeof over) => view.rerender(row({ ...over, ...next })) };
}

beforeEach(() => {
  getExpiryDayRange.mockReset().mockResolvedValue(RANGE);
});

describe("FinishedLinkExpiryRow", () => {
  it("changes the link as soon as a choice is picked", () => {
    const { onChange } = setup();
    expect(screen.getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Never" }));
    expect(onChange).toHaveBeenCalledWith("never");
  });

  it("saves a day only once one Rust offers is picked, and closes when it is saved", async () => {
    const { onDate, update } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Pick a date" }));
    const field = screen.getByLabelText("Ends on");
    expect(field).toHaveAttribute("min", RANGE.min);
    expect(field).toHaveAttribute("max", RANGE.max);
    const save = screen.getByRole("button", { name: /save/i });
    expect(save).toBeDisabled();

    fireEvent.change(field, { target: { value: "2101-01-01" } });
    expect(save).toBeDisabled();
    fireEvent.change(field, { target: { value: "2099-03-04" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(onDate).toHaveBeenCalledWith("2099-03-04");

    update({ ttl: null, expiresAt: "2099-03-04T23:59:59Z" });
    expect(screen.queryByLabelText("Ends on")).toBeNull();
    expect(screen.getByTestId("link-expiry-ends")).toHaveTextContent(/^Ends .*2099/);
  });

  it("offers no date on a server that takes presets only, or for a folder link", async () => {
    setup({}, false);
    expect(screen.queryByRole("button", { name: "Pick a date" })).toBeNull();
    expect(getExpiryDayRange).not.toHaveBeenCalled();

    setup({ onDate: undefined });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Pick a date" })).toBeNull());
  });

  it("only states the expiry of a link that is changed elsewhere", () => {
    setup({ onChange: undefined, onDate: undefined });
    expect(screen.getByTestId("link-expiry")).toHaveTextContent(/2099/);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
