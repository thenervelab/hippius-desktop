import { act, render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { toast } from "sonner";

import { PortalToaster } from "../PortalToaster";

// Sonner puts its stylesheet in the page after ours, with rules as strong as
// `data-[styled=true]:`. A look class without `!` loses to it in the app and
// nowhere else: the pill was white, with its white description unreadable.
describe("the toast's look", () => {
  it("is set with rules Sonner's own stylesheet cannot beat", async () => {
    render(<PortalToaster theme="light" />);
    await act(async () => {
      toast("Moved to Trash", { description: "Items in Trash are deleted forever after 30 days." });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const pill = document.querySelector("[data-sonner-toast]")!;
    const look = pill.className.split(/\s+/).filter((cls) => cls.startsWith("data-[styled=true]:"));
    expect(look).toContain("data-[styled=true]:!bg-drive-toast");
    expect(look).toContain("data-[styled=true]:!text-drive-toast-text");
    const weak = look.filter((cls) => !cls.startsWith("data-[styled=true]:!") && !cls.endsWith("max-w-full"));
    expect(weak).toEqual([]);
  });
});
