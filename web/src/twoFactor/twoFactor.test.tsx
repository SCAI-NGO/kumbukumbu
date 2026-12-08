// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditor } from "../state/editor";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, renderApp, user } from "../test/app";
import { grouped } from "./SetupDialog";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(min-width: 64rem)", media: query, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useSession.getState().reset();
  useEditor.getState().reset();
});

/** What the signed-in shell and Settings › Account › Sign-in ask for, with the second factor's state and `extra` routes. */
function signedIn(session: Record<string, unknown>, twoFactor: unknown, extra: Record<string, (r: Request) => Response | Promise<Response>> = {}) {
  return fakeApi({
    "GET /api/session": () => json(200, { user, previousSignInAt: null, ...session }),
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3 }]),
    "GET /api/changes": () => json(200, []),
    "GET /api/member-notices": () => json(200, []),
    "POST /api/ws-ticket": () => json(503, { error: "later" }),
    "GET /api/account/credentials": () => json(200, { passwordChangedAt: null, recoveryKeyMadeAt: null }),
    "GET /api/sessions": () => json(200, []),
    "GET /api/vault-events": () => json(200, []),
    "GET /api/skills": () => json(200, { skills: [], withoutSkills: [] }),
    "POST /api/skills/updates/check": () => json(200, []),
    "GET /api/account/two-factor": () => json(200, twoFactor),
    ...extra,
  });
}

const bodies = async (fetch: ReturnType<typeof fakeApi>, key: string) =>
  Promise.all(fetch.mock.calls.filter(([r]) => `${r.method} ${new URL(r.url).pathname}` === key).map(([r]) => r.clone().json()));

describe("signing in with a second factor", () => {
  async function typePassword() {
    await userEvent.type(await screen.findByLabelText("Username"), "ada");
    await userEvent.type(screen.getByLabelText("Password"), "correct horse battery");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
  }

  it("asks for the code after the password, and sends both again", async () => {
    let done = false;
    const fetch = fakeApi({
      "GET /api/session": () => (done ? json(200, { user, previousSignInAt: null, twoFactor: true }) : json(401, { error: "Sign in first." })),
      "POST /api/session": async (r) => {
        const body = await r.clone().json();
        if (!body.code) return json(401, { error: "Enter the code from your authenticator app.", type: "two-factor-required" });
        done = true;
        return json(200, { user, previousSignInAt: null, twoFactor: true });
      },
      "GET /api/access-requests": () => json(200, { enabled: false }),
      "GET /api/vaults": () => json(200, []),
      "GET /api/changes": () => json(200, []),
      "GET /api/member-notices": () => json(200, []),
      "POST /api/ws-ticket": () => json(503, { error: "later" }),
    });
    renderApp("/signin");
    await typePassword();

    const code = await screen.findByLabelText("Code from your authenticator app or a recovery code");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await userEvent.type(code, "123456");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(useSession.getState().twoFactor).toBe(true));
    const sent = await bodies(fetch, "POST /api/session");
    expect(sent).toEqual([
      { username: "ada", password: "correct horse battery", remember: false },
      { username: "ada", password: "correct horse battery", remember: false, code: "123456" },
    ]);
  });

  it("says once that an admin removed it, before the app opens", async () => {
    fakeApi({
      "GET /api/session": () => json(401, { error: "Sign in first." }),
      "POST /api/session": () => json(200, { user, previousSignInAt: null, twoFactorRemovedAt: "2037-03-02T09:00:00Z" }),
      "GET /api/access-requests": () => json(200, { enabled: false }),
    });
    const router = renderApp("/signin");
    await typePassword();
    expect(await screen.findByRole("status")).toHaveTextContent(/An admin removed your two-factor sign-in on 2 Mar 2037/);
    expect(router.state.location.pathname).toBe("/signin");
  });
});

describe("Settings › Account › Sign-in", () => {
  it("sets it up: the key, a code, then the recovery codes shown once", async () => {
    const fetch = signedIn({}, { enabled: false, recoveryCodesLeft: 0, enabledAt: null }, {
      "POST /api/account/two-factor/setup": () => json(200, { secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", uri: "otpauth://totp/Kumbu%C2%B2:ada?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" }),
      "POST /api/account/two-factor": () => json(200, { recoveryCodes: ["ABCDE-FGHJK", "LMNPQ-RSTUV"] }),
    });
    renderApp("/settings/account/sign-in");
    const row = await screen.findByRole("group", { name: "Two-factor sign-in" });
    await userEvent.click(await within(row).findByRole("button", { name: "Set up…" }));

    const dialog = await screen.findByRole("dialog", { name: "Set up two-factor sign-in" });
    expect(await within(dialog).findByText("JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP")).toBeInTheDocument();
    await userEvent.type(within(dialog).getByLabelText("Code from your authenticator app"), "123456");
    expect(within(dialog).getByRole("button", { name: "Turn on" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn on" }));

    const codes = await screen.findByRole("dialog", { name: "Your recovery codes" });
    expect(within(codes).getByRole("list", { name: "Recovery codes" })).toHaveTextContent("ABCDE-FGHJKLMNPQ-RSTUV");
    expect(within(codes).getByRole("button", { name: "Continue" })).toBeDisabled();
    expect(await bodies(fetch, "POST /api/account/two-factor")).toEqual([{ secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", code: "123456", password: "correct horse battery" }]);
    expect(useSession.getState().twoFactor).toBe(true);
  });

  it("turns it off with a code first, or the password instead", async () => {
    const fetch = signedIn({ twoFactor: true }, { enabled: true, recoveryCodesLeft: 9, enabledAt: "2037-03-02T09:00:00Z" }, {
      "POST /api/account/two-factor/delete": () => noContent(),
    });
    renderApp("/settings/account/sign-in");
    const row = await screen.findByRole("group", { name: "Two-factor sign-in" });
    await waitFor(() => expect(row).toHaveTextContent("On since 2 Mar 2037. Recovery codes left: 9."));
    await userEvent.click(within(row).getByRole("button", { name: "Turn off…" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Turn off two-factor sign-in?" });
    expect(within(dialog).queryByLabelText("Your password")).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Use password instead" }));
    await userEvent.type(within(dialog).getByLabelText("Your password"), "hunter2");
    await userEvent.click(within(dialog).getByRole("button", { name: "Use a code instead" }));
    // Switching empties the field: a password never goes out as a code.
    const code = within(dialog).getByLabelText("Code from your authenticator app");
    expect(code).toHaveValue("");
    await userEvent.type(code, "654321");
    await userEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(useSession.getState().twoFactor).toBe(false));
    expect(await bodies(fetch, "POST /api/account/two-factor/delete")).toEqual([{ code: "654321" }]);
  });
});

describe("a server that requires a second factor", () => {
  it("shows only the setup until there is one", async () => {
    signedIn({ twoFactorSetupRequired: true }, { enabled: false, recoveryCodesLeft: 0, enabledAt: null });
    renderApp("/");
    expect(await screen.findByRole("heading", { name: "Set up two-factor sign-in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Set up now" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
  });
});

describe("the key typed by hand", () => {
  it("comes in groups of four", () => {
    expect(grouped("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
    expect(grouped("ABCDEF")).toBe("ABCD EF");
  });
});
