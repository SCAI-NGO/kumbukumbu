// SPDX-License-Identifier: AGPL-3.0-or-later
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";

const code = "inv_s3cr3t-code";
const valid = { role: "user", expiresAt: "2026-11-01T00:00:00Z", valid: true };

afterEach(() => {
  cleanup();
  focusManager.setFocused(undefined);
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
});

describe("Join", () => {
  it("reads the code from the fragment, clears it, and never puts it into a path or query", async () => {
    const fetch = fakeApi({
      "POST /api/invitations/peek": () => json(200, valid),
      "POST /api/join": () => json(200, { user, recoveryKey: "RK-1234" }),
    });
    const router = renderApp(`/join#${code}`);

    expect(await screen.findByRole("button", { name: "Create account" })).toBeInTheDocument();
    expect(router.state.location.hash).toBe("");
    expect(router.state.location.pathname).toBe("/join");

    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("RK-1234")).toBeInTheDocument();

    const all = fetch.mock.calls.map(([r]) => r);
    expect(all.map((r) => r.url).some((u) => u.includes(code))).toBe(false);
    // The page's own requests; the imprint's and privacy statement's question beside them carries no code either.
    const requests = all.filter((r) => r.method === "POST");
    expect(await requests[0].json()).toEqual({ code });
    expect(await requests[1].json()).toEqual({ code, username: "ada", password: "correct horse battery" });
    expect(router.state.location.search).toBe("");
  });

  it("keeps the recovery key on screen when the tab regains focus after joining", async () => {
    // The invitation is used up by the join: a second look would say so and must not replace the key.
    let peeks = 0;
    fakeApi({
      "POST /api/invitations/peek": () => json(200, ++peeks === 1 ? valid : { ...valid, valid: false, reason: "used" }),
      "POST /api/join": () => json(200, { user, recoveryKey: "RK-1234" }),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    renderApp(`/join#${code}`, queryClient);
    await userEvent.type(await screen.findByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("RK-1234")).toBeInTheDocument();

    // Off to another app to store the key, and back.
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    onlineManager.setOnline(false);
    onlineManager.setOnline(true);
    // React Query schedules its reaction to these events on a zero-delay timer: let that timer run.
    await act(() => new Promise((r) => setTimeout(r, 0)));
    expect(queryClient.isFetching()).toBe(0);
    expect(peeks).toBe(1);
    expect(screen.getByText("RK-1234")).toBeInTheDocument();
  });

  it("says why an invitation can't be used", async () => {
    fakeApi({ "POST /api/invitations/peek": () => json(200, { ...valid, valid: false, reason: "expired" }) });
    renderApp(`/join#${code}`);
    expect(await screen.findByText("This invitation has expired. Ask for a new one.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create account" })).not.toBeInTheDocument();
  });

  it("says so when the link has no code", async () => {
    fakeApi({});
    renderApp("/join");
    expect(await screen.findByText("This link has no invitation in it. Open the full link you were sent.")).toBeInTheDocument();
  });

  it("says so when the link's code is garbled", async () => {
    // A cut-off percent escape: decoding it throws.
    fakeApi({});
    renderApp("/join#%E0");
    expect(await screen.findByText("This link has no invitation in it. Open the full link you were sent.")).toBeInTheDocument();
  });

  it("shows the server's sentence when joining is refused", async () => {
    fakeApi({
      "POST /api/invitations/peek": () => json(200, valid),
      "POST /api/join": () => json(409, { error: "The username 'ada' is taken." }),
    });
    renderApp(`/join#${code}`);
    await userEvent.type(await screen.findByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The username 'ada' is taken.");
  });

  it("enters the app only after the recovery key is saved and confirmed", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    fakeApi({
      "POST /api/invitations/peek": () => json(200, valid),
      "POST /api/join": () => json(200, { user, recoveryKey: "RK-1234" }),
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, []),
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = renderApp(`/join#${code}`, queryClient);
    await userEvent.type(await screen.findByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));

    await userEvent.click(await screen.findByRole("button", { name: "Copy" }));
    await userEvent.click(screen.getByLabelText(/I have stored my recovery key/));
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
    expect(await screen.findByRole("button", { name: "Create your first vault" })).toBeInTheDocument();
    // The key lives only in the reveal's state: nothing client-wide keeps it once the user is in.
    const cached = JSON.stringify([
      queryClient.getMutationCache().getAll().map((m) => m.state),
      queryClient.getQueryCache().getAll().map((q) => q.state),
    ]);
    expect(cached).not.toContain("RK-1234");
  });
});
