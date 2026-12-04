// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { findRows, settingsRow, stackOf, titleRank } from "./levels";
import type { Row } from "./rows";

const row = (name: string, place = "Work"): Row => ({ key: name, group: "Notes", name, place, run: { to: "/" } });

describe("the palette's levels", () => {
  it("stacks the note below its vault, below the top", () => {
    expect(stackOf({ kind: "note", path: "/Work/Plans/plan.md" })).toEqual([{ kind: "top" }, { kind: "vault", vault: "Work" }, { kind: "note", path: "/Work/Plans/plan.md" }]);
    expect(stackOf({ kind: "settings" })).toEqual([{ kind: "top" }, { kind: "settings" }]);
    expect(stackOf({ kind: "top" })).toEqual([{ kind: "top" }]);
  });

  it("names a settings page with its section", () => {
    expect(settingsRow(row("API keys", "Settings / Access"))).toMatchObject({ name: "Access › API keys", place: "Settings" });
    expect(settingsRow(row("Appearance", "Settings"))).toMatchObject({ name: "Appearance", place: "Settings" });
  });
});

describe("the title search (spec §9.4)", () => {
  it("ranks a title starting with the query, then a word of it, then one holding it; ignores case", () => {
    const rank = titleRank("IDEA");
    expect([rank("Ideas"), rank("My idea"), rank("Bigideas"), rank("Plan")]).toEqual([0, 1, 2, null]);
  });

  it("searches titles, not places", () => {
    expect(findRows([row("inbox", "Shared"), row("Share Work…")], "share").map((r) => r.name)).toEqual(["Share Work…"]);
  });

  it("orders by rank, then by name", () => {
    expect(findRows([row("Zeta plan"), row("Replan"), row("Plan b"), row("Plan a")], "plan").map((r) => r.name)).toEqual(["Plan a", "Plan b", "Zeta plan", "Replan"]);
  });
});
