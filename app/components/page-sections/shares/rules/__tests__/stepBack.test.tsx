// The Share link dialog's levels: Escape leaves one at a time, and an editor
// with changes that are not saved is never left, or closed over, without a
// question.
import { useRef, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom";

vi.mock("@/components/page-sections/shares/insights/DriveUnlock", () => ({
  LockMark: () => null,
  useDriveUnlock: () => (then: () => void) => then(),
}));

import Dialog from "@/components/ui/Dialog";
import { RuleCards } from "../RuleCards";
import { DISCARD, DISCARD_QUESTION } from "../ruleSummaries";
import { StepsBackContext, takeStepBack, useStepBack, type StepBack } from "../stepBack";

const closed = vi.fn();

function More({ unsaved }: { unsaved: boolean }) {
  const [more, setMore] = useState(true);
  const edits = useRef<Record<string, boolean>>({ allowList: unsaved });
  useStepBack(more, (closing) => {
    if (closing) return false;
    setMore(false);
    return true;
  });
  if (!more) return <p>Main view</p>;
  return (
    <RuleCards
      unsaved={edits}
      rules={[{ id: "allowList", label: "Allow list", on: null, value: "Anyone", editor: <p>The lists</p> }]}
    />
  );
}

function ShareLink({ unsaved = false }: { unsaved?: boolean }) {
  const steps = useRef<StepBack[]>([]);
  return (
    <Dialog
      open
      title="Share link"
      onClose={() => {
        if (!takeStepBack(steps, true)) closed();
      }}
      onEscapeKeyDown={(event) => {
        if (takeStepBack(steps, false)) event.preventDefault();
      }}
    >
      <StepsBackContext.Provider value={steps}>
        <More unsaved={unsaved} />
      </StepsBackContext.Provider>
    </Dialog>
  );
}

const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
const openList = () => fireEvent.click(screen.getByRole("button", { name: /Allow list/ }));

beforeEach(() => closed.mockClear());

describe("the Share link dialog's levels", () => {
  it("leaves one level for each Escape, then closes", () => {
    render(<ShareLink />);
    openList();
    expect(screen.getByText("The lists")).toBeInTheDocument();
    escape();
    expect(screen.getByRole("button", { name: /Allow list/ })).toBeInTheDocument();
    escape();
    expect(screen.getByText("Main view")).toBeInTheDocument();
    expect(closed).not.toHaveBeenCalled();
    escape();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("asks before changes that are not saved are left or closed over", () => {
    render(<ShareLink unsaved />);
    openList();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(closed).not.toHaveBeenCalled();
    expect(screen.getByText(DISCARD_QUESTION)).toBeInTheDocument();
    expect(screen.getByText("The lists")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: DISCARD }));
    expect(screen.queryByText("The lists")).toBeNull();
  });

  it("closes at once when nothing is unsaved", () => {
    render(<ShareLink />);
    openList();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(closed).toHaveBeenCalledTimes(1);
  });
});
