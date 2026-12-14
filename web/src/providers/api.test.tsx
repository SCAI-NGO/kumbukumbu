// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, noContent } from "../test/app";
import { useChangeConnection, useSaveUserProviders } from "./api";

afterEach(() => vi.unstubAllGlobals());

function render<T>(hook: () => T) {
  const queryClient = new QueryClient();
  const invalidated = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(hook, { wrapper });
  return { result, keys: () => invalidated.mock.calls.map(([filters]) => filters?.queryKey) };
}

// AI actions' view is kept for the session: an admin who lets a key serve everyone, herself included, must see it at
// once, not after reloading the page.
describe("the admin's own AI actions follow the page", () => {
  it("asks AI actions again after a connection changes", async () => {
    fakeApi({ "PATCH /api/admin/providers/connections/c2": () => noContent() });
    const { result, keys } = render(() => useChangeConnection());
    await act(() => result.current.mutateAsync({ id: "c2", change: { rows: { llm: { serves: "all" } } } }));
    expect(keys()).toContainEqual(["ai"]);
  });

  it("asks AI actions again after the admin picks herself", async () => {
    fakeApi({ "PUT /api/admin/providers/users/u1": () => noContent() });
    const { result, keys } = render(() => useSaveUserProviders("u1"));
    await act(() => result.current.mutateAsync({ picks: ["llm"] }));
    expect(keys()).toContainEqual(["ai"]);
  });
});
