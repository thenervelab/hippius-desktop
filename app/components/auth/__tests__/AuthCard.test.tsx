import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import { AuthCard, AuthLegal } from "../AuthCard";

describe("AuthCard", () => {
  it("is headed by its title, with the line under it only when there is one", () => {
    const { rerender } = render(<AuthCard title="Sign in to Hippius Drive">form</AuthCard>);
    expect(screen.getByRole("heading", { name: "Sign in to Hippius Drive" })).toBeInTheDocument();
    rerender(<AuthCard title="We couldn't sign you in" description="The link has expired." />);
    expect(screen.getByText("The link has expired.")).toBeInTheDocument();
  });

  it("opens the terms and the privacy policy outside the app", () => {
    render(<AuthLegal version="1.2.3" />);
    expect(screen.getByText("Version 1.2.3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Terms and Conditions" }));
    fireEvent.click(screen.getByRole("button", { name: "Privacy Policy" }));
    expect(openUrl.mock.calls.map(([url]) => url)).toEqual([
      "https://hippius.com/terms-and-conditions",
      "https://hippius.com/privacy-policy",
    ]);
  });
});
