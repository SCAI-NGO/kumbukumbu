// SPDX-License-Identifier: AGPL-3.0-or-later
import type { QueryParam } from "eidolon-core/query/query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import QueryInfo from "./QueryInfo";

afterEach(cleanup);

const params: QueryParam[] = [
  { name: "month", type: "number", required: true, default: null, options: [], min: 1, max: 12, description: "The month, 1 to 12." },
  { name: "status", type: "text", required: false, default: { kind: "text", text: "active" }, options: ["active", "done"], min: null, max: null, description: null },
];

describe("QueryInfo", () => {
  it("says how many parameters, and opens the schema in words with Edit in Write", async () => {
    const onEdit = vi.fn();
    render(<QueryInfo params={params} usedIn={3} onEdit={onEdit} />);
    const button = screen.getByRole("button", { name: "Query · 2 parameters" });
    await userEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const region = screen.getByRole("region", { name: "Query parameters" });
    expect(region).toHaveTextContent("monthnumber · requiredThe month, 1 to 12.");
    expect(region).toHaveTextContent("statustext · default active · one of active, done");
    expect(region).toHaveTextContent("Used in 3 notes");
    await userEvent.click(screen.getByRole("button", { name: "Edit in Write" }));
    expect(onEdit).toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("offers Edit query… beside Edit in Write, and neither where the note can't be written", async () => {
    const onEditQuery = vi.fn();
    render(<QueryInfo params={params} onEdit={vi.fn()} onEditQuery={onEditQuery} />);
    await userEvent.click(screen.getByRole("button", { name: "Query · 2 parameters" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit query…" }));
    expect(onEditQuery).toHaveBeenCalled();
    cleanup();
    render(<QueryInfo params={params} />);
    await userEvent.click(screen.getByRole("button", { name: "Query · 2 parameters" }));
    expect(screen.queryByRole("button", { name: "Edit in Write" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit query…" })).not.toBeInTheDocument();
  });

  it("is a plain Query chip on a phone", () => {
    render(<QueryInfo params={params} compact onEdit={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Query" })).toBeInTheDocument();
  });
});
