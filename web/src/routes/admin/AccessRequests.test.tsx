// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyLanguage, i18n } from "../../i18n/i18n";
import { useSession } from "../../state/session";
import { fakeApi, json, noContent, renderApp } from "../../test/app";

const admin = { id: "u1", username: "ada", display: "Ada", role: "admin" };
const link = "https://kumbu.example/join#kumbu-inv_Zx81Qp";
const lea = {
  id: "r1",
  name: "Lea Example",
  email: "lea@example.org",
  message: "From the reading group.",
  createdAt: "2026-12-01T09:00:00Z",
  expiresAt: "2026-12-31T09:00:00Z",
};

/** The admin list's answer: the open requests, whether the list is full and how many were turned away. */
const listOf = (requests: (typeof lea)[], full = false, dropped = 0) => ({ requests, full, dropped });

function api(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user: admin, previousSignInAt: null }),
    "GET /api/vaults": () => json(200, []),
    "GET /api/access-requests": () => json(200, { enabled: true, days: 30 }),
    "GET /api/admin/access-requests": () => json(200, listOf([lea])),
    "GET /api/admin/invitations": () => json(200, []),
    ...extra,
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T09:00:00Z") });
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
});

describe("Admin access requests", () => {
  it("is a tab with the open requests' count, listing who asked, their address and message", async () => {
    api();
    renderApp("/settings/admin/access-requests");
    expect(await screen.findByRole("tab", { name: "Access requests (1)" })).toBeInTheDocument();
    const row = within(await screen.findByRole("listitem", { name: "Lea Example" }));
    expect(row.getByText("lea@example.org")).toBeInTheDocument();
    expect(row.getByText("From the reading group.")).toBeInTheDocument();
    expect(row.getByText("asked 1 Dec 2026 · deleted unanswered 31 Dec 2026")).toBeInTheDocument();
  });

  it("has no tab while the server takes no requests and none are open", async () => {
    api({ "GET /api/access-requests": () => json(200, { enabled: false, days: 30 }), "GET /api/admin/access-requests": () => json(200, listOf([])) });
    renderApp("/settings/admin/users");
    await screen.findByRole("tab", { name: "Users" });
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Access requests/ })).not.toBeInTheDocument());
  });

  it("invites: the link is shown once, with an e-mail to the person ready to write", async () => {
    let requests = [lea];
    const fetch = api({
      "GET /api/admin/access-requests": () => json(200, listOf(requests)),
      "POST /api/admin/access-requests/r1/invite": () => {
        requests = [];
        return json(200, {
          link,
          name: lea.name,
          email: lea.email,
          invitation: { id: "i1", role: "user", note: lea.name, createdBy: "u1", createdAt: "2026-12-07T09:00:00Z", expiresAt: "2026-12-14T09:00:00Z", usedAt: null, usedBy: null, revokedAt: null, state: "open" },
        });
      },
    });
    renderApp("/settings/admin/access-requests");
    const row = within(await screen.findByRole("listitem", { name: "Lea Example" }));
    await userEvent.click(row.getByRole("button", { name: "Invite" }));

    expect(await screen.findByText(link)).toBeInTheDocument();
    const mail = screen.getByRole("link", { name: "Write an e-mail to lea@example.org" });
    const href = new URL(mail.getAttribute("href")!);
    expect(href.protocol).toBe("mailto:");
    expect(href.pathname).toBe("lea@example.org");
    expect(href.searchParams.get("subject")).toBe("Your invitation to Kumbu²");
    expect(href.searchParams.get("body")).toContain(`Hello Lea Example,\n\nhere is your invitation to Kumbu²`);
    expect(href.searchParams.get("body")).toContain(link);
    expect(fetch.mock.calls.some(([r]) => r.method === "POST" && new URL(r.url).pathname === "/api/admin/access-requests/r1/invite")).toBe(true);
  });

  it("writes the invitation e-mail in English whatever the admin's language", async () => {
    await applyLanguage("de");
    try {
      api({
        "POST /api/admin/access-requests/r1/invite": () =>
          json(200, {
            link,
            name: lea.name,
            email: lea.email,
            invitation: { id: "i1", role: "user", note: lea.name, createdBy: "u1", createdAt: "2026-12-07T09:00:00Z", expiresAt: "2026-12-14T09:00:00Z", usedAt: null, usedBy: null, revokedAt: null, state: "open" },
          }),
      });
      renderApp("/settings/admin/access-requests");
      const row = within(await screen.findByRole("listitem", { name: "Lea Example" }));
      await userEvent.click(row.getByRole("button", { name: "Einladen" }));

      const href = new URL((await screen.findByRole("link", { name: "E-Mail an lea@example.org schreiben" })).getAttribute("href")!);
      expect(href.searchParams.get("subject")).toBe("Your invitation to Kumbu²");
      expect(href.searchParams.get("body")).toBe(`Hello Lea Example,\n\nhere is your invitation to Kumbu². The link works once, within 7 days:\n\n${link}\n`);
    } finally {
      await applyLanguage("system");
      await i18n.changeLanguage("en");
    }
  });

  it("declines after saying what happens", async () => {
    let declined = false;
    api({
      "GET /api/admin/access-requests": () => json(200, listOf(declined ? [] : [lea])),
      "POST /api/admin/access-requests/r1/decline": () => {
        declined = true;
        return noContent();
      },
    });
    renderApp("/settings/admin/access-requests");
    const row = within(await screen.findByRole("listitem", { name: "Lea Example" }));
    await userEvent.click(row.getByRole("button", { name: "Decline" }));
    const question = within(screen.getByRole("group", { name: "Decline the request from Lea Example?" }));
    expect(question.getByText("The request is deleted. Kumbu² tells them nothing.")).toBeInTheDocument();
    await userEvent.click(question.getByRole("button", { name: "Decline" }));

    await waitFor(() => expect(declined).toBe(true));
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Lea Example" })).not.toBeInTheDocument());
  });

  it("says when the list is full and how many were turned away, and declines all after asking (L10-05)", async () => {
    let declined = false;
    const fetch = api({
      "GET /api/admin/access-requests": () => json(200, declined ? listOf([]) : listOf([lea], true, 1234)),
      "POST /api/admin/access-requests/decline-all": () => {
        declined = true;
        return noContent();
      },
    });
    renderApp("/settings/admin/access-requests");
    const notice = (await screen.findByText("The list is full: 1,234 requests were turned away.")).closest<HTMLElement>('[role="status"]')!;
    await userEvent.click(within(notice).getByRole("button", { name: "Decline all…" }));

    const dialog = screen.getByRole("alertdialog", { name: "Decline all open requests?" });
    expect(dialog).toHaveTextContent("Every open request is deleted, and Kumbu² tells the people nothing. New requests are taken again.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(fetch.mock.calls.some(([r]) => new URL(r.url).pathname === "/api/admin/access-requests/decline-all")).toBe(false);

    await userEvent.click(within(notice).getByRole("button", { name: "Decline all…" }));
    await userEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Decline all" }));
    await waitFor(() => expect(declined).toBe(true));
    await waitFor(() => expect(screen.queryByText(/The list is full/)).not.toBeInTheDocument());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows no notice while the list has room", async () => {
    api();
    renderApp("/settings/admin/access-requests");
    await screen.findByRole("listitem", { name: "Lea Example" });
    expect(screen.queryByText(/The list is full/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Decline all…" })).not.toBeInTheDocument();
  });
});
