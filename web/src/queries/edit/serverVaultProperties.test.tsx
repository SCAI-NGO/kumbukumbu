// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Properties } from "../../note/NoteView";
import { fakeApi, json, noContent } from "../../test/app";
import { property } from "./fakeVaultProperties";
import { OWNER_ONLY, TYPE_REFUSAL, serverVaultProperties } from "./serverVaultProperties";
import { VaultPropertiesContext } from "./vaultProperties";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The server's properties and semantic list, and every PUT sent, as `path body`. */
function server({ level = "owner", semantic = ["summary"], member = false }: { level?: string; semantic?: string[]; member?: boolean } = {}) {
  const puts: string[] = [];
  const put = async (r: Request) => {
    puts.push(`${decodeURIComponent(new URL(r.url).pathname)} ${await r.text()}`);
    return noContent();
  };
  const fetch = fakeApi({
    "GET /api/vaults": () => json(200, [{ name: "Work", notes: 3, embeddings: "internal", level, canWrite: level !== "read" }]),
    "GET /api/vaults/Work/properties": () => json(200, [property({ name: "due", declared: "date" })]),
    "GET /api/vaults/Work/properties/semantic": () => json(200, semantic.map((name) => ({ name, embedded: 0, total: 0 }))),
    "PUT /api/vaults/Work/properties/semantic": (r) => (member ? json(404, { error: "Not found." }) : put(r)),
    "PUT /api/vaults/Work/properties/*": put,
  });
  return { puts, fetch };
}

function show(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <VaultPropertiesContext.Provider value={serverVaultProperties(queryClient)}>
          <Properties yaml="due: 2026-12-01" changed={null} vault="Work" />
        </VaultPropertiesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function change(to: string) {
  await userEvent.click(await screen.findByRole("button", { name: "Type of due" }));
  await userEvent.click(screen.getByRole("radio", { name: to }));
  await userEvent.click(screen.getByRole("button", { name: "Change type" }));
}

describe("property types from the server", () => {
  it("changes a type for the vault, and reads the properties again", async () => {
    const { puts, fetch } = server();
    show();
    await change("Number");
    expect(await screen.findByText("due is now read as a number in this vault")).toBeInTheDocument();
    expect(puts).toEqual(['/api/vaults/Work/properties/due/type {"type":"number"}']);
    expect(fetch.mock.calls.filter(([r]) => new URL((r as Request).url).pathname === "/api/vaults/Work/properties")).toHaveLength(2);
  });

  it("makes a property semantic by adding it to the vault's list, as text for Obsidian", async () => {
    const { puts } = server();
    show();
    await change("Semantic text");
    expect(await screen.findByText("due is now read as semantic text in this vault")).toBeInTheDocument();
    expect(puts).toEqual(['/api/vaults/Work/properties/semantic {"properties":["summary","due"]}', '/api/vaults/Work/properties/due/type {"type":"text"}']);
  });

  it("takes a semantic property off the list when it gets another type", async () => {
    const { puts } = server({ semantic: ["summary", "due"] });
    show();
    await change("Date & time");
    await screen.findByText("due is now read as a date & time in this vault");
    expect(puts).toEqual(['/api/vaults/Work/properties/semantic {"properties":["summary"]}', '/api/vaults/Work/properties/due/type {"type":"datetime"}']);
  });

  it("says that only the owner chooses semantic properties, and changes nothing", async () => {
    const { puts } = server({ level: "maintain", member: true });
    show();
    await change("Semantic text");
    expect(await screen.findByText(OWNER_ONLY())).toBeInTheDocument();
    expect(puts).toEqual([]);
  });

  it.each(["read", "write"])("shows a member who may %s the types without offering a change", async (level) => {
    server({ level });
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Type of due" }));
    expect((screen.getByRole("radio", { name: "Date" }) as HTMLInputElement).checked).toBe(true);
    expect(await screen.findByText(TYPE_REFUSAL())).toBeInTheDocument();
    expect((screen.getByRole("radio", { name: "Text" }) as HTMLInputElement).disabled).toBe(true);
  });
});
