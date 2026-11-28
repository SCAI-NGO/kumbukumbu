// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CopyHeader, SealedMirror } from "eidolon-core/store/mirror";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOfflineCopy } from "../offline/copy";
import { useOfflineMode } from "../offline/mode";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp, user } from "../test/app";
import { safeNext } from "./SignIn";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
  useEditor.getState().reset();
  useOfflineCopy.getState().clear();
});

const path = (router: ReturnType<typeof renderApp>) => {
  const { pathname, search } = router.state.location;
  return pathname + search;
};

async function signIn() {
  await userEvent.type(screen.getByLabelText("Username"), "ada");
  await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
  await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("keeping the user signed in", () => {
  const warning = /Comfortable, but less safe/;

  it("offers to keep the user signed in, unticked, and warns only when ticked", async () => {
    fakeApi({ "GET /api/session": () => json(401, { error: "Sign in first." }) });
    renderApp("/signin");
    const box = await screen.findByRole("checkbox", { name: "Keep me signed in on this device" });
    expect(box).not.toBeChecked();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();

    await userEvent.click(box);
    expect(screen.getByRole("note")).toHaveClass("bg-red-700", "text-white");
    expect(screen.getByRole("note")).toHaveTextContent(
      "Comfortable, but less safe: anyone who gets into this device or browser gets into your notes until you sign out or 30 days are up. Use it only on a device of your own, with a screen lock.",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    await userEvent.click(box);
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });

  it("sends remember: true when the box is ticked", async () => {
    let signedIn = false;
    const fetch = fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, []),
    });
    renderApp("/signin");
    await screen.findByRole("checkbox", { name: "Keep me signed in on this device" });
    await userEvent.click(screen.getByRole("checkbox", { name: "Keep me signed in on this device" }));
    await signIn();

    await waitFor(() => expect(fetch.mock.calls.some(([r]) => r.method === "POST")).toBe(true));
    const body = await fetch.mock.calls.find(([r]) => r.method === "POST")![0].json();
    expect(body).toEqual({ username: "ada", password: "correct horse battery", remember: true });
  });
});

describe("a session that ends mid-use", () => {
  it("lands on sign-in with ?next= and a short message, and returns there after signing in", async () => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    let signedIn = false;
    const fetch = fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, [{ name: "Arbeit", notes: 1 }]),
    });

    const router = renderApp("/notes/Arbeit/plan.md?line=4");

    expect(await screen.findByText("Your session has ended. Please sign in again.")).toBeInTheDocument();
    expect(path(router)).toBe(`/signin?next=${encodeURIComponent("/notes/Arbeit/plan.md?line=4")}`);

    await signIn();

    await waitFor(() => expect(path(router)).toBe("/notes/Arbeit/plan.md?line=4"));
    expect(await screen.findByRole("heading", { name: "plan" })).toBeInTheDocument();
    const body = await fetch.mock.calls.find(([r]) => r.method === "POST")![0].json();
    expect(body).toEqual({ username: "ada", password: "correct horse battery", remember: false });
  });

  it("doesn't take someone else signing in to the previous user's note", async () => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    useEditor.getState().openNote("/Arbeit/plan.md");
    const liz = { ...user, id: "u2", username: "liz", display: "Liz" };
    let signedIn = false;
    fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user: liz, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user: liz, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, [{ name: "Garten", notes: 1 }]),
    });

    const router = renderApp("/notes/Arbeit/plan.md");
    await screen.findByText("Your session has ended. Please sign in again.");
    await signIn();

    expect(await screen.findByRole("heading", { name: "Your vaults" })).toBeInTheDocument();
    expect(path(router)).toBe("/");
    expect(useEditor.getState().recentPaths).toEqual([]);
  });

  it("returns to a deep link after signing in", async () => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    let signedIn = false;
    const vault = { id: "v1", name: "Arbeit", notes: 1, embeddings: "ready", pending: false, canWrite: true };
    fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, [vault]),
      "GET /api/vaults/Arbeit/tree": () =>
        json(200, { root: { name: "Arbeit", path: "/Arbeit", folders: [], notes: [{ name: "Roses.md", path: "/Arbeit/Roses.md", size: 1, kind: "note", mediaType: "text/markdown" }] } }),
    });

    const router = renderApp("/n/v1/Roses.md");
    await screen.findByText("Your session has ended. Please sign in again.");
    expect(path(router)).toBe(`/signin?next=${encodeURIComponent("/n/v1/Roses.md")}`);
    await signIn();

    await waitFor(() => expect(path(router)).toBe("/notes/Arbeit/Roses.md"));
  });

  it("doesn't take someone else signing in to the previous user's deep link", async () => {
    useSession.getState().signedIn({ user, previousSignInAt: null });
    const liz = { ...user, id: "u2", username: "liz", display: "Liz" };
    let signedIn = false;
    fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user: liz, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user: liz, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, [{ name: "Garten", notes: 1 }]),
    });

    const router = renderApp("/n/v1/Roses.md");
    await screen.findByText("Your session has ended. Please sign in again.");
    await signIn();

    expect(await screen.findByRole("heading", { name: "Your vaults" })).toBeInTheDocument();
    expect(path(router)).toBe("/");
  });

  it("sends a first visit to sign-in without the message", async () => {
    fakeApi({ "GET /api/session": () => json(401, { error: "Sign in first." }) });
    const router = renderApp("/");
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(path(router)).toBe("/signin?next=%2F");
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
  });

  it("never leaves the site after signing in", async () => {
    fakeApi({
      "POST /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/session": () => json(200, { user, previousSignInAt: null }),
      "GET /api/vaults": () => json(200, []),
    });
    const router = renderApp(`/signin?next=${encodeURIComponent("//evil.example/x")}`);
    await signIn();
    await waitFor(() => expect(path(router)).toBe("/"));
  });

  it("shows the server's sentence when sign-in fails", async () => {
    fakeApi({ "POST /api/session": () => json(401, { error: "The username or password is wrong." }) });
    renderApp("/signin");
    await signIn();
    expect(await screen.findByRole("alert")).toHaveTextContent("The username or password is wrong.");
  });
});

describe("safeNext", () => {
  it.each([
    ["/notes/Arbeit/plan.md?line=4", "/notes/Arbeit/plan.md?line=4"],
    ["/consent?request=r1", "/consent?request=r1"],
    ["/", "/"],
    [null, "/"],
    ["", "/"],
    ["//evil.example", "/"],
    ["/\\evil.example", "/"],
    ["https://evil.example/", "/"],
    ["javascript:alert(1)", "/"],
    ["notes/x", "/"],
    ["/.//evil.example", "/"],
    ["/%2e//evil.example", "/"],
    ["/..//evil.example", "/"],
    ["/notes/a", "/notes/a"],
  ])("%s → %s", (next, expected) => {
    expect(safeNext(next)).toBe(expected);
  });
});

describe("back online", () => {
  it("with changes waiting and nobody signed in, the form signs in with Kumbu²", async () => {
    const header = { copy: "c1", user: "u1", slot: { id: "s1", token: "tok-1" } } as unknown as CopyHeader;
    useOfflineCopy.getState().set(header, { header, locked: false, waiting: () => 2, lock() {} } as unknown as SealedMirror);
    useOfflineMode.getState().failed();
    useOfflineMode.getState().waitingChanged();
    let signedIn = false;
    const fetch = fakeApi({
      "GET /api/session": () => (signedIn ? json(200, { user, previousSignInAt: null }) : json(401, { error: "Sign in first." })),
      "POST /api/session": () => {
        signedIn = true;
        return json(200, { user, previousSignInAt: null });
      },
      "GET /api/vaults": () => json(200, []),
    });
    renderApp("/signin");
    expect(await screen.findByText("You're offline. Signing in opens the notes kept on this device.")).toBeInTheDocument();
    // A request reaches Kumbu² again.
    useOfflineMode.getState().reached();
    await waitFor(() => expect(useOfflineMode.getState()).toMatchObject({ offline: true, phase: "signIn" }));
    expect(screen.queryByText("You're offline. Signing in opens the notes kept on this device.")).toBeNull();
    expect(screen.getByRole("checkbox", { name: "Keep me signed in on this device" })).toBeInTheDocument();
    // The bar offers its own Sign in now; this is the form's.
    await userEvent.type(screen.getByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getAllByRole("button", { name: "Sign in" }).find((b) => b.getAttribute("type") === "submit")!);
    await waitFor(() => expect(fetch.mock.calls.some(([r]) => r.method === "POST" && new URL(r.url).pathname === "/api/session")).toBe(true));
  });
});
