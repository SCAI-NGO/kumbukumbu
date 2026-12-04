// SPDX-License-Identifier: AGPL-3.0-or-later
import { DEFAULT_CHOICE, mirrors, type OfflineChoice } from "eidolon-core/store/choice";
import type { SealedMirror } from "eidolon-core/store/mirror";
import { describe, expect, test } from "vitest";
import { keepNewVaults, keepVault, onDevice, onDeviceText } from "./onDevice";

const entry = (path: string, here = true) => ({ path, remote: "r1", local: here ? "l1" : undefined });

/** An open copy that keeps the vaults `choice` names and holds `held`, each with its entries. */
function mirror(choice: Partial<OfflineChoice>, held: Record<string, ReturnType<typeof entry>[]>, locked = false) {
  return {
    locked,
    choice: { ...DEFAULT_CHOICE, ...choice },
    vault: (id: string) => (held[id] ? { list: () => held[id] } : undefined),
  } as unknown as SealedMirror;
}

describe("how much of a vault is on this device (UX package spec §11.4)", () => {
  test("a vault this device doesn't keep, or no copy at all, is online only", () => {
    expect(onDevice(null, { id: "v", notes: 3 })).toEqual({ kept: false });
    expect(onDevice(mirror({ all: false, vaults: ["w"] }, {}), { id: "v", notes: 3 })).toEqual({ kept: false });
    expect(onDevice(mirror({ all: true }, {}, true), { id: "v", notes: 3 })).toEqual({ kept: false });
    expect(onDeviceText({ kept: false })).toBe("Online only");
  });

  test("counts its notes here, without attachments and folder markers", () => {
    const m = mirror({ all: true }, { v: [entry("a.md"), entry("b.md", false), entry("c.md"), entry("pic.png"), entry("Folder/.vaultkeep")] });
    expect(onDevice(m, { id: "v", notes: 3 })).toEqual({ kept: true, here: 2, total: 3 });
    expect(onDeviceText({ kept: true, here: 2, total: 3 })).toBe("2 of 3");
  });

  test("all of them, once every note is here", () => {
    const m = mirror({ all: false, vaults: ["v"] }, { v: [entry("a.md"), entry("b.md")] });
    expect(onDeviceText(onDevice(m, { id: "v", notes: 2 }))).toBe("All");
  });

  test("with Keep new vaults on, a vault not kept is left out by name; the switch stays on", () => {
    const all = { ...DEFAULT_CHOICE, all: true };
    const most = keepVault(all, "w", false);
    expect(most).toMatchObject({ all: true, except: ["w"] });
    expect(keepVault(most, "w", true)).toMatchObject({ all: true, except: [] });
  });

  test("with Keep new vaults off, the vaults kept are named one by one", () => {
    expect(keepVault({ ...DEFAULT_CHOICE, all: false, vaults: ["v"] }, "w", true)).toMatchObject({ all: false, vaults: ["v", "w"] });
    expect(keepVault({ ...DEFAULT_CHOICE, all: false, vaults: ["v"] }, "v", true)).toMatchObject({ vaults: ["v"] });
    expect(keepVault({ ...DEFAULT_CHOICE, all: false, vaults: ["v", "w"] }, "v", false)).toMatchObject({ all: false, vaults: ["w"] });
  });

  test("switching Keep new vaults changes no vault there is: only those to come", () => {
    const on = keepNewVaults({ ...DEFAULT_CHOICE, all: false, vaults: ["v"] }, ["v", "w"], true);
    expect(on).toMatchObject({ all: true, vaults: [], except: ["w"] });
    for (const id of ["v", "w"]) expect(mirrors(on, id)).toBe(id === "v");
    expect(mirrors(on, "new")).toBe(true);
    const off = keepNewVaults(on, ["v", "w"], false);
    expect(off).toMatchObject({ all: false, vaults: ["v"], except: [] });
    expect(mirrors(off, "new")).toBe(false);
  });

  test("a vault chosen but not held yet: none of the list's notes are here", () => {
    expect(onDevice(mirror({ all: true }, {}), { id: "v", notes: 4 })).toEqual({ kept: true, here: 0, total: 4 });
  });
});
