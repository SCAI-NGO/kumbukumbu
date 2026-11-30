// SPDX-License-Identifier: AGPL-3.0-or-later
// The app's router lets go of what it read of the notes when the copy, the session or the discreet mode ends (S8-17, L8-35).
import { QueryClient } from "@tanstack/react-query";
import type { CopyHeader, SealedMirror } from "eidolon-core/store/mirror";
import { afterEach, describe, expect, test, vi } from "vitest";
import { useDiscreet } from "../discreet/state";
import { useOfflineCopy } from "../offline/copy";
import { useOfflineMode } from "../offline/mode";
import { useSession } from "../state/session";
import { user } from "../test/app";
import { createAppRouter } from "./appRouter";

const forgotten = vi.hoisted(() => ({ count: 0 }));
vi.mock("eidolon-core/query/tags", async (original) => ({
  ...(await original<typeof import("eidolon-core/query/tags")>()),
  forgetNotesRead: () => void forgotten.count++,
}));

afterEach(() => {
  useOfflineCopy.getState().clear();
  useSession.getState().reset();
  useDiscreet.getState().reset();
  forgotten.count = 0;
});

describe("what the tab read of the notes", () => {
  test("goes when the copy locks, and the queried vaults' feeds with it", () => {
    const mirror = { locked: false } as SealedMirror;
    useOfflineCopy.getState().set({} as CopyHeader, mirror);
    const router = createAppRouter(new QueryClient());
    const prune = vi.spyOn(router, "prune");

    useOfflineCopy.getState().set({} as CopyHeader, null);

    expect(prune).toHaveBeenCalledTimes(1);
    expect(forgotten.count).toBeGreaterThan(0);
  });

  test("the feed of a vault purged from the copy goes", () => {
    const router = createAppRouter(new QueryClient());
    const prune = vi.spyOn(router, "prune");

    useOfflineMode.setState({ purged: { lost: 0 } });

    expect(prune).toHaveBeenCalledTimes(1);
  });

  test("goes when the session ends, and when the discreet vaults are hidden again", () => {
    createAppRouter(new QueryClient());
    useSession.getState().signedIn({ user, previousSignInAt: null });
    useSession.getState().signOut();
    expect(forgotten.count).toBeGreaterThan(0);

    forgotten.count = 0;
    useDiscreet.setState({ revealed: true });
    expect(forgotten.count).toBe(0);
    useDiscreet.setState({ revealed: false });
    expect(forgotten.count).toBeGreaterThan(0);
  });
});
