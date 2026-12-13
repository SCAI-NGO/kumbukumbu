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
const mount = { ...own, name: "Wiki", kind: "wikipedia" };

function setup({
  vaults = [own] as unknown[],
  allowed = true,
  drives,
  created = { name: "Ideas", notes: 0 } as unknown,
  create,
}: { vaults?: unknown[]; allowed?: boolean; drives?: boolean; created?: unknown; create?: () => Response } = {}) {
  const posted: unknown[] = [];
  fakeApi({
    "GET /api/vaults": () => json(200, vaults),
    "GET /api/account/embeddings-key": () => json(200, { offered: false, keySaved: false, last4: null, refusedAt: null }),
    "GET /api/account/wikipedia": () => json(200, { languages: null, known: ["en", "de"], allowed }),
    ...(drives === undefined ? {} : { "GET /api/account/drives": () => json(200, { allowed: drives }) }),
    "POST /api/vaults": async (r) => {
      posted.push(await r.json());
      return create ? create() : json(201, created);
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
  it("lists an empty vault, a Wikipedia vault with its sentence, and Campy Data Science last", async () => {
    setup();
    await screen.findByRole("radio", { name: /A Wikipedia vault/ });
    expect(screen.getByRole("radio", { name: /An empty vault/ })).toBeChecked();
    expect(screen.getByText("Articles you pick, kept as they are on Wikipedia")).toBeInTheDocument();
    const names = within(screen.getByRole("radiogroup", { name: "What to start with" })).getAllByRole("radio").map((r) => r.closest("label")!.textContent);
    expect(names[0]).toMatch(/^An empty vault/);
    expect(names[1]).toMatch(/^A Wikipedia vault/);
    expect(names[2]).toMatch(/^Campy Data Science/);
    expect(names).toHaveLength(3);
  });

  it("hides the Wikipedia choice while the server doesn't allow it", async () => {
    setup({ allowed: false });
    await screen.findByRole("radio", { name: /An empty vault/ });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("radio", { name: /Wikipedia/ })).not.toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Campy Data Science/ })).toBeInTheDocument();
  });

  it("creates a Wikipedia vault with its kind and asks for Add articles", async () => {
    const { posted, onCreated } = setup({ created: { name: "Wiki", notes: 0, kind: "wikipedia" } });
    await userEvent.click(await screen.findByRole("radio", { name: /A Wikipedia vault/ }));
    await userEvent.type(screen.getByLabelText("Name"), "Wiki");
    await userEvent.click(screen.getByRole("button", { name: "Create vault" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("Wiki", { addArticles: true }));
    expect(posted).toEqual([{ name: "Wiki", kind: "wikipedia" }]);
  });

  it("makes an empty vault as before, with no add-articles request", async () => {
    const { posted, onCreated } = setup();
    await userEvent.type(screen.getByLabelText("Name"), "Ideas");
    await userEvent.click(screen.getByRole("button", { name: "Create vault" }));
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledWith("Ideas"));
    expect(posted).toEqual([{ name: "Ideas" }]);
  });

  it("offers to open her Wikipedia vault when she has one", async () => {
    const { posted, onCreated } = setup({ vaults: [own, mount] });
    await userEvent.click(await screen.findByRole("radio", { name: /Open your Wikipedia vault/ }));
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /A Wikipedia vault/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Open your Wikipedia vault" }));
    expect(onCreated).toHaveBeenCalledWith("Wiki");
    expect(posted).toEqual([]);
  });

  it("shows the server's sentence when Wikipedia vaults aren't allowed", async () => {
    setup({ create: () => json(403, { error: "Your admin doesn't allow Wikipedia vaults." }) });
    await userEvent.click(await screen.findByRole("radio", { name: /A Wikipedia vault/ }));
    await userEvent.type(screen.getByLabelText("Name"), "Wiki");
    await userEvent.click(screen.getByRole("button", { name: "Create vault" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your admin doesn't allow Wikipedia vaults.");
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
    await screen.findByRole("radio", { name: /A Wikipedia vault/ });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("radio", { name: /drive/ })).not.toBeInTheDocument();
  });

  it("moves between the choices with the arrow keys", async () => {
    setup();
    const empty = await screen.findByRole("radio", { name: /An empty vault/ });
    await screen.findByRole("radio", { name: /A Wikipedia vault/ });
    empty.focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: /A Wikipedia vault/ })).toBeChecked();
  });
});
