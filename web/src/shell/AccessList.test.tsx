// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import PasswordPrompt from "../components/PasswordPrompt";
import { usePasswordPrompt } from "../state/passwordPrompt";
import { MemoryRouter } from "react-router-dom";
import { useSession } from "../state/session";
import { fakeApi, json, noContent, user } from "../test/app";
import AccessList from "./AccessList";

afterEach(() => {
  cleanup();
  useSession.getState().reset();
  vi.unstubAllGlobals();
  act(() => usePasswordPrompt.getState().settle(false));
});

const member = (extra: Record<string, unknown> = {}) => ({
  id: "m1",
  label: "Bob",
  role: "read",
  status: "active",
  confirm: false,
  acceptedAt: "2026-10-30T09:00:00Z",
  redeemedAt: "2026-10-30T09:00:00Z",
  expiresAt: null,
  credentials: [],
  ...extra,
});

let members: ReturnType<typeof member>[] = [];

function accessApi(extra: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    "GET /api/vaults/Gartenarbeit/access": () => json(200, { apiKeys: [], connections: [], members }),
    "GET /api/vaults": () => json(200, []),
    ...extra,
  });
}

function renderList() {
  useSession.setState({ user });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AccessList vault="Gartenarbeit" onClose={() => {}} />
        <PasswordPrompt />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const share = () => screen.findByRole("dialog", { name: "Share Gartenarbeit" });
const bob = () => screen.findByRole("listitem", { name: "Bob" });
const role = (row: HTMLElement, name = "Bob") => within(row).getByRole("combobox", { name: `Role of ${name}` });
const requests = (fetch: ReturnType<typeof fakeApi>, method: string) => fetch.mock.calls.map(([r]) => r as Request).filter((r) => r.method === method);

describe("Share (UX package spec §6)", () => {
  it("invites at the top, the owner first as a row, members with their role, and no Done", async () => {
    members = [member(), member({ id: "m2", label: "Carol", status: "pending", redeemedAt: null, acceptedAt: null, expiresAt: new Date(Date.now() + 7 * 86_400_000 - 60_000).toISOString() })];
    accessApi();
    renderList();
    const dialog = await share();
    await waitFor(() => expect(dialog).toHaveTextContent("2 people · 1 pending"));
    expect(dialog).toHaveTextContent("Invite someone with a link that expires.");
    expect(within(dialog).getByRole("button", { name: "Create invite link…" })).toHaveFocus();
    const rows = [...dialog.querySelectorAll<HTMLElement>("li[data-row]")];
    expect(rows.map((r) => r.getAttribute("aria-label"))).toEqual(["ada (you)", "Bob", "Link “Carol”"]);
    expect(rows[0]).toHaveTextContent("Created this vault");
    expect(rows[0]).toHaveTextContent("Owner");
    expect(within(rows[0]).queryByRole("combobox")).not.toBeInTheDocument();
    expect(within(rows[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(rows[1]).toHaveTextContent("Member since 30 Oct");
    expect(within(rows[1]).getAllByRole("option").map((o) => o.textContent)).toEqual(["Read", "Write", "Maintain"]);
    expect(within(dialog).getByRole("heading", { level: 3, name: "Pending" })).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent("Read · not opened yet · expires in 7 days");
    // A short list needs no filter.
    expect(within(dialog).queryByRole("searchbox")).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Done" })).not.toBeInTheDocument();
    expect(dialog).toHaveTextContent("Changes apply right away. Agents connect via Agent access…");
    expect(within(dialog).getByRole("link", { name: "Agent access…" })).toHaveAttribute("href", "/settings/access/apps");
  });

  it("offers a search from nine people on", async () => {
    members = Array.from({ length: 8 }, (_, i) => member({ id: `m${i}`, label: `Person ${i + 1}` }));
    accessApi();
    renderList();
    const dialog = await share();
    await userEvent.type(await within(dialog).findByRole("searchbox", { name: "Search people" }), "person 3");
    expect([...dialog.querySelectorAll("li[data-row]")].map((r) => r.getAttribute("aria-label"))).toEqual(["Person 3"]);
  });

  it("raises a role after the password dialog", async () => {
    members = [member()];
    let puts = 0;
    const fetch = accessApi({
      "PUT /api/vaults/Gartenarbeit/memberships/m1/role": () => {
        // The first try finds the password window closed; the repeat after the password goes through.
        if (puts++ === 0) return json(401, { error: "Give your password again.", type: "password-required" });
        members = [member({ role: "write" })];
        return json(200, { id: "m1", label: "Bob", role: "write", status: "active", confirm: false, expiresAt: null, redeemedAt: null, redeemer: null });
      },
      "POST /api/session/confirm": () => noContent(),
    });
    renderList();
    await userEvent.selectOptions(role(await bob()), "write");

    const prompt = await screen.findByRole("alertdialog", { name: "Confirm your password" });
    await userEvent.type(within(prompt).getByLabelText("Your password"), "correct horse");
    await userEvent.click(within(prompt).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveValue("write"));
    const sent = requests(fetch, "PUT");
    expect(sent).toHaveLength(2);
    expect(await sent[1].json()).toEqual({ role: "write" });
  });

  it("choosing maintain asks for the password and a cancel leaves the role", async () => {
    members = [member()];
    const fetch = accessApi();
    renderList();
    await userEvent.selectOptions(role(await bob()), "maintain");

    const dialog = await screen.findByRole("alertdialog", { name: "Let Bob maintain Gartenarbeit?" });
    expect(dialog).toHaveTextContent("Can change the vault's structure: the board's columns, checkpoints.");
    expect(within(dialog).getByRole("button", { name: "Raise to maintain" })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse");
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(role(await bob())).toHaveValue("read");
    expect(requests(fetch, "PUT")).toHaveLength(0);
    // Asked again, the field starts empty.
    await userEvent.selectOptions(role(await bob()), "maintain");
    expect(within(await screen.findByRole("alertdialog")).getByLabelText("Your password")).toHaveValue("");
  });

  it("raises to maintain with the password in the request, a wrong one changing nothing, and shows maintain in the warning colour", async () => {
    members = [member()];
    let puts = 0;
    const fetch = accessApi({
      "PUT /api/vaults/Gartenarbeit/memberships/m1/role": () => {
        if (puts++ === 0) return json(400, { error: "The password is wrong." });
        members = [member({ role: "maintain" })];
        return json(200, { id: "m1", label: "Bob", role: "maintain", status: "active", confirm: false, expiresAt: null, redeemedAt: null, redeemer: null });
      },
    });
    renderList();
    await userEvent.selectOptions(role(await bob()), "maintain");
    const dialog = await screen.findByRole("alertdialog", { name: "Let Bob maintain Gartenarbeit?" });

    await userEvent.type(within(dialog).getByLabelText("Your password"), "not it");
    await userEvent.click(within(dialog).getByRole("button", { name: "Raise to maintain" }));
    expect(await within(dialog).findByText("The password is wrong.")).toBeInTheDocument();
    expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveValue("read");

    await userEvent.clear(within(dialog).getByLabelText("Your password"));
    await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse");
    await userEvent.click(within(dialog).getByRole("button", { name: "Raise to maintain" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    await waitFor(() => expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveValue("maintain"));
    expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveClass("text-warning");
    expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveAttribute("title", "Can change the vault's structure: the board's columns, checkpoints.");
    const sent = requests(fetch, "PUT");
    expect(sent).toHaveLength(2);
    expect(await sent[1].json()).toEqual({ role: "maintain", password: "correct horse" });
  });

  it("lets in whoever opened a link, highlighted at the top with their username", async () => {
    members = [member({ status: "pending", confirm: true, acceptedAt: null, role: "write" })];
    const fetch = accessApi({
      "GET /api/vaults/Gartenarbeit/memberships/m1": () =>
        json(200, { id: "m1", label: "Bob", role: "write", status: "pending", confirm: true, expiresAt: null, redeemedAt: "2026-10-30T09:00:00Z", redeemer: { name: '"Bob Example"', username: "bob.k" } }),
      "POST /api/vaults/Gartenarbeit/memberships/m1/confirm": () => {
        members = [member({ role: "write" })];
        return json(200, { id: "m1", label: "Bob", role: "write", status: "active", confirm: true, expiresAt: null, redeemedAt: null, redeemer: null });
      },
    });
    renderList();
    const dialog = await share();
    const block = await within(dialog).findByRole("list", { name: "Waiting for your OK" });
    expect(await within(block).findByText("bob.k")).toHaveClass("font-mono");
    expect(block).toHaveTextContent('bob.k ("Bob Example") opened your link “Bob”');
    expect(block).toHaveTextContent("Wants Write access · waiting for your OK");
    expect(dialog).toHaveTextContent("1 person · 1 pending");
    await userEvent.click(within(block).getByRole("button", { name: "Let in" }));
    await waitFor(() => expect(role(screen.getByRole("listitem", { name: "Bob" }))).toHaveValue("write"));
    expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/vaults/Gartenarbeit/memberships/m1/confirm"]);
  });

  it("removes a member after asking in the row, and offers the re-encryption then", async () => {
    members = [member({ role: "write" })];
    const fetch = accessApi({
      "POST /api/vaults/Gartenarbeit/memberships/m1/revoke": () => {
        members = [];
        return noContent();
      },
    });
    renderList();
    await userEvent.click(within(await bob()).getByRole("button", { name: "Remove Bob" }));
    const ask = within(await bob()).getByRole("group", { name: "Remove Bob from Gartenarbeit?" });
    expect(ask).toHaveTextContent("Their access ends now. Their notes stay in the vault.");
    expect(requests(fetch, "POST")).toHaveLength(0);
    await userEvent.click(within(ask).getByRole("button", { name: "Remove Bob" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Bob's access is revoked.");
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Bob" })).not.toBeInTheDocument());
    const offer = screen.getByRole("region", { name: /^Bob left Gartenarbeit/ });
    expect(within(offer).getByRole("button", { name: "Re-encrypt Gartenarbeit…" })).toHaveAccessibleDescription(
      "Only needed if Bob could get hold of an old backup of this server. It doesn't help if Bob can also change this server's database. Everyone's app connections and keys for this vault stop working and need to be set up again.",
    );
    expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/vaults/Gartenarbeit/memberships/m1/revoke"]);
  });

  it("says what a member connected, in the row and in the removal's consequence", async () => {
    members = [
      member({
        credentials: [
          { name: "Claude", kind: "connection", lastUsedAt: "2026-10-31T08:15:00Z" },
          { name: "Laptop", kind: "key", lastUsedAt: null },
          { name: "Phone", kind: "key", lastUsedAt: null },
        ],
      }),
    ];
    accessApi();
    renderList();
    const row = await bob();
    expect(row).toHaveTextContent("Member since 30 Oct · 1 app and 2 API keys");
    await userEvent.click(within(row).getByRole("button", { name: "Remove Bob" }));
    expect(within(row).getByRole("group", { name: "Remove Bob from Gartenarbeit?" })).toHaveTextContent(
      "Their access ends now, and their 1 app and 2 API keys for this vault stop working.",
    );
  });

  it("offers the owner re-encryption after a member left, and runs nothing until she asks", async () => {
    members = [];
    let left = [{ label: "Bob", leftAt: "2026-10-31T08:15:00Z" }];
    const fetch = fakeApi({
      "GET /api/vaults/Gartenarbeit/access": () => json(200, { apiKeys: [], connections: [], members, left }),
      "GET /api/vaults": () => json(200, []),
      "POST /api/session/confirm": () => noContent(),
      "POST /api/vaults/Gartenarbeit/rekey": () => {
        left = [];
        return json(200, { documents: 3, damaged: 0, revokedApiKeys: 0, disconnectedApps: 0 });
      },
    });
    renderList();
    const offer = await screen.findByRole("region", { name: /^Bob left Gartenarbeit 31 Oct 2026/ });
    const button = within(offer).getByRole("button", { name: "Re-encrypt Gartenarbeit…" });
    expect(requests(fetch, "POST")).toHaveLength(0);

    await userEvent.click(button);
    await userEvent.type(within(offer).getByLabelText("Your password"), "correct horse");
    await userEvent.click(within(offer).getByRole("button", { name: "Re-encrypt vault" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Gartenarbeit is re-encrypted.");
    await waitFor(() => expect(screen.queryByRole("region", { name: /left Gartenarbeit/ })).not.toBeInTheDocument());
    expect(requests(fetch, "POST").map((r) => new URL(r.url).pathname)).toEqual(["/api/session/confirm", "/api/vaults/Gartenarbeit/rekey"]);
  });

  it("withdraws an open link with its ✕, and declines whoever opened another", async () => {
    members = [
      member({ status: "pending", acceptedAt: null, redeemedAt: null, expiresAt: "2099-11-07T09:00:00Z" }),
      member({ id: "m2", label: "Carol", status: "pending", confirm: true, acceptedAt: null }),
    ];
    const fetch = accessApi({
      "GET /api/vaults/Gartenarbeit/memberships/m2": () =>
        json(200, { id: "m2", label: "Carol", role: "read", status: "pending", confirm: true, expiresAt: null, redeemedAt: "2026-10-30T09:00:00Z", redeemer: { name: '"Mallory"', username: "mallory" } }),
      "DELETE /api/vaults/Gartenarbeit/memberships/m1": () => noContent(),
      "POST /api/vaults/Gartenarbeit/memberships/m2/decline": () => noContent(),
    });
    renderList();
    const link = await screen.findByRole("listitem", { name: "Link “Bob”" });
    await userEvent.click(within(link).getByRole("button", { name: "Withdraw the link for Bob" }));
    const carol = screen.getByRole("listitem", { name: "Carol" });
    expect(await within(carol).findByText("mallory")).toBeInTheDocument();
    await userEvent.click(within(carol).getByRole("button", { name: "Decline" }));
    await waitFor(() => expect(requests(fetch, "POST")).toHaveLength(1));
    expect(requests(fetch, "DELETE").map((r) => new URL(r.url).pathname)).toEqual(["/api/vaults/Gartenarbeit/memberships/m1"]);
    expect(new URL(requests(fetch, "POST")[0].url).pathname).toBe("/api/vaults/Gartenarbeit/memberships/m2/decline");
  });

  it("closing the invite dialog shows the list, updated", async () => {
    members = [];
    accessApi({
      "POST /api/vaults/Gartenarbeit/invitations": () => {
        // Bob opens the link while the owner still has the dialog with it open.
        setTimeout(() => (members = [member({ status: "pending", confirm: true, acceptedAt: null })]), 0);
        return json(201, { id: "m1", link: "https://kumbu.example/share#c2VjcmV0LWZvci10aGUtdGVzdA", role: "read", confirm: true, expiresAt: "2026-11-08T10:00:00Z" });
      },
      "GET /api/vaults/Gartenarbeit/memberships/m1": () =>
        json(200, { id: "m1", label: "Bob", role: "read", status: "pending", confirm: true, expiresAt: null, redeemedAt: "2026-10-30T09:00:00Z", redeemer: { name: '"Bob"', username: "bob" } }),
    });
    renderList();
    await screen.findByRole("listitem", { name: "ada (you)" });
    await userEvent.click(screen.getByRole("button", { name: "Create invite link…" }));
    const invite = screen.getByRole("dialog", { name: "Create invite link" });
    expect(within(invite).getByRole("button", { name: "Continue" })).toHaveClass("disabled:bg-raised");
    await userEvent.type(screen.getByLabelText("Who it is for"), "Bob");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.type(screen.getByLabelText("Your password"), "correct horse");
    await userEvent.click(screen.getByRole("button", { name: "Create link" }));
    await within(invite).findByRole("button", { name: "Copy link" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    await userEvent.click(within(invite).getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("list", { name: "Waiting for your OK" })).toHaveTextContent("opened your link “Bob”");
  });

  it("someone who opens a link shows without a reload", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"], shouldAdvanceTime: true });
    try {
      members = [member({ status: "pending", acceptedAt: null, redeemedAt: null, expiresAt: "2099-11-07T09:00:00Z" })];
      accessApi({
        "GET /api/vaults/Gartenarbeit/memberships/m1": () =>
          json(200, { id: "m1", label: "Bob", role: "read", status: "pending", confirm: true, expiresAt: null, redeemedAt: "2026-10-30T09:00:00Z", redeemer: { name: '"Bob"', username: "bob" } }),
      });
      renderList();
      expect(await screen.findByRole("listitem", { name: "Link “Bob”" })).toBeInTheDocument();
      members = [member({ status: "pending", confirm: true, acceptedAt: null })];
      await act(() => vi.advanceTimersByTimeAsync(10_500));
      expect(await within(await screen.findByRole("list", { name: "Waiting for your OK" })).findByRole("button", { name: "Let in" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
