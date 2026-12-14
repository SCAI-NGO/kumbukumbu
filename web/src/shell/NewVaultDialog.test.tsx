// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import NewVaultDialog from "./NewVaultDialog";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const own = { name: "Work", notes: 1, embeddings: "internal", pending: false, canWrite: true, level: "owner", shared: false };

function setup({ created = { name: "Ideas", notes: 0 } as unknown, drives }: { created?: unknown; drives?: boolean } = {}) {
  const posted: unknown[] = [];
  fakeApi({
    "GET /api/vaults": () => json(200, [own]),
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/account/wikipedia": () => json(200, { languages: null, all: ["en", "de"], offered: true }),
    ...(drives === undefined ? {} : { "GET /api/account/drives": () => json(200, { allowed: drives }) }),
    "POST /api/vaults": async (r) => {
      posted.push(await r.json());
      return json(201, created);
    },
  });
  const onCreated = vi.fn();
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NewVaultDialog onClose={onClose} onCreated={onCreated} />
    </QueryClientProvider>,
  );
  return { posted, onCreated, onClose };
}

describe("NewVaultDialog", () => {
  it("lists an empty vault and Campy Data Science last, with no Wikipedia choice (external notes design §5.1)", async () => {
    setup();
    expect(await screen.findByRole("radio", { name: /An empty vault/ })).toBeChecked();
    // Wikipedia offered on the server: articles come into any vault, so there is still no vault of them to make.
    await new Promise((r) => setTimeout(r, 20));
    const names = within(screen.getByRole("radiogroup", { name: "What to start with" })).getAllByRole("radio").map((r) => r.closest("label")!.textContent);
    expect(names).toEqual(["An empty vault", "Campy Data Science"]);
    expect(screen.queryByRole("radio", { name: /Wikipedia/ })).not.toBeInTheDocument();
  });

  it("makes an empty vault", async () => {
    const { posted, onCreated } = setup();
    await userEvent.type(screen.getByLabelText("Name"), "Ideas");
    await userEvent.click(screen.getByRole("button", { name: "Create vault" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("Ideas"));
    expect(posted).toEqual([{ name: "Ideas" }]);
  });

  it("offers a drive where the admin allows drives, and goes on to adding one", async () => {
    setup({ drives: true });
    await userEvent.click(await screen.findByRole("radio", { name: /A drive \(WebDAV\)/ }));
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("dialog", { name: "Add a drive" })).toBeInTheDocument();
  });

  it("leaves the drive out where the admin doesn't allow drives", async () => {
    setup({ drives: false });
    await screen.findByRole("radio", { name: /An empty vault/ });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("radio", { name: /drive/ })).not.toBeInTheDocument();
  });

  it("moves between the choices with the arrow keys", async () => {
    setup();
    const empty = await screen.findByRole("radio", { name: /An empty vault/ });
    empty.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: /Campy Data Science/ })).toBeChecked();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
});
