// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { vi } from "vitest";
import { routes } from "../router";

type InitialEntry = NonNullable<NonNullable<Parameters<typeof createMemoryRouter>[1]>["initialEntries"]>[number];

/**
 * The app's routes in a memory router at `path` (or at the last of several entries, a history to go back through),
 * with a fresh query cache.
 */
export function renderApp(path: InitialEntry | InitialEntry[], queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const entries = Array.isArray(path) ? path : [path];
  const router = createMemoryRouter(routes, { initialEntries: entries, initialIndex: entries.length - 1 });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

/**
 * Navigates within the app as a person would: once the effects of what is on screen have run. React 19 may run them
 * after the paint, and a leave guard's blocker (useBlocker) comes with one.
 */
export async function navigateAway(router: { navigate: (to: string) => Promise<void> }, to: string) {
  await act(async () => {});
  await act(() => router.navigate(to));
}

type Handler = (request: Request) => Response | Promise<Response>;

/** The account's settings, none ever chosen. */
export const noAccountSettings = { language: null, voice: null, skinTone: null, csvDelimiter: null, autoRefresh: null, treeOrders: {}, discoveriesSeen: [], providersTold: [] };

/**
 * Answers `fetch` by "METHOD /path", else by the longest "METHOD /prefix*"; any other request fails the test. The
 * account's settings, which every signed-in page reads, answer none chosen unless `handlers` say otherwise.
 */
export function fakeApi(given: Record<string, Handler>) {
  const handlers: Record<string, Handler> = {
    "GET /api/account/settings": () => json(200, noAccountSettings),
    "PATCH /api/account/settings": () => json(200, noAccountSettings),
    ...given,
  };
  const fetch = vi.fn(async (request: Request) => {
    const key = `${request.method} ${new URL(request.url).pathname}`;
    const prefix = Object.keys(handlers)
      .filter((k) => k.endsWith("*") && key.startsWith(k.slice(0, -1)))
      .sort((a, b) => b.length - a.length)[0];
    const handler = handlers[key] ?? (prefix && handlers[prefix]);
    if (!handler) throw new Error(`Unexpected request: ${key}`);
    return handler(request);
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const noContent = () => new Response(null, { status: 204 });

export const user = { id: "u1", username: "ada", display: "Ada", role: "user" };
