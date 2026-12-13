// SPDX-License-Identifier: AGPL-3.0-or-later
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Pencil } from "lucide-react";
import { MemoryRouter } from "react-router-dom";
import ListView from "./ListView";
import type { DataItem } from "./items";

const item = (id: string, more: Partial<DataItem> = {}): DataItem => ({ id, title: id, ...more });
const rows = () => screen.queryAllByRole("listitem").map((r) => r.getAttribute("aria-label"));

describe("ListView", () => {
  it("shows the title, the count and the page's action, and a search named for the things", () => {
    render(<ListView title="Users" things="users" items={[item("ada"), item("bob")]} empty="No users yet." action={<button type="button">Invite…</button>} />);
    expect(screen.getByRole("heading", { name: "Users 2" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invite…" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search users" })).toHaveAttribute("placeholder", "Search users");
  });

  it("puts a toolbar in the header's place, for a page that names and counts the list already", () => {
    render(<ListView title="API keys" things="API keys" items={[item("ada")]} empty="" toolbar={<button type="button">New key</button>} />);
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "API keys" })).toContainElement(screen.getByRole("button", { name: "New key" }));
    expect(screen.getByRole("searchbox", { name: "Search API keys" })).toBeInTheDocument();
  });

  it("wraps a row's meta line rather than cutting it, so a reconnect's reason stays whole", () => {
    render(<ListView title="Apps" things="apps" items={[item("Claude", { meta: "A vault was re-encrypted; use Reconnect in the app · Created 7 Dec 2026" })]} empty="" />);
    const meta = screen.getByText("A vault was re-encrypted; use Reconnect in the app · Created 7 Dec 2026");
    expect(meta).not.toHaveClass("truncate");
    expect(meta).toHaveClass("break-words");
  });

  it("puts a row's badge and status pill under its text, and keeps its control at the row's end", () => {
    const control = <button type="button">Role</button>;
    render(
      <ListView title="Apps" things="apps" items={[item("Claude", { meta: "Created 1 Oct 2026", badge: <span>claude.ai</span>, status: { label: "Reconnect needed", tone: "warn" }, control })]} empty="" />,
    );
    const text = screen.getByText("Created 1 Oct 2026").parentElement!;
    expect(text).toContainElement(screen.getByText("claude.ai"));
    expect(text).toContainElement(screen.getByText("Reconnect needed"));
    expect(text).not.toContainElement(screen.getByRole("button", { name: "Role" }));
  });

  it("shows a row's detail under its title, and gives the row the anchor a link lands on", () => {
    render(<ListView title="Keys" things="keys" items={[item("Laptop", { detail: "Work: Write", meta: "Created 1 Oct 2026", anchor: "key-k1" })]} empty="" />);
    const row = screen.getByRole("listitem", { name: "Laptop" });
    expect(row).toHaveAttribute("id", "key-k1");
    expect(within(row).getByText("Work: Write")).toBeInTheDocument();
    expect(row).toHaveTextContent(/^LaptopWork: WriteCreated 1 Oct 2026$/);
  });

  it("searches the titles first and says when nothing matches", async () => {
    render(<ListView title="Sites" things="sites" items={[item("example.com", { meta: "used 3 times" }), item("api.test", { meta: "example" })]} empty="No sites yet." />);
    await userEvent.type(screen.getByRole("searchbox"), "exam");
    expect(rows()).toEqual(["example.com", "api.test"]);
    await userEvent.type(screen.getByRole("searchbox"), "zz");
    expect(screen.getByText("No sites match “examzz”.")).toBeInTheDocument();
  });

  it("says what would appear here when empty", () => {
    render(<ListView title="Sites" things="sites" items={[]} empty="Sites your agents may fetch from appear here." />);
    expect(screen.getByText("Sites your agents may fetch from appear here.")).toBeInTheDocument();
  });

  it("focuses the search on /, but not while typing elsewhere", async () => {
    render(
      <>
        <input aria-label="Elsewhere" />
        <ListView title="Users" things="users" items={[item("ada")]} empty="" />
      </>,
    );
    await userEvent.keyboard("/");
    expect(screen.getByRole("searchbox")).toHaveFocus();
    await userEvent.click(screen.getByRole("textbox", { name: "Elsewhere" }));
    await userEvent.keyboard("/");
    expect(screen.getByRole("textbox", { name: "Elsewhere" })).toHaveValue("/");
  });

  it("offers tag chips only when items have tags, combined with OR, and no chip with 0", async () => {
    const { rerender } = render(<ListView title="Notes" things="notes" items={[item("a"), item("b")]} empty="" />);
    expect(screen.queryByRole("group", { name: "Filters" })).not.toBeInTheDocument();
    rerender(<ListView title="Notes" things="notes" items={[item("a", { tags: ["x"] }), item("b", { tags: ["y"] }), item("c")]} empty="" />);
    const filters = screen.getByRole("group", { name: "Filters" });
    await userEvent.click(within(filters).getByRole("button", { name: "#x 1" }));
    expect(rows()).toEqual(["a"]);
    await userEvent.click(within(filters).getByRole("button", { name: "#y 1" }));
    expect(rows()).toEqual(["a", "b"]);
    await userEvent.type(screen.getByRole("searchbox"), "a");
    expect(within(filters).queryByRole("button", { name: /#y/ })).not.toBeInTheDocument();
  });

  it("offers a status chip only where it leaves something out", () => {
    const changed = { label: "Changed", tone: "warn" as const };
    const { rerender } = render(<ListView title="P" things="pages" items={[item("a", { status: changed })]} empty="" />);
    expect(screen.queryByRole("button", { name: "Changed 1" })).not.toBeInTheDocument();
    rerender(<ListView title="P" things="pages" items={[item("a", { status: changed }), item("b")]} empty="" />);
    expect(screen.getByRole("button", { name: "Changed 1" })).toHaveAttribute("aria-pressed", "false");
  });

  it("shows sections, what needs doing first, and the archived collapsed at the end", async () => {
    const items = [
      item("plan", { group: "Work", primaryAction: { label: "Copy link", onSelect: () => {} } }),
      item("draft", { group: "Work", status: { label: "Changed", tone: "warn" }, primaryAction: { label: "Update copy", onSelect: () => {}, now: true } }),
      item("old", { archived: true }),
    ];
    render(<ListView title="Published" things="pages" items={items} empty="" history={(a) => `${a.length} unpublished`} />);
    expect(within(screen.getByRole("group", { name: "Work" })).getByRole("heading", { name: "Work" })).toBeInTheDocument();
    expect(rows()).toEqual(["draft", "plan"]);
    await userEvent.click(screen.getByRole("button", { name: "1 unpublished ›" }));
    expect(rows()).toEqual(["draft", "plan", "old"]);
  });

  it("pages above the page size", async () => {
    const items = Array.from({ length: 7 }, (_, i) => item(`n${i}`));
    render(<ListView title="N" things="notes" items={items} empty="" pageSize={3} />);
    expect(screen.getByText("1–3 of 7")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("7–7 of 7")).toBeInTheDocument();
    expect(rows()).toEqual(["n6"]);
  });

  it("moves through the rows with the arrows, runs the primary action on Enter and opens ⋯ on Shift+F10", async () => {
    const copy = vi.fn();
    const items = [
      item("a", { primaryAction: { label: "Copy link", onSelect: copy } }),
      item("b", { actions: [{ label: "Rename…", icon: Pencil, onSelect: () => {} }] }),
    ];
    render(<ListView title="L" things="links" items={items} empty="" />);
    await userEvent.click(screen.getByRole("searchbox"));
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("listitem", { name: "a" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(copy).toHaveBeenCalledOnce();
    await userEvent.keyboard("{ArrowDown}{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menuitem", { name: "Rename…" })).toBeInTheDocument();
  });

  it("confirms a removal inline with its consequence", async () => {
    const run = vi.fn();
    render(<ListView title="Sites" things="sites" items={[item("example.com", { removal: { label: "Remove example.com", consequence: "Agents can no longer fetch from it.", run } })]} empty="" />);
    await userEvent.click(screen.getByRole("button", { name: "Remove example.com" }));
    const confirm = screen.getByRole("group", { name: "Remove example.com?" });
    expect(within(confirm).getByText("Agents can no longer fetch from it.")).toBeInTheDocument();
    expect(within(confirm).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(confirm).getByRole("button", { name: "Remove example.com" }));
    expect(run).toHaveBeenCalledOnce();
  });

  it("gives focus back to the remove icon when the removal is cancelled", async () => {
    render(<ListView title="Sites" things="sites" items={[item("example.com", { removal: { label: "Remove example.com", consequence: "Gone.", run: () => {} } })]} empty="" />);
    await userEvent.click(screen.getByRole("button", { name: "Remove example.com" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Remove example.com" })).toHaveFocus();
  });

  describe("the table variant", () => {
    const items = [item("ada", { sortKeys: { vaults: 3 } }), item("bob", { sortKeys: { vaults: 12 } }), item("cy", { sortKeys: { vaults: 1 } })];
    const columns = [
      { key: "user", label: "User", render: (i: DataItem) => i.title, sortable: true },
      { key: "vaults", label: "Vaults", render: (i: DataItem) => String(i.sortKeys?.vaults), sortable: true },
    ];
    const names = () => screen.getAllByRole("row").slice(1).map((r) => r.getAttribute("aria-label"));

    it("sorts by a header, reverses on a second click and tells the direction", async () => {
      render(<ListView title="Users" things="users" items={items} empty="" columns={columns} />);
      const header = screen.getByRole("columnheader", { name: "Vaults" });
      expect(header).toHaveAttribute("aria-sort", "none");
      await userEvent.click(within(header).getByRole("button"));
      expect(header).toHaveAttribute("aria-sort", "ascending");
      expect(names()).toEqual(["cy", "ada", "bob"]);
      await userEvent.click(within(header).getByRole("button"));
      expect(header).toHaveAttribute("aria-sort", "descending");
      expect(names()).toEqual(["bob", "ada", "cy"]);
    });

    it("searches as the list does", async () => {
      render(<ListView title="Users" things="users" items={items} empty="" columns={columns} />);
      await userEvent.type(screen.getByRole("searchbox"), "bo");
      expect(names()).toEqual(["bob"]);
    });

    it("opens a row on a click or Enter where it has a page of its own; its buttons keep their own click", async () => {
      const onOpen = vi.fn();
      const onSelect = vi.fn();
      const withAction = items.map((i) => (i.id === "bob" ? { ...i, primaryAction: { label: "Open", onSelect } } : i));
      render(<ListView title="Users" things="users" items={withAction} empty="" columns={columns} onOpen={onOpen} />);
      await userEvent.click(within(screen.getByRole("row", { name: "ada" })).getByText("3"));
      expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: "ada" }));
      const bob = screen.getByRole("row", { name: "bob" });
      await userEvent.click(within(bob).getByRole("button", { name: "Open" }));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onOpen).toHaveBeenCalledTimes(1);
      bob.focus();
      await userEvent.keyboard("{Enter}");
      expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ id: "bob" }));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });
  });

  it("puts a row's lead before its title, and a title with a link wraps by words instead of being cut", () => {
    render(
      <MemoryRouter>
        <ListView title="On" things="entries" items={[item("A long title", { lead: <span>14:00</span>, href: { to: "/notes/Work/A.md" } }), item("Plain")]} empty="" />
      </MemoryRouter>,
    );
    const row = screen.getByRole("listitem", { name: "A long title" });
    expect(row).toHaveTextContent(/^14:00A long title$/);
    const link = within(row).getByRole("link", { name: "A long title" });
    expect(link).toHaveAttribute("href", "/notes/Work/A.md");
    expect(link).toHaveClass("min-w-0", "break-words");
    expect(link).not.toHaveClass("truncate");
    expect(within(screen.getByRole("listitem", { name: "Plain" })).getByText("Plain")).toHaveClass("truncate");
  });

  it("heads a section as the caller says, and labels the tag chips as it says", async () => {
    render(
      <ListView
        title="Callouts"
        things="callouts"
        items={[item("a", { group: "Overdue", tags: ["Question"] }), item("b", { group: "Today", tags: ["Warning"] })]}
        empty=""
        groupHeading={(group) => (group === "Overdue" ? <span className="text-danger">{group}</span> : group)}
        tagLabel={(tag) => `• ${tag}`}
      />,
    );
    expect(screen.getByRole("heading", { level: 3, name: "Overdue" }).firstElementChild).toHaveClass("text-danger");
    expect(screen.getByRole("heading", { level: 3, name: "Today" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "• Question 1" }));
    expect(rows()).toEqual(["a"]);
    expect(screen.queryByRole("button", { name: /#/ })).not.toBeInTheDocument();
  });

  it("leaves the search to the caller when it asks the server", async () => {
    const onChange = vi.fn();
    render(<ListView title="Users" things="users" items={[item("zed")]} empty="" search={{ value: "a", onChange }} />);
    expect(rows()).toEqual(["zed"]);
    await userEvent.type(screen.getByRole("searchbox"), "b");
    expect(onChange).toHaveBeenCalledWith("ab");
  });
});
