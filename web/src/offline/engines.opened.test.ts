// SPDX-License-Identifier: AGPL-3.0-or-later
// An attachment opened before this tab's copy is open again (just after a load, the copy waiting for Kumbu²'s answer)
// is still kept: the open waits for the engines (design §6).
import type { SealedMirror } from "eidolon-core/store/mirror";
import { afterEach, expect, test, vi } from "vitest";
import { useOfflineCopy } from "./copy";

const opened = vi.fn((_vault: string, _path: string) => Promise.resolve());
vi.mock("eidolon-core/store/engines", () => ({
  MirrorEngines: class {
    start = () => Promise.resolve();
    stop = () => Promise.resolve();
    opened = opened;
  },
}));

const { openedOnline, runEngines } = await import("./engines");

const header = {} as Parameters<ReturnType<typeof useOfflineCopy.getState>["set"]>[0];
const mirror = { locked: false } as SealedMirror;

afterEach(() => {
  useOfflineCopy.getState().clear();
  opened.mockClear();
});

test("an attachment opened while the copy is still shut is kept once its engines run", () => {
  const stop = runEngines();
  // After a load the device knows only that it keeps a copy; its header comes as the copy opens.
  useOfflineCopy.setState({ stored: true });
  openedOnline("v-work", "big.png");
  expect(opened).not.toHaveBeenCalled();

  useOfflineCopy.getState().set(header, mirror);
  expect(opened).toHaveBeenCalledWith("v-work", "big.png");

  // Once only: the next copy opened in this tab doesn't take it again.
  useOfflineCopy.getState().clear();
  useOfflineCopy.getState().set(header, { locked: false } as SealedMirror);
  expect(opened).toHaveBeenCalledTimes(1);
  stop();
});

test("without a copy on this device an opened attachment is kept nowhere, not even later", () => {
  const stop = runEngines();
  openedOnline("v-work", "big.png");
  useOfflineCopy.getState().set(header, mirror);
  expect(opened).not.toHaveBeenCalled();
  stop();
});
