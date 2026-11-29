// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { queryCommand } from "./command";

describe("queryCommand", () => {
  it("writes the agents' command for the call (G8)", () => {
    expect(queryCommand("/Work/Queries/Due in a month.md", { month: "12", owner: "ravi" })).toBe('query execute "Queries/Due in a month" --param month=12 --param owner=ravi');
  });
  it("quotes values with spaces, repeats a list and names the view", () => {
    expect(queryCommand("/Work/Q.md", { owner: "Ada Byrne", tag: ["a", "b"] }, "By owner")).toBe('query execute "Q" --view "By owner" --param "owner=Ada Byrne" --param tag=a --param tag=b');
  });
});
