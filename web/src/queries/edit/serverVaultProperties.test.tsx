// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { Properties } from "../../note/NoteView";
import { fakeApi, json } from "../../test/app";
import { property } from "./fakeVaultProperties";
import { serverVaultProperties } from "./serverVaultProperties";
import { VaultPropertiesContext } from "./vaultProperties";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("reads the vault's types from the server and shows them without offering a change yet", async () => {
  fakeApi({ "GET /api/vaults/Work/properties": () => json(200, [property({ name: "due", declared: "date" })]) });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <VaultPropertiesContext.Provider value={serverVaultProperties}>
          <Properties yaml="due: 2026-12-01" changed={null} vault="Work" />
        </VaultPropertiesContext.Provider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Type of due" }));
  expect((screen.getByRole("radio", { name: "Date" }) as HTMLInputElement).checked).toBe(true);
  expect((screen.getByRole("radio", { name: "Text" }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.getByText(/changing one here comes in a later step/)).toBeTruthy();
});
