import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { PassphraseStrength } from "@/app/lib/utils/recovery";
import { MnemonicField, PasswordField, StrengthMeter, seedWordsFor } from "../_shared";

describe("MnemonicField", () => {
  it("uses the shared Input shell, not a one-off textarea", () => {
    render(
      <MnemonicField
        label="Recovery seed"
        value=""
        onChange={() => {}}
        placeholder="Enter or paste your 12-word recovery seed"
      />
    );

    const field = screen.getByPlaceholderText(/12-word recovery seed/i);
    expect(field.tagName).toBe("TEXTAREA");
    expect(field.className).toContain("resize-none");
    expect(field.parentElement?.className).toContain("rounded-field");
    expect(field.parentElement?.className).toContain("border-drive-border");
    expect(field.parentElement?.className).toContain("bg-drive-surface");
    expect(field.parentElement?.className).not.toContain("rounded-md");
  });

  it("paints the invalid border and the error in the danger colour", () => {
    render(
      <MnemonicField
        label="Recovery seed"
        value="wrong words"
        onChange={() => {}}
        errorMessage="These words don't match this account's files."
        placeholder="Enter or paste your 12-word recovery seed"
      />
    );

    const field = screen.getByPlaceholderText(/12-word recovery seed/i);
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field.parentElement?.className).toContain("border-drive-danger");
    const error = screen.getByText(/don't match this account's files/i);
    expect(error.className).toContain("text-drive-danger");
    expect(error).toHaveAttribute("role", "alert");
    expect(field.getAttribute("aria-describedby")).toBe(error.id);
    expect(screen.getByLabelText("Recovery seed")).toBe(field);
  });

  it("forwards typed text through onChange", () => {
    const onChange = vi.fn();
    render(
      <MnemonicField
        label="Recovery seed"
        value=""
        onChange={onChange}
        placeholder="Enter or paste your 12-word recovery seed"
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/12-word recovery seed/i), {
      target: { value: "abandon abandon abandon" },
    });
    expect(onChange).toHaveBeenCalledWith("abandon abandon abandon");
  });
});

describe("PasswordField", () => {
  it("is labelled by its label alone, not by its error text", () => {
    render(
      <PasswordField
        label="Unlock password"
        value="x"
        onChange={() => {}}
        errorMessage="Wrong password. Try again."
      />
    );
    const field = screen.getByLabelText("Unlock password");
    expect(field.tagName).toBe("INPUT");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Wrong password. Try again.");
    expect(field.getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("has no error wiring while there is no error", () => {
    render(<PasswordField label="Unlock password" value="" onChange={() => {}} />);
    const field = screen.getByLabelText("Unlock password");
    expect(field).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("drops the Caps Lock note when the field loses focus", () => {
    render(<PasswordField label="Unlock password" value="" onChange={() => {}} />);
    const field = screen.getByLabelText("Unlock password");
    fireEvent.keyDown(field, { key: "A", modifierCapsLock: true });
    expect(screen.getByText("Caps Lock is on.")).toBeInTheDocument();
    fireEvent.blur(field);
    expect(screen.queryByText("Caps Lock is on.")).not.toBeInTheDocument();
  });
});

describe("seedWordsFor", () => {
  it("calls the words an access key for accounts that sign in with them", () => {
    expect(seedWordsFor("mnemonic")).toMatchObject({ name: "access key", title: "Access key" });
  });

  it("calls them a recovery seed for everyone else", () => {
    for (const auth of ["oauth", null, undefined] as const) {
      expect(seedWordsFor(auth)).toMatchObject({ name: "recovery seed", title: "Recovery seed" });
    }
  });
});

describe("StrengthMeter", () => {
  const strength = (over: Partial<PassphraseStrength>): PassphraseStrength => ({
    bits: 49.6,
    verdict: "ok",
    label: "Almost there",
    progressPercent: 99,
    hints: ["Add another word or two. You can continue once it's Strong."],
    acceptableForSubmit: false,
    ...over,
  });

  const filledSegments = () =>
    Array.from(screen.getByTestId("strength-meter-bar").children).map(
      (el) => el.getAttribute("data-filled") === "true"
    );

  it("fills 3 of 4 segments for Almost there and shows no bits, even at 49.6 bits", () => {
    const { container } = render(<StrengthMeter strength={strength({})} />);
    expect(filledSegments()).toEqual([true, true, true, false]);
    expect(screen.getByText("Almost there")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/bits/i);
    expect(container.textContent).not.toMatch(/\b50\b/);
  });

  it("fills one segment per verdict, in the verdict's colour", () => {
    const cases = [
      { verdict: "too_short", label: "Too short", filled: 1, colour: "bg-drive-text-subtle" },
      { verdict: "weak", label: "Weak", filled: 2, colour: "bg-drive-danger" },
      { verdict: "ok", label: "Almost there", filled: 3, colour: "bg-drive-warning" },
      { verdict: "strong", label: "Strong", filled: 4, colour: "bg-drive-success" },
    ] as const;
    for (const c of cases) {
      const { unmount } = render(
        <StrengthMeter strength={strength({ verdict: c.verdict, label: c.label })} />
      );
      const segments = Array.from(screen.getByTestId("strength-meter-bar").children);
      expect(segments).toHaveLength(4);
      segments.forEach((el, i) => {
        if (i < c.filled) expect(el.className).toContain(c.colour);
        else expect(el.className).toContain("bg-drive-border");
      });
      expect(filledSegments().filter(Boolean)).toHaveLength(c.filled);
      unmount();
    }
  });

  it("keeps the bar out of the accessibility tree and announces only the hint", () => {
    render(<StrengthMeter strength={strength({})} />);
    expect(screen.getByTestId("strength-meter-bar")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Add another word or two. You can continue once it's Strong."
    );
  });

  it("draws no bar while nothing has been typed", () => {
    render(<StrengthMeter strength={null} />);
    expect(screen.queryByTestId("strength-meter-bar")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});
