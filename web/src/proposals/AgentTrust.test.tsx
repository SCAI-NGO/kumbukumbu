// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import type { AgentTrust as View } from "./api";
import AgentTrust from "./AgentTrust";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const trust = (extra: Partial<View> = {}): View => ({ shared: true, owner: false, trustable: true, trusted: false, fellBack: false, others: 2, ...extra });

function show(view: View, extra: Parameters<typeof fakeApi>[0] = {}) {
  const fetch = fakeApi({ "GET /api/vaults/Team/agent-trust": () => json(200, view), ...extra });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AgentTrust vault="Team" />
    </QueryClientProvider>,
  );
  return fetch;
}

const mine = () => screen.findByRole("switch", { name: "Let my agents write here without asking" });

describe("Trusted shares on the Agents tab (ADR 0171)", () => {
  it("says whom it trusts, and that skills still ask", async () => {
    show(trust({ trusted: true, others: 2 }));
    const toggle = await mine();
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      "You trust the 2 other people here now. When someone new joins, your agents ask again. Changes to skills always ask, trusted or not.",
    );
    expect(screen.queryByRole("switch", { name: "Members may trust this vault with their agents" })).not.toBeInTheDocument();
  });

  it("falls back when someone joined, until she confirms", async () => {
    let sent: unknown;
    show(trust({ fellBack: true }), {
      "PUT /api/vaults/Team/agent-trust": async (r) => ((sent = await r.json()), json(200, trust({ trusted: true }))),
    });
    const toggle = await mine();
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(expect.stringContaining("Someone joined since you trusted this vault. Your agents ask again until you confirm."));
    await userEvent.click(toggle);
    expect(sent).toEqual({ trusted: true });
    await waitFor(() => expect(toggle).toHaveAccessibleDescription(expect.stringContaining("You trust the 2 other people here now.")));
  });

  it("can't be switched on where the owner has every change approved", async () => {
    show(trust({ trustable: false }));
    const toggle = await mine();
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAccessibleDescription(expect.stringContaining("The owner has every agent change here approved."));
  });

  it("gives the owner the switch for everyone's trust", async () => {
    let sent: unknown;
    show(trust({ owner: true }), {
      "PUT /api/vaults/Team/agent-trust/trustable": async (r) => ((sent = await r.json()), json(200, trust({ owner: true, trustable: false }))),
    });
    const trustable = await screen.findByRole("switch", { name: "Members may trust this vault with their agents" });
    expect(trustable).toBeChecked();
    expect(trustable).toHaveAccessibleDescription("Off: every agent change here waits for approval, whoever's agent it is.");
    await userEvent.click(trustable);
    expect(sent).toEqual({ trustable: false });
    await waitFor(() => expect(trustable).not.toBeChecked());
    expect(await mine()).toBeDisabled();
  });

  it("shows nothing for a vault that isn't shared", async () => {
    const fetch = show(trust({ shared: false }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });
});
