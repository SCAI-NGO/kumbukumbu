// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { describe, expect, it } from "vitest";
import { argsOfSearch, callArgs, defaultTexts, missingParam, searchOfArgs, widgetOf } from "./params";

const p = (over: Partial<QueryParam> & { name: string }): QueryParam => ({ type: "text", required: false, default: null, options: [], min: null, max: null, description: null, ...over });

describe("widgetOf", () => {
  it("picks the widget by type and options (G6)", () => {
    expect(widgetOf(p({ name: "n", type: "number" }))).toBe("number");
    expect(widgetOf(p({ name: "s", options: ["active", "waiting", "paused", "done"] }))).toBe("segmented");
    expect(widgetOf(p({ name: "s", options: ["a", "b", "c", "d", "e"] }))).toBe("select");
    expect(widgetOf(p({ name: "s", options: ["a much longer option", "b"] }))).toBe("select");
    expect(widgetOf(p({ name: "c", type: "checkbox" }))).toBe("switch");
    expect(widgetOf(p({ name: "d", type: "date" }))).toBe("date");
    expect(widgetOf(p({ name: "d", type: "datetime" }))).toBe("datetime");
    expect(widgetOf(p({ name: "m", type: "multitext" }))).toBe("chips");
    expect(widgetOf(p({ name: "m", type: "multitext", options: ["a", "b"] }))).toBe("chip-choice");
    expect(widgetOf(p({ name: "t" }))).toBe("text");
  });
});

describe("the address (G5)", () => {
  const params = [p({ name: "month", type: "number", required: true }), p({ name: "status", default: { kind: "text", text: "active" } }), p({ name: "tag", type: "multitext" })];

  it("reads the arguments and names what the query doesn't take", () => {
    const { args, ignored } = argsOfSearch(params, new URLSearchParams("month=12&tag=a&tag=b&colour=blue&beside=Work/b.md"));
    expect(args).toEqual({ month: ["12"], tag: ["a", "b"] });
    expect(ignored).toEqual(["colour=blue"]);
  });

  it("writes only what differs from the defaults, keeping the app's own keys", () => {
    const next = searchOfArgs(params, { month: ["12"], status: ["active"], tag: ["a", ""] }, new URLSearchParams("beside=Work/b.md&colour=blue"));
    expect(next.toString()).toBe("beside=Work%2Fb.md&month=12&tag=a");
  });

  it("sends the given values only", () => {
    expect(callArgs({ month: ["12"], status: [], tag: ["a", "b"], x: [""] })).toEqual({ month: "12", tag: ["a", "b"] });
  });

  it("finds a required parameter without a value", () => {
    expect(missingParam(params, {})).toBe("month");
    expect(missingParam(params, { month: ["12"] })).toBeNull();
  });

  it("writes a default as the texts a call gives", () => {
    expect(defaultTexts(p({ name: "d", default: { kind: "date", moment: "2026-12-01T00:00:00", hasTime: false } }))).toEqual(["2026-12-01"]);
    expect(defaultTexts(p({ name: "b", default: { kind: "boolean", boolean: false } }))).toEqual(["false"]);
  });
});
