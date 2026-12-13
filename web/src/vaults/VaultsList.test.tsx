// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import VaultsList from "./VaultsList";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const own = (name: string, more: object = {}) => ({ id: `v-${name}`, name, notes: 1, embeddings: "internal", level: "owner", canWrite: true, shared: false, pending: false, ...more });

describe("VaultsList", () => {
  it("lists her drives between her own vaults and her sources, each with the preview pill", async () => {
    fakeApi({
      "GET /api/vaults": () =>
        json(200, [own("Work"), own("Wikipedia", { kind: "wikipedia" }), own("Cloud", { kind: "webdav", canWrite: false }), own("Diary")]),
      "GET /api/embeddings": () => json(200, []),
      "GET /api/account/storage": () => json(200, { used: 0, limit: null, vaults: {} }),
      "GET /api/account/favourites": () => json(200, { favourites: [] }),
      "GET /api/account/vault-icons": () => json(200, { icons: {} }),
    });
    const router = createMemoryRouter([{ path: "*", element: <VaultsList /> }]);
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await screen.findByRole("row", { name: /Cloud/ });
    const names = screen.getAllByRole("row").slice(1).map((r) => within(r).getAllByRole("cell")[0].textContent);
    expect(names).toEqual(["Work", "Diary", "CloudpreviewA drive, read live from its server (preview)", "WikipediaWFrom Wikipedia"]);
  });
});
