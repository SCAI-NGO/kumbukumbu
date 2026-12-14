// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi, json } from "../test/app";
import { indexingPollEvery, useDriveSettings } from "./drives";

const view = (indexing: { done: number; total: number } | null) => ({
  address: "https://cloud.example.org/remote.php/dav/files/ada/",
  username: "ada",
  passwordEnd: null,
  picks: ["/Writing"],
  indexed: 312,
  indexBytes: 0,
  status: "ok",
  signedInWithNextcloud: false,
  missing: [],
  indexing,
});

/** Her drive answering each ask with the next of `answers` (the last one again once they run out). */
function setup(answers: (() => Response)[]) {
  let asked = 0;
  fakeApi({ "GET /api/drives/Home/settings": () => answers[Math.min(asked++, answers.length - 1)]() });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  // Both read in the render, so a change of either renders the hook again (TanStack Query tracks what is read).
  const hook = renderHook(
    () => {
      const { data, isError } = useDriveSettings("Home");
      return { data, isError };
    },
    { wrapper },
  );
  return { ...hook, asked: () => asked };
}

const later = async () => {
  await act(() => vi.advanceTimersByTimeAsync(indexingPollEvery));
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a drive's settings while its index is built (WebDAV drives design §5)", () => {
  it("are asked again while indexing, and no more once it is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, asked } = setup([() => json(200, view({ done: 312, total: 1204 })), () => json(200, view({ done: 400, total: 1204 })), () => json(200, view(null))]);
    await waitFor(() => expect(result.current.data?.indexing?.done).toBe(312));
    await later();
    await waitFor(() => expect(result.current.data?.indexing?.done).toBe(400));
    await later();
    await waitFor(() => expect(result.current.data?.indexing).toBeNull());
    const after = asked();
    await later();
    await later();
    expect(asked()).toBe(after);
  });

  it("are asked no more after a failed ask, while the last answer still says indexing", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, asked } = setup([() => json(200, view({ done: 312, total: 1204 })), () => json(502, { error: "Home Nextcloud can't be reached right now.", code: "unreachable" })]);
    await waitFor(() => expect(result.current.data?.indexing?.done).toBe(312));
    await later();
    await waitFor(() => expect(result.current.isError).toBe(true));
    const after = asked();
    await later();
    await later();
    expect(asked()).toBe(after);
  });
});
