// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Cell } from "../contract";
import { fakeApi, json } from "../../test/app";
import EditableCell from "./EditableCell";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SHED = "/Work/Projects/Shed.md";
const note = (content: string, version = "v1") => ({ path: SHED, content, version, lastWriter: "ada", lastWriteAt: "2026-11-29T09:00:00Z" });
const ACTIVE = "---\nstatus: active # by hand\ndone: false\ndue: 2026-12-14\n---\n# Shed\n";

/** The note as the server has it, and every text a save sent. */
function server(content = ACTIVE, answer?: (sent: { content: string; version: string }) => Response) {
  const saves: { content: string; version: string }[] = [];
  let stored = note(content);
  const fetch = fakeApi({
    [`GET /api/notes${SHED}`]: () => json(200, stored),
    [`PUT /api/notes${SHED}`]: async (request) => {
      const sent = (await request.json()) as { content: string; version: string };
      saves.push(sent);
      if (answer) return answer(sent);
      stored = note(sent.content, `v${saves.length + 1}`);
      return json(200, stored);
    },
  });
  return { saves, fetch, change: (text: string) => (stored = note(text, "v9")) };
}

function show(cell: Cell, property: string, declared: "date" | null = null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <EditableCell path={SHED} property={property} cell={cell} declared={declared} types={new Map([["due", "date"]])} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe("editing a value from the table", () => {
  it("edits inline and saves the one value through the note's save, on the version just read", async () => {
    const { saves } = server();
    const u = userEvent.setup();
    show({ t: "text", v: "active" }, "status");
    await u.click(screen.getByRole("button", { name: "Edit status: active" }));
    const field = screen.getByRole("textbox", { name: "status" });
    expect(field).toHaveFocus();
    await u.clear(field);
    await u.type(field, "waiting{Enter}");
    expect(await screen.findByRole("button", { name: "Edit status: waiting" })).toHaveFocus();
    expect(saves).toEqual([{ content: ACTIVE.replace("status: active", "status: waiting"), version: "v1" }]);
  });

  it("Esc leaves the value as it was and writes nothing", async () => {
    const { fetch } = server();
    const u = userEvent.setup();
    show({ t: "text", v: "active" }, "status");
    await u.click(screen.getByRole("button", { name: "Edit status: active" }));
    await u.type(screen.getByRole("textbox", { name: "status" }), "x{Escape}");
    expect(screen.getByRole("button", { name: "Edit status: active" })).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("an unchanged field writes nothing", async () => {
    const { fetch } = server();
    const u = userEvent.setup();
    show({ t: "text", v: "active" }, "status");
    await u.click(screen.getByRole("button", { name: "Edit status: active" }));
    await u.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Edit status: active" })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a number field refuses what isn't a number, with the sentence linked", async () => {
    const { fetch } = server("---\nhours: 3\n---\n");
    const u = userEvent.setup();
    show({ t: "number", v: 3 }, "hours");
    await u.click(screen.getByRole("button", { name: "Edit hours: 3" }));
    const field = screen.getByRole("textbox", { name: "hours" });
    await u.clear(field);
    await u.type(field, "lots{Enter}");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Write a number, like 12 or 4.5.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("a checkbox is a real one, ticked in one go (V3)", async () => {
    const { saves } = server();
    const u = userEvent.setup();
    show({ t: "checkbox", v: false }, "done");
    const box = screen.getByRole("checkbox", { name: "done" });
    await u.click(box);
    expect(await screen.findByRole("checkbox", { name: "done", checked: true })).toBeInTheDocument();
    expect(saves[0]!.content).toBe(ACTIVE.replace("done: false", "done: true"));
  });

  it("names the note and both changes when it changed since the table ran (V6); Keep mine writes on the newer version", async () => {
    const { saves, change } = server();
    change(ACTIVE.replace("status: active", "status: waiting"));
    const u = userEvent.setup();
    show({ t: "checkbox", v: false }, "done");
    // The table showed done unticked; someone changed status meanwhile, which isn't this cell's value: no prompt.
    await u.click(screen.getByRole("checkbox", { name: "done" }));
    expect(await screen.findByRole("checkbox", { name: "done", checked: true })).toBeInTheDocument();
    expect(saves).toHaveLength(1);
    expect(saves[0]!.version).toBe("v9");

    cleanup();
    change(ACTIVE.replace("status: active", "status: waiting"));
    show({ t: "text", v: "active" }, "status");
    await u.click(screen.getByRole("button", { name: "Edit status: active" }));
    const field = screen.getByRole("textbox", { name: "status" });
    await u.clear(field);
    await u.type(field, "done{Enter}");
    const prompt = await screen.findByRole("alert");
    expect(prompt).toHaveTextContent("Shed changed since this table ran: someone set its status to 'waiting'. Your change: set status to 'done'.");
    expect(screen.getByRole("button", { name: "Keep mine" })).toHaveFocus();
    await u.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(await screen.findByRole("button", { name: "Edit status: done" })).toBeInTheDocument();
    expect(saves.at(-1)).toEqual({ content: ACTIVE.replace("status: active", "status: done"), version: "v9" });
  });

  it("Take theirs shows the newer value and writes nothing", async () => {
    const { saves, change } = server();
    change(ACTIVE.replace("done: false", "done: true"));
    const u = userEvent.setup();
    show({ t: "checkbox", v: false }, "done");
    await u.click(screen.getByRole("checkbox", { name: "done" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Shed changed since this table ran: someone ticked done. Your change: ticked done.");
    await u.click(screen.getByRole("button", { name: "Take theirs" }));
    expect(screen.getByRole("checkbox", { name: "done", checked: true })).toHaveFocus();
    expect(saves).toEqual([]);
  });

  it("a conflict on the save itself asks the same", async () => {
    const theirs = ACTIVE.replace("status: active", "status: waiting");
    server(ACTIVE, () => json(409, { error: "changed", current: note(theirs, "v5") }));
    const u = userEvent.setup();
    show({ t: "text", v: "active" }, "status");
    await u.click(screen.getByRole("button", { name: "Edit status: active" }));
    const field = screen.getByRole("textbox", { name: "status" });
    await u.clear(field);
    await u.type(field, "done{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("someone set its status to 'waiting'");
  });

  it("says why when the frontmatter can't be written surgically", async () => {
    const { fetch } = server("---\nstatus: &s active\nother: *s\n---\n");
    const u = userEvent.setup();
    show({ t: "text", v: "active" }, "other");
    await u.click(screen.getByRole("button", { name: "Edit other: active" }));
    const field = screen.getByRole("textbox", { name: "other" });
    await u.clear(field);
    await u.type(field, "x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/^Can't change other here/);
    expect(fetch.mock.calls.map(([r]) => (r as Request).method)).toEqual(["GET"]);
  });

  it("an empty value is edited as the vault declares it", async () => {
    server("---\ndue:\n---\n");
    const u = userEvent.setup();
    show({ t: "null" }, "due", "date");
    await u.click(screen.getByRole("button", { name: "Edit due: empty" }));
    expect(document.querySelector("input[type=date]")).toHaveFocus();
  });
});
