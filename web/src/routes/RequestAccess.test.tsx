// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSession } from "../state/session";
import { fakeApi, json, renderApp } from "../test/app";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useSession.getState().reset();
});

const signedOut = { "GET /api/session": () => json(401, { error: "Sign in first." }) };
const on = { "GET /api/access-requests": () => json(200, { enabled: true, days: 30 }) };

describe("requesting access", () => {
  it("offers it on the sign-in page only while the server takes requests", async () => {
    fakeApi({ ...signedOut, "GET /api/access-requests": () => json(200, { enabled: false, days: 30 }) });
    renderApp("/signin");
    await screen.findByRole("button", { name: "Sign in" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Request access" })).not.toBeInTheDocument());
    cleanup();

    fakeApi({ ...signedOut, ...on });
    const router = renderApp("/signin");
    await userEvent.click(await screen.findByRole("link", { name: "Request access" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/request-access"));
  });

  it("sends name, address and message with the solved proof of work, and thanks alike whatever became of it", async () => {
    const bodies: Record<string, unknown>[] = [];
    fakeApi({
      ...signedOut,
      ...on,
      "POST /api/access-requests/challenge": () => json(200, { challenge: "c.m", difficulty: 1 }),
      "POST /api/access-requests": async (r) => {
        bodies.push((await r.json()) as Record<string, unknown>);
        return new Response(null, { status: 202 });
      },
    });
    renderApp("/request-access");
    await userEvent.type(await screen.findByLabelText("Your name"), "Lea Example");
    await userEvent.type(screen.getByLabelText("E-mail address"), "lea@example.org");
    await userEvent.type(screen.getByLabelText("Message (optional)"), "From the reading group.");
    expect(await screen.findByText(/deleted once they answer, or after 30 days without an answer/)).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Send request" }));

    expect(await screen.findByRole("heading", { name: "Request sent" })).toBeInTheDocument();
    expect(bodies).toHaveLength(1);
    const [body] = bodies;
    expect(body).toMatchObject({ name: "Lea Example", email: "lea@example.org", message: "From the reading group.", challenge: "c.m" });
    expect(body.nonce).toMatch(/^\d+$/);
    expect(body).not.toHaveProperty("website");
  });

  it("takes a new challenge after a refusal", async () => {
    let challenges = 0;
    fakeApi({
      ...signedOut,
      ...on,
      "POST /api/access-requests/challenge": () => json(200, { challenge: `c${++challenges}.m`, difficulty: 1 }),
      "POST /api/access-requests": () => json(400, { error: "That was quicker than anyone types; please send it again." }),
    });
    renderApp("/request-access");
    await userEvent.type(await screen.findByLabelText("Your name"), "Lea");
    await userEvent.type(screen.getByLabelText("E-mail address"), "lea@example.org");
    await userEvent.click(await screen.findByRole("button", { name: "Send request" }));

    expect(await screen.findByText("That was quicker than anyone types; please send it again.")).toBeInTheDocument();
    await waitFor(() => expect(challenges).toBe(2));
  });

  it("says so where the server takes none", async () => {
    fakeApi({
      ...signedOut,
      "GET /api/access-requests": () => json(200, { enabled: false, days: 30 }),
      "POST /api/access-requests/challenge": () => json(404, { error: "This server takes no access requests." }),
    });
    renderApp("/request-access");
    expect(await screen.findByText("This server takes no access requests. Ask its admin for an invitation.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Your name")).not.toBeInTheDocument();
  });
});
