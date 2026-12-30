// State-machine coverage for `ShareFileModal`.
//
// Both entry points now open on the chooser (expiry + public/password), then
// fan out to three terminal states from a single async IPC call: `running →
// done` on success, `running → error` on failure, and the user can drive
// `error → running` via "Try again" or `done → closed` via "Revoke". Each
// transition is the seam where users have historically gotten stuck (frozen
// spinner, silent failure, double-revoke), so we cover all three.

import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import { render, screen, waitFor, fireEvent, act, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import type { ReactNode } from "react";
// Resolves to the mocked `Channel` class below — used as the constructor
// for `expect.any(Channel)` in the call assertions.
import { Channel } from "@tauri-apps/api/core";
import { toast } from "sonner";

import ShareFileModal, { PASSWORD_NO_COMMENTS, SWITCHES_NOT_ON } from "../ShareFileModal";
import { FIRST_VIEW_EMAIL, LINK_EMAILS_NEED_SIGN_IN, SECURE_LINK } from "../SecureLinkSection";
import { DOWNLOAD_SWITCH, PAID, SWITCHES_NOTE_LOCKED } from "../LinkEngagementSwitches";
import { GATE_LABEL } from "@/components/page-sections/shares/insights/EmailGateSettings";
import {
  DOWNLOAD_LOCKED_PROMPT,
  DOWNLOAD_NOT_IN_PLAN,
  LOCKED_ACTION,
  LOCKED_PROMPT,
} from "@/components/page-sections/shares/insights/insightsView";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import {
  finderShareAtom,
  shareModalFileAtom,
  type FinderShareState,
  type ShareModalTarget,
} from "@/app/lib/global-atoms/sharesAtoms";

// `invoke` is the only side effect the modal performs; mocking it
// gives us full control over which terminal state we land in.
const invokeMock = vi.fn();
// The chat preview's two commands answer through their own mocks, so the
// share mint stays the first call `invokeMock` sees in every test.
const previewDefaultMock = vi.fn();
const setPreviewMock = vi.fn();
// Likewise the Insights / Comments / Reactions switches: none offered unless
// a test says so, which is what an older server answers.
const NO_SWITCHES = { insights: false, comments: false, reactions: false };
const linkDefaultMock = vi.fn().mockResolvedValue({ offered: NO_SWITCHES, on: NO_SWITCHES });
const setLinkMock = vi.fn().mockResolvedValue(undefined);
// The finished link reads its switches back; unanswered unless a test says.
const getLinkMock = vi.fn().mockRejectedValue(new Error("not read in this test"));
// The account's share-link emails: unread (an older server) unless a test
// says, so the first-view email switch stays hidden.
const getPrefsMock = vi.fn().mockRejectedValue(new Error("not offered"));
const setPrefsMock = vi.fn().mockResolvedValue(undefined);
// Whether link emails can reach the account: unknown (an older server)
// unless a test says.
const canReceiveMock = vi.fn().mockRejectedValue(new Error("not offered"));
// The finished link's email gate: a server without it unless a test says.
const getGateMock = vi.fn().mockResolvedValue({ offered: false, on: false, allowCount: 0, blockCount: 0, lists: null, inPlan: null });
// The finished link's NDA setting: a server without it unless a test says.
const getNdaMock = vi.fn().mockResolvedValue({ offered: false, on: false, text: null, editable: false, inPlan: null });
const PREVIEW_COMMANDS: Record<string, Mock> = {
  share_get_notification_preferences: getPrefsMock,
  share_set_notification_preferences: setPrefsMock,
  share_can_receive_link_emails: canReceiveMock,
  hcfs_share_preview_default: previewDefaultMock,
  hcfs_set_share_preview: setPreviewMock,
  share_link_settings_default: linkDefaultMock,
  share_set_link_settings: setLinkMock,
  share_get_link_settings: getLinkMock,
  share_get_gate: getGateMock,
  share_get_nda: getNdaMock,
};
// `createShare` opens a `Channel` for progress, so the mock module must
// expose a constructable `Channel`. The class is defined INLINE because
// `vi.mock` is hoisted above top-level declarations — referencing an
// outer `class` here throws "Cannot access before initialization". The
// stub mirrors the only bit the FE touches (a settable `onmessage`) and
// lets a test drive a progress update on the instance captured from
// `invokeMock`.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) =>
    (PREVIEW_COMMANDS[args[0] as string] ?? invokeMock)(...args),
  Channel: class {
    onmessage: ((message: unknown) => void) | null = null;
  },
}));
// `openUrl` is a Tauri plugin; the modal calls it on "Open in browser"
// but we don't drive that path in these tests.
vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));
// `sonner.toast.*` is a fire-and-forget side effect for status feedback;
// stubbing it keeps the test environment quiet.
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
// Whether the item already has a live link (`useExistingLinks`): none, and
// known, unless a test says so, so the create flow is what opens.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const existing = vi.hoisted(() => ({ link: null as any, loading: false }));
vi.mock("../useExistingLinks", () => ({
  useExistingLinks: () => ({ linkFor: () => existing.link, isLoadingFor: () => existing.loading }),
}));
const copyExisting = vi.hoisted(() => vi.fn());
vi.mock("../useCopyExistingLink", () => ({ useCopyExistingLink: () => copyExisting }));
// The Insights upgrade prompt's Upgrade goes to the plans page.
const routerPush = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: routerPush }) }));

// `navigator.clipboard.writeText` is invoked on the `done` transition
// (auto-copy) and on Copy clicks. jsdom doesn't ship a clipboard, so
// we install a stub on the navigator before each test.
function installClipboard(): { writeText: Mock } {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.assign(navigator, { clipboard: { writeText } });
  return { writeText };
}

function withProvider(
  node: ReactNode,
  file: { actualFileName?: string; name: string; label: string; size?: number },
) {
  const store = createStore();
  // Modal reads the target from this atom — populating it is the same signal a
  // `setShareModalFile(shareTargetFor(file, base))` handler from the file-row
  // context menu delivers in production. The surface resolves `relativePath`,
  // so the fixture supplies it rather than the modal deriving it.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store.set(shareModalFileAtom, { file, relativePath: file.actualFileName || file.name } as any);
  return <Provider store={store}>{node}</Provider>;
}

// Seeds the Finder-driven atom in the `choosing` state — the same signal
// `FinderShareListener` delivers when it maps the backend's
// `finder:share-choosing` event. The modal then opens its public/private picker.
function withFinderState(
  node: ReactNode,
  share: FinderShareState,
  store = createStore(),
) {
  store.set(finderShareAtom, share);
  return <Provider store={store}>{node}</Provider>;
}

// A parked Finder request awaiting the user's visibility choice. The stat
// fields are what the backend reads off the clicked path; `null` is the
// legitimate "could not stat" case, so the default keeps them unset and the
// tests that care supply their own.
const CHOOSING: FinderShareState = {
  kind: "choosing",
  id: "req-1",
  name: "big-movie.mov",
  sizeBytes: null,
  modifiedSecsAgo: null,
  isFolder: false,
  isFolderCopy: false,
  sizePending: false,
  refusal: null,
};

// A Finder folder outside every drive: Rust measured the copy it will upload
// and flagged that confirming uploads a copy rather than minting a live link.
const FOLDER_COPY: FinderShareState = {
  ...CHOOSING,
  name: "T2-KD",
  sizeBytes: 6_765_321,
  isFolder: true,
  isFolderCopy: true,
};

// A Finder folder inside a drive: a live link, minted with one request.
const FINDER_DRIVE_FOLDER: FinderShareState = {
  ...CHOOSING,
  name: "Photos",
  isFolder: true,
};

// A Finder folder whose placement Rust could not tell (drive roots
// unreadable): it may be a live link or a copy, so neither is promised.
const FINDER_UNKNOWN_FOLDER: FinderShareState = {
  ...CHOOSING,
  name: "Somewhere",
  isFolder: true,
  isFolderCopy: null,
};

/**
 * Accept the chooser's defaults (public, 7 days) and start the mint.
 *
 * Both entry points open on the chooser now, so every test that wants to reach
 * `running`/`done`/`error` goes through here first.
 */
function confirmChooser() {
  fireEvent.click(screen.getByRole("button", { name: /create share link/i }));
}

/** A link with a password is the one asked for with this switch. */
function passwordSwitch() {
  return screen.getByRole("switch", { name: "Require a password" });
}

/** The four lifetimes, beside "Expires". */
function expiryChoices() {
  return within(screen.getByRole("group", { name: "Link expires" }));
}

function chooseExpiry(name: string) {
  fireEvent.click(expiryChoices().getByRole("button", { name }));
}

/** Opens a rule card under the finished link's More settings: its editor is pushed in its place. */
async function openRule(id: string) {
  fireEvent.click(await screen.findByRole("button", { name: "More settings" }));
  const card = await screen.findByTestId(`rule-${id}`);
  fireEvent.click(within(card).getByRole("button"));
}

describe("ShareFileModal", () => {
  /**
   * REGRESSION: the modal is mounted permanently in the pages layout, so its
   * `useState` survives between shares. Before the chooser existed, the
   * auto-start effect reset state on every new file; when the chooser replaced
   * it, nothing did — so sharing a second file re-rendered straight into the
   * first file's `done` view, showing the wrong link.
   */
  it("starts a second share on the chooser, not the previous share's link", async () => {
    invokeMock.mockResolvedValue({
      shareToken: "tok-first",
      shareUrl: "https://drive.hippius.com/share/tok-first#k=FIRST",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    const store = createStore();
    /* eslint-disable @typescript-eslint/no-explicit-any */
    store.set(shareModalFileAtom, {
      file: { name: "first.pdf", actualFileName: "first.pdf", label: "Drive" },
      relativePath: "first.pdf",
    } as any);
    render(
      <Provider store={store}>
        <ShareFileModal />
      </Provider>,
    );

    confirmChooser();
    await screen.findByDisplayValue(/tok-first#k=FIRST/);

    // Close the modal the way every dismiss path does, then open it for a
    // different file — exactly the sequence a user performs.
    act(() => {
      store.set(shareModalFileAtom, null as any);
    });
    act(() => {
      store.set(shareModalFileAtom, {
        file: { name: "second.pdf", actualFileName: "second.pdf", label: "Drive" },
        relativePath: "second.pdf",
      } as any);
    });
    /* eslint-enable @typescript-eslint/no-explicit-any */

    // The second share must begin at the chooser with nothing minted yet.
    expect(await screen.findByRole("group", { name: "Secure link" })).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/tok-first/)).not.toBeInTheDocument();
    expect(screen.getByText("second.pdf")).toBeInTheDocument();
  });

  beforeEach(() => {
    invokeMock.mockReset();
    // Most files here are documents: no switch, unless a test says otherwise.
    previewDefaultMock.mockReset().mockResolvedValue({ offered: false, on: false });
    setPreviewMock.mockReset().mockResolvedValue(undefined);
    installClipboard();
  });

  it("shows running state then transitions to done with the share URL", async () => {
    invokeMock.mockResolvedValueOnce({
      shareToken: "tok-abc",
      shareUrl: "https://drive.hippius.com/share/tok-abc#k=KEY",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));

    // The in-app flow opens on the chooser, not a spinner — nothing is minted
    // until the user has picked an expiry and a visibility.
    expect(screen.getByRole("group", { name: "Secure link" })).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalled();
    confirmChooser();

    // Running state shows the spinner copy next.
    expect(screen.getByText(/encrypting and uploading/i)).toBeInTheDocument();

    // Then the URL surfaces in the read-only textarea.
    const textarea = await screen.findByDisplayValue(/drive\.hippius\.com\/share\/tok-abc#k=KEY/);
    expect(textarea).toBeInTheDocument();
    // The third arg is the progress `Channel`; assert the file coordinates
    // without pinning the channel instance.
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({
        folderLabel: "Drive",
        relativePath: "doc.pdf",
        ttl: "7d",
        visibility: "public",
        password: null,
        onProgress: expect.any(Channel),
      }),
    );
  });

  it("renders an indeterminate placeholder progress bar while running", async () => {
    // Hang the IPC so the modal stays in `running` long enough to inspect.
    invokeMock.mockReturnValueOnce(new Promise(() => {}));

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();

    const bar = await screen.findByRole("progressbar");
    // No backend progress yet, so the bar must be indeterminate — a
    // determinate `aria-valuenow` here would be a faked percentage.
    expect(bar).not.toHaveAttribute("aria-valuenow");
  });

  it("flips the bar to determinate when a ShareProgress update arrives", async () => {
    // Hang the IPC so the modal stays in `running`; we drive progress
    // manually through the channel the modal opened.
    invokeMock.mockReturnValueOnce(new Promise(() => {}));

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();

    // Indeterminate until the first update lands.
    expect(await screen.findByRole("progressbar")).not.toHaveAttribute("aria-valuenow");

    // Grab the Channel the modal passed to `invoke` and push a 50%
    // uploading update, exactly as the Rust backend's `send` would.
    const args = invokeMock.mock.calls[0][1] as {
      onProgress: {
        onmessage:
          | ((m: { phase: string; bytesDone: number; bytesTotal: number }) => void)
          | null;
      };
    };
    act(() => {
      args.onProgress.onmessage?.({ phase: "uploading", bytesDone: 50, bytesTotal: 100 });
    });

    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "50");
    expect(screen.getByText(/uploading/i)).toBeInTheDocument();
  });

  it("renders the error state when the IPC throws", async () => {
    invokeMock.mockRejectedValueOnce({ kind: "Hcfs", message: "create_share: server unhappy" });

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();

    await waitFor(() => {
      expect(screen.getByText(/couldn.?t create share link/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/create_share: server unhappy/)).toBeInTheDocument();
    // "Try again" is the documented retry affordance.
    expect(screen.getByRole("button", { name: /try again/i })).toBeInTheDocument();
  });

  it("retries from the error state when 'Try again' is clicked", async () => {
    invokeMock
      .mockRejectedValueOnce("network down")
      .mockResolvedValueOnce({
        shareToken: "tok-xyz",
        shareUrl: "https://drive.hippius.com/share/tok-xyz#k=KEY2",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      });

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();

    await waitFor(() => {
      expect(screen.getByText(/couldn.?t create share link/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    // Second call succeeds; URL appears.
    await screen.findByDisplayValue(/drive\.hippius\.com\/share\/tok-xyz#k=KEY2/);
    expect(invokeMock).toHaveBeenCalledTimes(2);
  });

  // The size in the chooser is the last human-readable checkpoint before a
  // share is minted. On 2026-08-31 two zips were right-clicked out of
  // ~/Downloads mid-download; both stat'd at exactly 4 MiB and both produced
  // links to a truncated archive. Every automated check downstream passed —
  // the blobs were internally consistent — so seeing "4.19 MB" against a file
  // known to be 6.8 MB was the only available way to catch it.
  it("shows the source size in the chooser so a half-downloaded file is visible", () => {
    render(
      withFinderState(<ShareFileModal />, {
        ...CHOOSING,
        name: "hippius-frontend-qa-mac.zip",
        sizeBytes: 4_194_304,
      }),
    );

    expect(screen.getByText("hippius-frontend-qa-mac.zip")).toBeInTheDocument();
    expect(screen.getByText("4.19 MB")).toBeInTheDocument();
  });

  // Both entry points must read the same, so the confirmation is checkable by
  // eye wherever the share started. The in-app path takes its number from the
  // listing row rather than a fresh stat.
  it("shows the size for an in-app share too, from the listing row", () => {
    render(
      withProvider(<ShareFileModal />, {
        name: "report.pdf",
        label: "Hippius-Team",
        size: 6_765_321,
      }),
    );
    expect(screen.getByText("6.77 MB")).toBeInTheDocument();
  });

  it("shows no size when the backend could not stat the file", () => {
    // `null` must render nothing at all. A "0 B" here would be a lie about a
    // file the backend simply could not measure.
    render(withFinderState(<ShareFileModal />, CHOOSING));
    expect(screen.queryByText(/\b0 B\b/)).not.toBeInTheDocument();
  });

  it("cautions when the file was modified moments ago, without blocking the share", () => {
    render(
      withFinderState(<ShareFileModal />, {
        ...CHOOSING,
        sizeBytes: 4_194_304,
        modifiedSecsAgo: 2,
      }),
    );

    expect(screen.getByText(/still downloading/i)).toBeInTheDocument();
    // A hint, never a gate — the same text is as true of a file just saved on
    // purpose, so the button stays live.
    expect(
      screen.getByRole("button", { name: /create share link/i }),
    ).toBeEnabled();
  });

  it("does not caution for a file that has been sitting still", () => {
    render(
      withFinderState(<ShareFileModal />, {
        ...CHOOSING,
        sizeBytes: 4_194_304,
        modifiedSecsAgo: 3_600,
      }),
    );
    expect(screen.queryByText(/still downloading/i)).not.toBeInTheDocument();
  });

  it("opens into the visibility chooser (not a spinner) for a Finder request", async () => {
    // `finder:share-choosing` fires the instant a right-click is received —
    // before anything is minted. The modal must show the password and expiry choices,
    // NOT a spinner, and must not call any mint IPC until the user confirms.
    render(withFinderState(<ShareFileModal />, CHOOSING));

    expect(screen.getByRole("group", { name: "Secure link" })).toBeInTheDocument();
    // Open to anyone with the link until a password is asked for.
    expect(passwordSwitch()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("big-movie.mov")).toBeInTheDocument();
    // Nothing minted yet, and never the in-app create path.
    expect(screen.queryByText(/encrypting and uploading/i)).not.toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_finder_confirm_share", expect.anything());
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_create_share", expect.anything());
  });

  it("confirms a public Finder share and shows the link without a password", async () => {
    const { writeText } = installClipboard();
    invokeMock.mockResolvedValueOnce({
      shareToken: "finder-tok",
      shareUrl: "https://drive.hippius.com/share/finder-tok#k=FK",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    });

    render(withFinderState(<ShareFileModal />, CHOOSING));

    // Default choice is public + 7 days; confirm mints it.
    confirmChooser();

    await screen.findByDisplayValue(/share\/finder-tok#k=FK/);
    // The confirm IPC carries the parked id + chosen visibility + a progress Channel.
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({
        requestId: "req-1",
        ttl: "7d",
        visibility: "public",
        password: null,
        onProgress: expect.any(Channel),
      }),
    );
    // Public link → no password field.
    expect(screen.queryByText(/send this password separately/i)).not.toBeInTheDocument();
    // Auto-copy runs for the minted link.
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("https://drive.hippius.com/share/finder-tok#k=FK");
    });
  });

  it("confirms a password-protected Finder share and shows the generated password", async () => {
    installClipboard();
    // Turning "Require a password" on asks the backend for a default first,
    // then the confirm mints with it.
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "hcfs_generate_share_password") {
        return Promise.resolve("s3cretPASSWORD123abc");
      }
      if (cmd === "hcfs_finder_confirm_share") {
        return Promise.resolve({
          shareToken: "priv-tok",
          shareUrl: "https://drive.hippius.com/share/priv-tok#p=BLOB",
          expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          password: "s3cretPASSWORD123abc",
        });
      }
      return Promise.resolve(undefined);
    });

    render(withFinderState(<ShareFileModal />, CHOOSING));

    // Require a password; the field pre-fills with the generated
    // password so the common path is strong without the user inventing one.
    fireEvent.click(passwordSwitch());
    await screen.findByDisplayValue("s3cretPASSWORD123abc");

    confirmChooser();

    await screen.findByDisplayValue(/share\/priv-tok#p=BLOB/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({
        requestId: "req-1",
        visibility: "private",
        password: "s3cretPASSWORD123abc",
      }),
    );
    // The password and its "send separately" guidance are shown.
    expect(screen.getByText(/send this password separately/i)).toBeInTheDocument();
  });

  it("sends the user's own password when they overwrite the generated one", async () => {
    installClipboard();
    invokeMock.mockImplementation((cmd: string) => {
      if (cmd === "hcfs_generate_share_password") return Promise.resolve("generated-one-here");
      if (cmd === "hcfs_finder_confirm_share") {
        return Promise.resolve({
          shareToken: "custom-tok",
          shareUrl: "https://drive.hippius.com/share/custom-tok#p=B",
          expiresAt: null,
          password: "my own strong password",
        });
      }
      return Promise.resolve(undefined);
    });

    render(withFinderState(<ShareFileModal />, CHOOSING));
    fireEvent.click(passwordSwitch());
    const field = await screen.findByDisplayValue("generated-one-here");

    fireEvent.change(field, { target: { value: "my own strong password" } });
    confirmChooser();

    await screen.findByDisplayValue(/share\/custom-tok#p=B/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({ password: "my own strong password" }),
    );
  });

  it("blocks confirming while the typed password is too short", async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "hcfs_generate_share_password"
        ? Promise.resolve("generated-one-here")
        : Promise.resolve(undefined),
    );

    render(withFinderState(<ShareFileModal />, CHOOSING));
    fireEvent.click(passwordSwitch());
    const field = await screen.findByDisplayValue("generated-one-here");

    fireEvent.change(field, { target: { value: "short" } });

    expect(screen.getByRole("button", { name: /create share link/i })).toBeDisabled();
    confirmChooser();
    // Rust re-validates anyway, but the UI must not even attempt the mint.
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_finder_confirm_share", expect.anything());
  });

  it("passes the chosen expiry preset through to the mint", async () => {
    installClipboard();
    invokeMock.mockResolvedValueOnce({
      shareToken: "never-tok",
      shareUrl: "https://drive.hippius.com/share/never-tok#k=K",
      expiresAt: null,
    });

    render(withFinderState(<ShareFileModal />, CHOOSING));

    // A new link starts on 7 days, and every lifetime is still offered.
    expect(expiryChoices().getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    for (const name of ["Never", "1 day", "30 days"]) {
      expect(expiryChoices().getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
    }
    chooseExpiry("Never");
    expect(expiryChoices().getByRole("button", { name: "Never" })).toHaveAttribute("aria-pressed", "true");
    confirmChooser();

    await screen.findByDisplayValue(/share\/never-tok#k=K/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({ ttl: "never" }),
    );
    // A never-expiring link must not render a countdown line.
    expect(screen.queryByText(/^Ends /)).not.toBeInTheDocument();
  });

  it("cancels a Finder request without minting when the chooser is dismissed", async () => {
    invokeMock.mockResolvedValueOnce(undefined); // cancel returns void
    render(withFinderState(<ShareFileModal />, CHOOSING));

    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));

    // Cancel releases the parked request and never mints.
    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("hcfs_finder_cancel_share", { requestId: "req-1" });
    });
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_finder_confirm_share", expect.anything());
  });

  it("shows an error with no 'Try again' when a Finder confirm fails", async () => {
    // A failed confirm lands in the error state. The parked request was consumed
    // (single-use), so there is no in-app retry handle — only "Close" is offered.
    invokeMock.mockRejectedValueOnce({ kind: "NotReady", message: "Insufficient credits to create a share" });
    render(withFinderState(<ShareFileModal />, CHOOSING));

    confirmChooser();

    expect(await screen.findByText(/couldn.?t create share link/i)).toBeInTheDocument();
    expect(screen.getByText(/insufficient credits to create a share/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /try again/i })).not.toBeInTheDocument();
    // Still dismissible — the error body offers a Close action (the dialog's own
    // "X" also matches, so assert at least one Close affordance).
    expect(screen.getAllByRole("button", { name: /close/i }).length).toBeGreaterThan(0);
  });

  it("tells the user an outside folder is uploaded as a copy, with its size", () => {
    render(withFinderState(<ShareFileModal />, FOLDER_COPY));
    expect(screen.getByText(/uploads a copy of this folder/i)).toBeInTheDocument();
    expect(screen.getByText(/copy is removed when the link expires/i)).toBeInTheDocument();
    expect(screen.getByText("6.77 MB")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Share folder link" })).toBeInTheDocument();
    // A copy is NOT a live link — that notice would be false here.
    expect(screen.queryByText(/always shows the current contents/i)).not.toBeInTheDocument();
  });

  it("words a Finder folder in a drive as a live folder link", () => {
    render(withFinderState(<ShareFileModal />, FINDER_DRIVE_FOLDER));
    expect(screen.getByRole("heading", { name: "Share folder link" })).toBeInTheDocument();
    expect(screen.getByText(/always shows the current contents/i)).toBeInTheDocument();
    expect(screen.queryByText(/uploads a copy of this folder/i)).not.toBeInTheDocument();
  });

  it("waits on a spinner, not a progress bar, for a Finder folder in a drive", async () => {
    invokeMock.mockReturnValueOnce(new Promise(() => {}));
    render(withFinderState(<ShareFileModal />, FINDER_DRIVE_FOLDER));
    confirmChooser();

    expect(await screen.findByText(/creating share link/i)).toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows a folder copy's size once Rust has measured it", () => {
    const store = createStore();
    render(
      withFinderState(
        <ShareFileModal />,
        { ...FOLDER_COPY, sizeBytes: null, sizePending: true },
        store,
      ),
    );
    expect(screen.getByText(/measuring/i)).toBeInTheDocument();

    act(() => {
      store.set(finderShareAtom, { ...FOLDER_COPY, sizeBytes: 6_765_321, sizePending: false });
    });

    expect(screen.getByText("6.77 MB")).toBeInTheDocument();
    expect(screen.queryByText(/measuring/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create share link/i })).toBeEnabled();
  });

  it("shows the share's refusal before confirming, and blocks the confirm", () => {
    const message = "This folder has no files to share.";
    render(
      withFinderState(<ShareFileModal />, {
        ...FOLDER_COPY,
        sizeBytes: null,
        refusal: { kind: "Validation", message },
      }),
    );

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create share link/i })).toBeDisabled();
    expect(invokeMock).not.toHaveBeenCalled();
  });

  // Confirm stays disabled on this chooser, so without the way back the
  // refusal reads as final: the user must learn a fixed folder can be
  // shared again, and how.
  it("says the folder can be shared again once the refusal is fixed", () => {
    render(
      withFinderState(<ShareFileModal />, {
        ...FOLDER_COPY,
        sizeBytes: null,
        refusal: { kind: "Validation", message: "This folder has no files to share." },
      }),
    );

    expect(screen.getByText(/choose share with hippius again/i)).toBeInTheDocument();
  });

  it("promises neither a live link nor a copy when the placement is unknown", () => {
    render(withFinderState(<ShareFileModal />, FINDER_UNKNOWN_FOLDER));
    expect(screen.getByRole("heading", { name: "Share folder link" })).toBeInTheDocument();
    expect(screen.queryByText(/always shows the current contents/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/uploads a copy of this folder/i)).not.toBeInTheDocument();
  });

  it("does not show the copy notice for a file", () => {
    render(withFinderState(<ShareFileModal />, CHOOSING));
    expect(screen.queryByText(/uploads a copy of this folder/i)).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Share link" })).toBeInTheDocument();
  });

  it("streams a folder copy's upload into the determinate bar", async () => {
    invokeMock.mockReturnValueOnce(new Promise(() => {}));
    render(withFinderState(<ShareFileModal />, FOLDER_COPY));
    confirmChooser();

    expect(await screen.findByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
    const args = invokeMock.mock.calls[0][1] as {
      onProgress: {
        onmessage:
          | ((m: { phase: string; bytesDone: number; bytesTotal: number }) => void)
          | null;
      };
    };
    act(() => {
      args.onProgress.onmessage?.({ phase: "uploading", bytesDone: 25, bytesTotal: 100 });
    });

    expect(await screen.findByRole("progressbar")).toHaveAttribute("aria-valuenow", "25");
    expect(screen.getByText("T2-KD")).toBeInTheDocument();
  });

  // Over the plan, Rust refuses with NotReady(StorageLimitReached), either
  // from the pre-flight or the server's own 402 mid-upload. The way out is a
  // bigger plan, so the plans dialog opens instead of an inline error.
  it("opens the plans dialog when a Finder share hits the storage limit", async () => {
    invokeMock.mockRejectedValueOnce({
      kind: "NotReady",
      subkind: "STORAGE_LIMIT_REACHED",
      message: "Storage limit reached",
    });
    const store = createStore();
    render(withFinderState(<ShareFileModal />, FOLDER_COPY, store));

    confirmChooser();

    await waitFor(() => expect(store.get(insufficientCreditsDialogOpenAtom)).toBe("sharing"));
    expect(store.get(finderShareAtom)).toBeNull();
    expect(screen.queryByText(/couldn.?t create share link/i)).not.toBeInTheDocument();
  });

  it("shows Rust's sentence verbatim when a folder copy is refused", async () => {
    const message =
      "\u201ca.mov\u201d changed while the folder was being shared, so the link was cancelled.";
    invokeMock.mockRejectedValueOnce({ kind: "Validation", message });
    render(withFinderState(<ShareFileModal />, FOLDER_COPY));

    confirmChooser();

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("names the Finder item, and shares it, when its click replaces an in-app share", async () => {
    invokeMock.mockResolvedValue({
      shareToken: "tok-b",
      shareUrl: "https://drive.hippius.com/share/tok-b#k=B",
      expiresAt: null,
    });
    existing.link = {
      kind: "file",
      state: "ready",
      url: "https://drive.hippius.com/share/tok-a#k=A",
      shareToken: "tok-a",
      needsPassword: false,
      isPrivate: false,
      createdAt: "2026-12-01T10:00:00Z",
      expiresAt: null,
      count: 1,
      manageRowIds: ["file:tok-a"],
    };
    try {
      const store = createStore();
      const file = { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" };
      store.set(shareModalFileAtom, { file, relativePath: "doc.pdf" } as unknown as ShareModalTarget);
      render(
        <Provider store={store}>
          <ShareFileModal />
        </Provider>,
      );
      expect(screen.getByTestId("existing-link")).toBeInTheDocument();

      act(() => store.set(finderShareAtom, { ...CHOOSING, sizeBytes: 6_765_321 }));
      expect(screen.queryByTestId("existing-link")).not.toBeInTheDocument();
      expect(screen.queryByText("doc.pdf")).not.toBeInTheDocument();
      expect(screen.getByTitle("big-movie.mov")).toBeInTheDocument();

      confirmChooser();
      await screen.findByDisplayValue(/tok-b/);
      expect(invokeMock).toHaveBeenCalledWith(
        "hcfs_finder_confirm_share",
        expect.objectContaining({ requestId: "req-1" }),
      );
      expect(invokeMock).not.toHaveBeenCalledWith("hcfs_create_share", expect.anything());
    } finally {
      existing.link = null;
    }
  });

  describe("a Finder click arriving while another share runs", () => {
    // Confirm A, let a second right-click (B) replace it, then settle A.
    // Returns the store plus a settle handle for A's confirm.
    function startAThenOpenB() {
      let settleA: { resolve: (v: unknown) => void; reject: (e: unknown) => void } = {
        resolve: () => undefined,
        reject: () => undefined,
      };
      invokeMock.mockImplementation((cmd: string) =>
        cmd === "hcfs_finder_confirm_share"
          ? new Promise((resolve, reject) => {
              settleA = { resolve, reject };
            })
          : Promise.resolve(undefined),
      );
      const store = createStore();
      render(withFinderState(<ShareFileModal />, FOLDER_COPY, store));
      confirmChooser();
      act(() => {
        store.set(finderShareAtom, { ...CHOOSING, id: "req-2", name: "b.txt" });
      });
      return { settle: () => settleA };
    }

    it("cancels the running share when the new click replaces it", async () => {
      startAThenOpenB();
      await waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith("hcfs_finder_cancel_share", {
          requestId: "req-1",
        }),
      );
      expect(invokeMock).not.toHaveBeenCalledWith("hcfs_finder_cancel_share", {
        requestId: "req-2",
      });
    });

    it("tells the user, by name, that the replaced share stopped", async () => {
      vi.mocked(toast.error).mockClear();
      startAThenOpenB();
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Sharing \u201cT2-KD\u201d was stopped to open the new share.",
        ),
      );
    });

    it("keeps B on the chooser when A's link lands late", async () => {
      const { settle } = startAThenOpenB();
      await act(async () => {
        settle().resolve({
          shareToken: "tok-a",
          shareUrl: "https://drive.hippius.com/share/tok-a#k=A",
          expiresAt: null,
        });
      });
      expect(screen.getByRole("group", { name: "Secure link" })).toBeInTheDocument();
      expect(screen.getByText("b.txt")).toBeInTheDocument();
      expect(screen.queryByDisplayValue(/tok-a/)).not.toBeInTheDocument();
    });

    it("keeps B on the chooser when A reports its cancel", async () => {
      const { settle } = startAThenOpenB();
      await act(async () => {
        settle().reject({ kind: "Validation", message: "Share cancelled." });
      });
      expect(screen.getByRole("group", { name: "Secure link" })).toBeInTheDocument();
      expect(screen.queryByText(/couldn.?t create share link/i)).not.toBeInTheDocument();
    });
  });

  it("calls hcfs_revoke_share when the user revokes from the done state", async () => {
    invokeMock
      .mockResolvedValueOnce({
        shareToken: "tok-rev",
        shareUrl: "https://drive.hippius.com/share/tok-rev#k=K",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      })
      .mockResolvedValueOnce(undefined); // revoke_share returns void

    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();

    await screen.findByDisplayValue(/tok-rev/);

    // Revoke asks first: nothing is revoked until the question is answered.
    // The footer button and the question's confirm share one wording, and
    // only one of them is on screen at a time.
    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    expect(screen.getByText("Revoke this link?")).toBeInTheDocument();
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_revoke_share", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Keep link" }));
    expect(screen.queryByText("Revoke this link?")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));
    fireEvent.click(screen.getByRole("button", { name: "Revoke link" }));

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith("hcfs_revoke_share", { shareToken: "tok-rev" });
    });
  });

  it("offers a copy button on the password field of the create form", async () => {
    const { writeText } = installClipboard();
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "hcfs_generate_share_password" ? Promise.resolve("generated-one-here") : Promise.resolve(undefined),
    );
    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    fireEvent.click(await screen.findByRole("switch", { name: "Require a password" }));
    // The generated default fills the field first; then the sender types their own.
    const field = await screen.findByDisplayValue("generated-one-here");
    fireEvent.change(field, { target: { value: "plum-otter-41" } });
    fireEvent.click(screen.getByRole("button", { name: "Copy password" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("plum-otter-41"));
  });

  it("says the new link was copied on its button, not over the dialog", async () => {
    invokeMock.mockResolvedValueOnce({
      shareToken: "tok-auto",
      shareUrl: "https://drive.hippius.com/share/tok-auto#k=K",
      expiresAt: null,
    });
    installClipboard();
    vi.mocked(toast.success).mockClear();
    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();
    await screen.findByDisplayValue(/tok-auto/);
    expect(await screen.findByText("Link copied")).toHaveAttribute("role", "status");
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveAttribute("title", "Copied!");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("ticks the copy button only once the link is on the clipboard", async () => {
    invokeMock.mockResolvedValueOnce({
      shareToken: "tok-copy",
      shareUrl: "https://drive.hippius.com/share/tok-copy#k=K",
      expiresAt: null,
    });
    const { writeText } = installClipboard();
    // The copy made with the link can be refused too.
    writeText.mockRejectedValueOnce(new Error("denied"));
    render(withProvider(<ShareFileModal />, { name: "doc.pdf", actualFileName: "doc.pdf", label: "Drive" }));
    confirmChooser();
    await screen.findByDisplayValue(/tok-copy/);
    const button = screen.getByRole("button", { name: "Copy link" });
    expect(button).not.toHaveAttribute("title", "Copied!");

    writeText.mockRejectedValueOnce(new Error("denied"));
    await act(async () => void fireEvent.click(button));
    expect(button).not.toHaveAttribute("title", "Copied!");
    await act(async () => void fireEvent.click(button));
    expect(button).toHaveAttribute("title", "Copied!");
  });

  it("mints a cloud-only file through hcfs_create_remote_share, not the local command", async () => {
    // A remote-drive row (fileId, no local source) must take the
    // download→re-encrypt→upload pipeline — the local command resolves
    // against a sync root the remote drive doesn't have. Mirrors the folder
    // routing pin below: the three mint commands are not interchangeable.
    installClipboard();
    invokeMock.mockResolvedValueOnce({
      shareToken: "tok-remote",
      shareUrl: "https://drive.hippius.com/share/tok-remote#k=K",
      expiresAt: null,
    });

    render(
      withProvider(<ShareFileModal />, {
        name: "a.jpg",
        actualFileName: "photos/a.jpg",
        label: "Camera Uploads",
        fileId: "deadbeef",
      } as { actualFileName?: string; name: string; label: string }),
    );
    confirmChooser();

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        "hcfs_create_remote_share",
        expect.objectContaining({
          folderLabel: "Camera Uploads",
          relativePath: "photos/a.jpg",
          fileId: "deadbeef",
        }),
      );
    });
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_create_share", expect.anything());
  });

  describe("folder shares", () => {
    // A folder opens the same modal, but the two mint commands are NOT
    // interchangeable: hcfs_create_share rejects a directory outright.
    const FOLDER = { name: "Photos", actualFileName: "Photos", label: "Drive", isFolder: true };

    const FOLDER_LINK = {
      shareToken: "tok-folder",
      shareUrl: "https://drive.hippius.com/share/tok-folder#k=K",
      expiresAt: null,
    };

    it("offers every expiry for a folder, and mints with the one picked", async () => {
      // A field report had the expiry picker dead for a FOLDER only: pin that
      // the folder path offers the same choices as the file path and uses them.
      invokeMock.mockResolvedValueOnce(FOLDER_LINK);
      render(withProvider(<ShareFileModal />, FOLDER));
      expect(expiryChoices().getAllByRole("button").map((b) => b.textContent)).toEqual([
        "Never",
        "1 day",
        "7 days",
        "30 days",
      ]);
      chooseExpiry("7 days");
      confirmChooser();
      await waitFor(() =>
        expect(invokeMock).toHaveBeenCalledWith("hcfs_create_folder_share", expect.objectContaining({ ttl: "7d" })),
      );
    });

    it("mints a folder through hcfs_create_folder_share, not the file command", async () => {
      invokeMock.mockResolvedValueOnce(FOLDER_LINK);

      render(withProvider(<ShareFileModal />, FOLDER));
      confirmChooser();

      await waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith(
          "hcfs_create_folder_share",
          expect.objectContaining({ folderLabel: "Drive", relativePath: "Photos" }),
        );
      });
      expect(invokeMock).not.toHaveBeenCalledWith("hcfs_create_share", expect.anything());
      // The mint is one metadata POST — no progress channel exists to pass.
      const args = invokeMock.mock.calls[0][1] as Record<string, unknown>;
      expect(args).not.toHaveProperty("onProgress");
    });

    it("opens straight on the chooser with the live-link notice — no preflight", async () => {
      render(withProvider(<ShareFileModal />, FOLDER));

      expect(screen.getByRole("group", { name: "Secure link" })).toBeInTheDocument();
      // The link is LIVE: the sender must be told later changes are visible.
      expect(
        screen.getByText(/the link always shows the current contents/i),
      ).toBeInTheDocument();
      // Nothing measured, nothing minted: the zip-era preflight is gone and
      // minting is available immediately, whatever the folder's size.
      expect(invokeMock).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: /create share link/i })).toBeEnabled();
    });

    it("shows a plain minting spinner while the mint runs — no progress bar", async () => {
      // Hang the IPC to hold the modal in `running`: the folder mint has no
      // encrypt/upload phases, so a progress bar would fake work.
      invokeMock.mockReturnValueOnce(new Promise(() => {}));

      render(withProvider(<ShareFileModal />, FOLDER));
      confirmChooser();

      expect(await screen.findByText(/creating share link/i)).toBeInTheDocument();
      expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
      expect(screen.queryByText(/encrypting and uploading/i)).not.toBeInTheDocument();
    });

    it("lands on the done state with the live link", async () => {
      installClipboard();
      invokeMock.mockResolvedValueOnce(FOLDER_LINK);

      render(withProvider(<ShareFileModal />, FOLDER));
      confirmChooser();

      await screen.findByDisplayValue(/share\/tok-folder#k=K/);
    });

    it("surfaces the backend's refusal verbatim in the error state", async () => {
      // The Rust funnel owns the folder-share refusals (member drive,
      // capability off, unregistered drive) and words each one for the user;
      // the modal must show that message, not a generic failure.
      invokeMock.mockRejectedValueOnce({
        kind: "Validation",
        message: "Only the owner of a shared drive can share its folders as a link.",
      });

      render(withProvider(<ShareFileModal />, FOLDER));
      confirmChooser();

      expect(await screen.findByText(/couldn.?t create share link/i)).toBeInTheDocument();
      expect(
        screen.getByText(/only the owner of a shared drive can share its folders/i),
      ).toBeInTheDocument();
    });
  });
});

describe("ShareFileModal chat previews", () => {
  const SCREENSHOT = {
    name: "Screenshot 2026-09-22 at 14.03.11.png",
    actualFileName: "Screenshot 2026-09-22 at 14.03.11.png",
    label: "Hippius Captures",
  };
  const LINK = {
    shareToken: "tok-shot",
    shareUrl: "https://drive.hippius.com/share/tok-shot#k=KEY",
    expiresAt: null,
  };

  beforeEach(() => {
    invokeMock.mockReset();
    previewDefaultMock.mockReset();
    setPreviewMock.mockReset().mockResolvedValue(undefined);
    installClipboard();
  });

  it("starts on for a capture, asks Rust with the file's own name, and sends the choice", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: true });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, SCREENSHOT));

    const toggle = await screen.findByRole("switch", { name: "Show a preview in chats" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("The preview picture and file name aren't encrypted.")).toBeInTheDocument();
    expect(previewDefaultMock).toHaveBeenCalledWith("hcfs_share_preview_default", {
      folderLabel: "Hippius Captures",
      fileName: "Screenshot 2026-09-22 at 14.03.11.png",
      isFolder: false,
    });

    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({ visibility: "public", chatPreview: true }),
    );
  });

  // Settings > Screenshots & Recording has it off: Rust says so, and the
  // switch for a capture starts off.
  it("starts off when Settings has it off, and then sends no preview", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: false });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, SCREENSHOT));

    const toggle = await screen.findByRole("switch", { name: "Show a preview in chats" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({ chatPreview: false }),
    );
    // Nothing was asked for, so the done view has nothing to turn off.
    expect(screen.queryByRole("switch", { name: "Show a preview in chats" })).toBeNull();
  });

  it("can be turned on for a picture that starts off", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: false });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, { name: "holiday.jpg", actualFileName: "holiday.jpg", label: "Drive" }));

    fireEvent.click(await screen.findByRole("switch", { name: "Show a preview in chats" }));
    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith("hcfs_create_share", expect.objectContaining({ chatPreview: true }));
  });

  it("is hidden and off for a password link", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: true });
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "hcfs_generate_share_password" ? Promise.resolve("generated-pass-123") : Promise.resolve({ ...LINK, password: "generated-pass-123" }),
    );
    render(withProvider(<ShareFileModal />, SCREENSHOT));

    await screen.findByRole("switch", { name: "Show a preview in chats" });
    fireEvent.click(passwordSwitch());
    await waitFor(() => expect(screen.queryByRole("switch", { name: "Show a preview in chats" })).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: /create share link/i })).toBeEnabled());

    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({ visibility: "private", chatPreview: false }),
    );
    expect(screen.queryByRole("switch", { name: "Show a preview in chats" })).toBeNull();
  });

  it("is not offered for a file Rust cannot preview, nor for a folder", async () => {
    previewDefaultMock.mockResolvedValue({ offered: false, on: false });
    render(withProvider(<ShareFileModal />, { name: "notes.pdf", actualFileName: "notes.pdf", label: "Drive" }));
    await waitFor(() => expect(previewDefaultMock).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Show a preview in chats" })).toBeNull();
  });

  it("turns the preview off on the finished link, and back if Rust refuses", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: true });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, SCREENSHOT));
    await screen.findByRole("switch", { name: "Show a preview in chats" });
    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);

    const toggle = screen.getByRole("switch", { name: "Show a preview in chats" });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(setPreviewMock).toHaveBeenCalledWith("hcfs_set_share_preview", { shareToken: "tok-shot", enabled: false }),
    );
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "false"),
    );

    setPreviewMock.mockRejectedValueOnce({ kind: "Validation", message: "A preview can only be made when the file is on this computer." });
    fireEvent.click(screen.getByRole("switch", { name: "Show a preview in chats" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("A preview can only be made when the file is on this computer."),
    );
    expect(screen.getByRole("switch", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "false");
  });

  it("sends the Finder chooser's choice with the confirm", async () => {
    previewDefaultMock.mockResolvedValue({ offered: true, on: true });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withFinderState(<ShareFileModal />, { ...CHOOSING, name: "Recording 2026-09-22 at 09.00.05.mp4" }));

    expect(await screen.findByRole("switch", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "true");
    expect(previewDefaultMock).toHaveBeenCalledWith("hcfs_share_preview_default", {
      folderLabel: null,
      fileName: "Recording 2026-09-22 at 09.00.05.mp4",
      isFolder: false,
    });
    confirmChooser();
    await screen.findByDisplayValue(/tok-shot#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({ requestId: "req-1", chatPreview: true }),
    );
  });
});

describe("ShareFileModal link switches", () => {
  const RECORDING = {
    name: "Recording 2026-09-22 at 09.00.05.mp4",
    actualFileName: "Recording 2026-09-22 at 09.00.05.mp4",
    label: "Hippius Captures",
  };
  const LINK = {
    shareToken: "tok-rec",
    shareUrl: "https://drive.hippius.com/share/tok-rec#k=KEY",
    expiresAt: null,
  };
  const ALL_ON = { insights: true, comments: true, reactions: true };

  beforeEach(() => {
    invokeMock.mockReset();
    previewDefaultMock.mockReset().mockResolvedValue({ offered: false, on: false });
    linkDefaultMock.mockReset();
    setLinkMock.mockReset().mockResolvedValue(undefined);
    installClipboard();
  });

  it("starts where Rust says for a capture and sends the choice with the link", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));

    const insights = await screen.findByRole("switch", { name: "Insights" });
    expect(insights).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Comments" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Reactions" })).toHaveAttribute("aria-checked", "true");
    expect(linkDefaultMock).toHaveBeenCalledWith("share_link_settings_default", {
      folderLabel: "Hippius Captures",
      fileName: "Recording 2026-09-22 at 09.00.05.mp4",
      isFolder: false,
    });

    // Turned off here, so sent off.
    fireEvent.click(screen.getByRole("switch", { name: "Comments" }));
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({ linkSettings: { insights: true, comments: false, reactions: true } }),
    );
  });

  it("shows only the switches the server takes", async () => {
    const insightsOnly = { insights: true, comments: false, reactions: false };
    linkDefaultMock.mockResolvedValue({ offered: insightsOnly, on: NO_SWITCHES });
    render(withProvider(<ShareFileModal />, { name: "notes.pdf", actualFileName: "notes.pdf", label: "Drive" }));

    expect(await screen.findByRole("switch", { name: "Insights" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByRole("switch", { name: "Comments" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Reactions" })).toBeNull();
  });

  it("shows none and sends none on a server without them", async () => {
    linkDefaultMock.mockResolvedValue({ offered: NO_SWITCHES, on: NO_SWITCHES });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));

    await waitFor(() => expect(linkDefaultMock).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: "Insights" })).toBeNull();
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith("hcfs_create_share", expect.objectContaining({ linkSettings: null }));
    expect(screen.queryByRole("switch", { name: "Insights" })).toBeNull();
  });

  it("changes a switch on the finished link, and puts it back if the server refuses", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);

    fireEvent.click(screen.getByRole("switch", { name: "Reactions" }));
    await waitFor(() =>
      expect(setLinkMock).toHaveBeenCalledWith("share_set_link_settings", {
        shareToken: "tok-rec",
        change: { reactions: false },
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Reactions" })).toHaveAttribute("aria-checked", "false"),
    );

    setLinkMock.mockRejectedValueOnce({ kind: "Api", message: "The server said no." });
    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The server said no."));
    expect(screen.getByRole("switch", { name: "Insights" })).toHaveAttribute("aria-checked", "true");
  });

  it("offers no Comments switch for a password link, says why, and sends comments off", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    invokeMock.mockImplementation((cmd: string) =>
      cmd === "hcfs_generate_share_password" ? Promise.resolve("plum-otter-41-lake") : Promise.resolve(LINK),
    );
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Comments" });
    fireEvent.click(passwordSwitch());
    await waitFor(() => expect(screen.queryByRole("switch", { name: "Comments" })).toBeNull());
    expect(screen.getByText(PASSWORD_NO_COMMENTS)).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Insights" })).toBeInTheDocument();
    expect(screen.queryByText(/—/)).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveValue("plum-otter-41-lake"));
    confirmChooser();
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith(
        "hcfs_create_share",
        expect.objectContaining({ linkSettings: { insights: true, comments: false, reactions: true } }),
      ),
    );
  });

  it("shows the finished link's switches as the server has them, and says when one asked for did not turn on", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    getLinkMock.mockResolvedValueOnce({
      offered: ALL_ON,
      on: { insights: true, comments: false, reactions: true },
      switchesInPlan: null,
    });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);

    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Comments" })).toHaveAttribute("aria-checked", "false"),
    );
    expect(getLinkMock).toHaveBeenCalledWith("share_get_link_settings", { shareToken: "tok-rec" });
    expect(screen.getByText(SWITCHES_NOT_ON)).toHaveAttribute("role", "status");
  });

  it("on the free plan, starts every switch off and shows the upgrade prompt instead of turning one on", async () => {
    // Rust already started all three off for the free plan.
    linkDefaultMock.mockResolvedValue({
      offered: ALL_ON,
      on: { insights: false, comments: false, reactions: false },
      switchesInPlan: false,
    });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));

    const insights = await screen.findByRole("switch", { name: "Insights" });
    expect(insights).toHaveAttribute("aria-checked", "false");
    expect(screen.getAllByText(PAID)).toHaveLength(3);
    expect(screen.getByText(SWITCHES_NOTE_LOCKED)).toBeInTheDocument();
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();

    fireEvent.click(insights);
    expect(insights).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(LOCKED_PROMPT)).toBeInTheDocument();
    for (const name of ["Comments", "Reactions"]) {
      fireEvent.click(screen.getByRole("switch", { name }));
      expect(screen.getByRole("switch", { name })).toHaveAttribute("aria-checked", "false");
    }

    // The share still goes out, with all three off.
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_create_share",
      expect.objectContaining({ linkSettings: { insights: false, comments: false, reactions: false } }),
    );

    // The finished link's switches are locked the same way.
    for (const name of ["Insights", "Comments", "Reactions"]) {
      fireEvent.click(screen.getByRole("switch", { name }));
    }
    expect(setLinkMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: LOCKED_ACTION }));
    expect(routerPush).toHaveBeenCalledWith(BILLING_ROUTE);
  });

  it("locks nothing when Rust could not read the plan", async () => {
    linkDefaultMock.mockResolvedValue({
      offered: ALL_ON,
      on: { insights: false, comments: true, reactions: true },
      switchesInPlan: null,
    });
    render(withProvider(<ShareFileModal />, RECORDING));

    const insights = await screen.findByRole("switch", { name: "Insights" });
    fireEvent.click(insights);
    expect(insights).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText(LOCKED_PROMPT)).toBeNull();
  });

  it("offers Allow download on the finished link where Rust reports it, and sends only that change", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: { insights: false, comments: false, reactions: false }, switchesInPlan: true });
    getLinkMock.mockResolvedValueOnce({ offered: ALL_ON, on: { insights: false, comments: false, reactions: false }, switchesInPlan: true, download: true });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    expect(screen.queryByRole("switch", { name: DOWNLOAD_SWITCH.label })).toBeNull();
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);

    // Read even though no switch was asked for: it is where download comes from.
    expect(await screen.findByTestId("rule-download")).toHaveTextContent("Viewers can save it");
    await openRule("download");
    const download = await screen.findByRole("switch", { name: DOWNLOAD_SWITCH.label });
    expect(download).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(DOWNLOAD_SWITCH.description)).toBeInTheDocument();
    fireEvent.click(download);
    await waitFor(() => expect(setLinkMock).toHaveBeenCalledWith("share_set_link_settings", { shareToken: "tok-rec", change: { download: false } }));
    expect(download).toHaveAttribute("aria-checked", "false");
  });

  it("shows the upgrade card when turning downloads off is refused for the plan", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: { insights: false, comments: false, reactions: false }, switchesInPlan: null });
    getLinkMock.mockResolvedValueOnce({ offered: ALL_ON, on: { insights: false, comments: false, reactions: false }, switchesInPlan: null, download: true });
    setLinkMock.mockRejectedValueOnce({ kind: "Validation", message: DOWNLOAD_NOT_IN_PLAN });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await openRule("download");
    const download = await screen.findByRole("switch", { name: DOWNLOAD_SWITCH.label });
    fireEvent.click(download);
    expect(await screen.findByText(DOWNLOAD_LOCKED_PROMPT)).toBeInTheDocument();
    expect(download).toHaveAttribute("aria-checked", "true");
  });

  it("draws no Allow download where Rust sends none (a server without the switch)", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    getLinkMock.mockResolvedValueOnce({ offered: ALL_ON, on: ALL_ON, switchesInPlan: true, download: null });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);
    await waitFor(() => expect(getLinkMock).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: DOWNLOAD_SWITCH.label })).toBeNull();
  });

  it("offers Ask for email on the finished link only where Rust says the server has email gates", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    getGateMock.mockResolvedValueOnce({ offered: true, on: false, allowCount: 0, blockCount: 0, lists: null, inPlan: true });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, RECORDING));
    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await openRule("gate");
    const gate = await screen.findByRole("switch", { name: GATE_LABEL });
    expect(gate).toHaveAttribute("aria-checked", "false");
    expect(getGateMock).toHaveBeenCalledWith("share_get_gate", { shareToken: "tok-rec" });
    expect(within(screen.getByRole("group", { name: SECURE_LINK })).getByRole("switch", { name: GATE_LABEL })).toBe(gate);
  });

  it("sends the Finder chooser's switches with the confirm", async () => {
    linkDefaultMock.mockResolvedValue({ offered: ALL_ON, on: ALL_ON });
    invokeMock.mockResolvedValueOnce(LINK);
    render(withFinderState(<ShareFileModal />, { ...CHOOSING, name: "Recording 2026-09-22 at 09.00.05.mp4" }));

    await screen.findByRole("switch", { name: "Insights" });
    confirmChooser();
    await screen.findByDisplayValue(/tok-rec#k=KEY/);
    expect(invokeMock).toHaveBeenCalledWith(
      "hcfs_finder_confirm_share",
      expect.objectContaining({ requestId: "req-1", linkSettings: ALL_ON }),
    );
  });
});

describe("ShareFileModal on a file that already has a link", () => {
  const FILE = { name: "Screenshot 2026-10-30 at 11.58.27.png", actualFileName: "Screenshot 2026-10-30 at 11.58.27.png", label: "Captures" };
  const READY = {
    state: "ready",
    url: "https://drive.hippius.com/s/tok#k=KEY",
    needsPassword: false,
    isPrivate: false,
    createdAt: "2026-10-30T10:00:00Z",
    expiresAt: null,
    count: 1,
    kind: "file",
    shareToken: "tok",
    manageRowIds: ["file:tok"],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    installClipboard();
    existing.link = null;
    existing.loading = false;
  });

  it("leads with the existing link instead of the create form", () => {
    existing.link = READY;
    render(withProvider(<ShareFileModal />, FILE));
    expect(screen.getByText("This file already has a link")).toBeInTheDocument();
    // Masked until asked for, like the Insights panel.
    expect(screen.getByTestId("existing-link-text")).toHaveTextContent("drive.hippius.com/");
    expect(screen.getByTestId("existing-link-text")).not.toHaveTextContent("KEY");
    expect(screen.getByTestId("existing-link-facts")).toHaveTextContent("Never expires");
    expect(screen.getByTestId("existing-link-facts")).toHaveTextContent("No password");
    expect(screen.queryByRole("button", { name: /create share link/i })).toBeNull();
  });

  it("copies the existing link and makes nothing", () => {
    existing.link = READY;
    render(withProvider(<ShareFileModal />, FILE));
    // The field's copy button and the main button do the same.
    const buttons = screen.getAllByRole("button", { name: "Copy link" });
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => fireEvent.click(b));
    expect(copyExisting).toHaveBeenCalledTimes(2);
    expect(copyExisting).toHaveBeenCalledWith(READY, expect.objectContaining({ relativePath: FILE.actualFileName }));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("says Copied only when the copy worked", async () => {
    existing.link = READY;
    copyExisting.mockResolvedValueOnce(false);
    render(withProvider(<ShareFileModal />, FILE));
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Copy link" })[1]));
    expect(screen.queryByText("Copied")).toBeNull();
    copyExisting.mockResolvedValueOnce(true);
    await act(async () => void fireEvent.click(screen.getAllByRole("button", { name: "Copy link" })[1]));
    expect(screen.getByText("Copied")).toBeInTheDocument();
  });

  it("shows the full link only when asked", () => {
    existing.link = READY;
    render(withProvider(<ShareFileModal />, FILE));
    fireEvent.click(screen.getByRole("button", { name: "Show full link" }));
    expect(screen.getByTestId("existing-link-text")).toHaveTextContent(READY.url);
  });

  it("offers Unlock to copy link while Hippius is locked", () => {
    existing.link = { ...READY, state: "locked", url: null, isPrivate: null };
    render(withProvider(<ShareFileModal />, FILE));
    expect(screen.getByTestId("existing-link-text")).not.toHaveTextContent("drive.hippius.com");
    fireEvent.click(screen.getByRole("button", { name: "Unlock to copy link" }));
    expect(copyExisting).toHaveBeenCalled();
  });

  it("opens Shared Links at the file's links", () => {
    existing.link = READY;
    render(withProvider(<ShareFileModal />, FILE));
    fireEvent.click(screen.getByRole("button", { name: "Manage in Shared Links" }));
    expect(routerPush).toHaveBeenCalledWith("/shares?highlight=file%3Atok");
  });

  it("still makes a separate link, through the unchanged create form", async () => {
    existing.link = READY;
    invokeMock.mockResolvedValueOnce({
      shareToken: "tok-2",
      shareUrl: "https://drive.hippius.com/share/tok-2#k=TWO",
      expiresAt: null,
    });
    render(withProvider(<ShareFileModal />, FILE));
    fireEvent.click(screen.getByRole("button", { name: "Create a new link" }));
    confirmChooser();
    await screen.findByDisplayValue(/tok-2#k=TWO/);
    expect(invokeMock).toHaveBeenCalledWith("hcfs_create_share", expect.anything());
  });

  it("holds a placeholder while the listing loads, never flashing the create form", () => {
    existing.loading = true;
    render(withProvider(<ShareFileModal />, FILE));
    expect(screen.getByTestId("existing-link-loading")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /create share link/i })).toBeNull();
  });

  it("opens straight on the create form for a file with no link", () => {
    render(withProvider(<ShareFileModal />, FILE));
    expect(screen.getByRole("button", { name: /create share link/i })).toBeInTheDocument();
    expect(screen.queryByTestId("existing-link")).toBeNull();
  });
});

describe("ShareFileModal secure link section", () => {
  const DOC = { name: "Pitch.pdf", actualFileName: "Pitch.pdf", label: "Drive" };
  const LINK = {
    shareToken: "tok-doc",
    shareUrl: "https://drive.hippius.com/share/tok-doc#k=KEY",
    expiresAt: "2099-01-02T00:00:00Z",
  };
  const INSIGHTS_ONLY = { insights: true, comments: false, reactions: false };
  const PREFS = { firstViews: true, comments: true, digest: "weekly" };

  beforeEach(() => {
    invokeMock.mockReset();
    previewDefaultMock.mockReset().mockResolvedValue({ offered: false, on: false });
    linkDefaultMock.mockReset().mockResolvedValue({ offered: NO_SWITCHES, on: NO_SWITCHES });
    getLinkMock.mockReset().mockRejectedValue(new Error("not read in this test"));
    getPrefsMock.mockReset().mockRejectedValue(new Error("not offered"));
    setPrefsMock.mockReset().mockResolvedValue(undefined);
    canReceiveMock.mockReset().mockRejectedValue(new Error("not offered"));
    installClipboard();
  });

  it("groups access, password and expiry in one Secure link section", async () => {
    render(withProvider(<ShareFileModal />, DOC));
    const section = screen.getByRole("group", { name: "Secure link" });
    expect(within(section).getByRole("group", { name: "Link expires" })).toBeInTheDocument();
    expect(within(section).queryByLabelText("Password")).toBeNull();
    fireEvent.click(within(section).getByRole("switch", { name: "Require a password" }));
    expect(within(section).getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByText("General access")).toBeNull();
  });

  it("shows the first-view email only while Insights is on, and saves it for the account", async () => {
    linkDefaultMock.mockResolvedValue({ offered: INSIGHTS_ONLY, on: INSIGHTS_ONLY, switchesInPlan: true });
    canReceiveMock.mockResolvedValue(true);
    getPrefsMock.mockResolvedValue(PREFS);
    render(withProvider(<ShareFileModal />, DOC));

    const section = screen.getByRole("group", { name: "Secure link" });
    const email = await within(section).findByRole("switch", { name: FIRST_VIEW_EMAIL });
    expect(screen.queryByText(LINK_EMAILS_NEED_SIGN_IN)).toBeNull();
    expect(email).toHaveAttribute("aria-checked", "true");
    fireEvent.click(email);
    await waitFor(() =>
      expect(setPrefsMock).toHaveBeenCalledWith("share_set_notification_preferences", {
        preferences: { ...PREFS, firstViews: false },
      }),
    );

    // Not counting views: no first-view email to ask about.
    fireEvent.click(screen.getByRole("switch", { name: "Insights" }));
    expect(screen.queryByRole("switch", { name: FIRST_VIEW_EMAIL })).toBeNull();
  });

  it("hides the first-view email on a server without these emails", async () => {
    linkDefaultMock.mockResolvedValue({ offered: INSIGHTS_ONLY, on: INSIGHTS_ONLY, switchesInPlan: true });
    render(withProvider(<ShareFileModal />, DOC));
    await screen.findByRole("switch", { name: "Insights" });
    await waitFor(() => expect(canReceiveMock).toHaveBeenCalled());
    expect(screen.queryByRole("switch", { name: FIRST_VIEW_EMAIL })).toBeNull();
    expect(screen.queryByText(LINK_EMAILS_NEED_SIGN_IN)).toBeNull();
  });

  it("shows an access-key account how to get link emails instead of the switch", async () => {
    linkDefaultMock.mockResolvedValue({ offered: INSIGHTS_ONLY, on: INSIGHTS_ONLY, switchesInPlan: true });
    canReceiveMock.mockResolvedValue(false);
    getPrefsMock.mockResolvedValue(PREFS);
    render(withProvider(<ShareFileModal />, DOC));

    const section = screen.getByRole("group", { name: "Secure link" });
    expect(await within(section).findByText(LINK_EMAILS_NEED_SIGN_IN)).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: FIRST_VIEW_EMAIL })).toBeNull();
    // The preferences are never read: there is nothing to show them on.
    expect(getPrefsMock).not.toHaveBeenCalled();
  });

  it("changes the finished link's expiry with the existing command, and puts it back if refused", async () => {
    invokeMock.mockResolvedValueOnce(LINK);
    render(withProvider(<ShareFileModal />, DOC));
    confirmChooser();
    await screen.findByDisplayValue(/tok-doc#k=KEY/);

    expect(screen.getByTestId("link-expiry-ends")).toHaveTextContent(/^Ends .*2099/);
    expect(expiryChoices().getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    // It is a row of its own here, never a rule card as well.
    expect(screen.queryByTestId("rule-expiry")).toBeNull();

    invokeMock.mockResolvedValueOnce(null);
    chooseExpiry("Never");
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("hcfs_update_share_expiry", { shareToken: "tok-doc", ttl: "never" }),
    );
    await waitFor(() => expect(screen.queryByTestId("link-expiry-ends")).toBeNull());
    await waitFor(() => expect(expiryChoices().getByRole("button", { name: "7 days" })).toBeEnabled());

    invokeMock.mockRejectedValueOnce(new Error("This link is no longer active."));
    chooseExpiry("7 days");
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("no longer active")));
    expect(expiryChoices().getByRole("button", { name: "Never" })).toHaveAttribute("aria-pressed", "true");
  });

  it("changes a folder link's expiry with the folder command", async () => {
    invokeMock.mockResolvedValueOnce({ ...LINK, shareToken: "tok-folder" });
    const folder = { name: "Photos", actualFileName: "Photos", label: "Drive", isFolder: true };
    render(withProvider(<ShareFileModal />, folder));
    confirmChooser();
    await screen.findByDisplayValue(/tok-doc#k=KEY/);

    invokeMock.mockResolvedValueOnce("2099-02-01T00:00:00Z");
    chooseExpiry("30 days");
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("hcfs_update_folder_share_expiry", { shareToken: "tok-folder", ttl: "30d" }),
    );
    expect(invokeMock).not.toHaveBeenCalledWith("hcfs_update_share_expiry", expect.anything());
  });

  it("keeps the password inside the section on a finished password link", async () => {
    invokeMock.mockResolvedValueOnce({ ...LINK, password: "correct-horse" });
    render(withProvider(<ShareFileModal />, DOC));
    confirmChooser();
    await screen.findByDisplayValue(/tok-doc#k=KEY/);
    const section = screen.getByRole("group", { name: "Secure link" });
    expect(within(section).getByDisplayValue("correct-horse")).toBeInTheDocument();
  });
});
