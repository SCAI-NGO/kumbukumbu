// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import type { Value } from "eidolon-core/query/value";
import { describe, expect, it } from "vitest";
import { embedArgs } from "./embedArgs";

const p = (over: Partial<QueryParam> & { name: string }): QueryParam => ({ type: "text", required: false, default: null, options: [], min: null, max: null, description: null, ...over });
const PARAMS = [
  p({ name: "month", type: "number", required: true }),
  p({ name: "status", options: ["active", "waiting", "paused", "done"], default: { kind: "text", text: "active" } }),
  p({ name: "overdue", type: "checkbox" }),
];
const own = (entries: [string, Value][]) => new Map(entries);

describe("embedArgs", () => {
  it("binds by name from the note, names each source and leaves out what has no value (E2)", () => {
    const { line, args, problem } = embedArgs(PARAMS, own([["month", { kind: "number", number: 12 }], ["title", { kind: "text", text: "x" }]]));
    expect(line).toEqual([
      { name: "month", value: "12", source: "this note" },
      { name: "status", value: "active", source: "default" },
    ]);
    expect(args).toEqual({ month: ["12"] });
    expect(problem).toBeNull();
  });

  it("asks for a required parameter the note hasn't (E3)", () => {
    expect(embedArgs(PARAMS, own([])).problem).toEqual({ kind: "missing", param: "month" });
    expect(embedArgs(PARAMS, own([["month", { kind: "null" }]])).problem).toEqual({ kind: "empty", param: "month" });
  });

  it("names a wrong value and where it came from (E4)", () => {
    const { problem } = embedArgs(PARAMS, own([["month", { kind: "number", number: 12 }], ["status", { kind: "text", text: "draft" }]]));
    expect(problem).toEqual({ kind: "wrong", param: "status", value: "draft", allowed: ["active", "waiting", "paused", "done"], type: "text" });
  });
});
