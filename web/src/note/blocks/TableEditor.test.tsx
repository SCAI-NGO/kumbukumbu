// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TableEditor from "./TableEditor";

const text = "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function open(source = text) {
  const onChange = vi.fn();
  render(
    <>
      <TableEditor text={source} onChange={onChange} />
      <button type="button">Done</button>
    </>,
  );
  return { onChange, last: () => onChange.mock.lastCall?.[0] as string | null };
}

const cell = (address: string) => screen.getByRole<HTMLInputElement>("textbox", { name: address });
const values = () => [1, 2, 3, 4].map((n) => ["A", "B", "C"].map((l) => screen.queryByRole<HTMLInputElement>("textbox", { name: `${l}${n}` })?.value ?? null));

describe("the table editor", () => {
  it("labels every cell by its address and shows its source, the header as row 1", () => {
    open("| Name | Note |\n|---|---|\n| **Ann** | `a \\| b` |");
    expect(cell("A1")).toHaveValue("Name");
    expect(cell("A2")).toHaveValue("**Ann**");
    expect(cell("B2")).toHaveValue("`a | b`");
    expect(cell("A1")).toHaveAttribute("data-autofocus");
  });

  it("says nothing changed until a cell does, and again once it is as it was", async () => {
    const { last } = open();
    expect(last()).toBeNull();
    await userEvent.type(cell("B3"), "0");
    expect(last()).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 40 |");
    await userEvent.type(cell("B3"), "{Backspace}");
    expect(last()).toBeNull();
  });

  it("undoes a cell's whole edit in one step, and redoes it, by button and by key outside a cell", async () => {
    const { last } = open();
    await userEvent.type(cell("A2"), "xyz");
    await userEvent.type(cell("B2"), "!");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(cell("B2")).toHaveValue("2");
    expect(cell("A2")).toHaveValue("1xyz");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(cell("A2")).toHaveValue("1");
    expect(last()).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    screen.getByRole("button", { name: "Highlight header" }).focus();
    await userEvent.keyboard("{Control>}{Shift>}z{/Shift}{/Control}");
    expect(cell("A2")).toHaveValue("1xyz");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(cell("A2")).toHaveValue("1");
  });

  it("leaves Ctrl+Z in a cell to the cell", async () => {
    open();
    await userEvent.type(cell("A2"), "x");
    await userEvent.type(cell("B2"), "y");
    await userEvent.keyboard("{Control>}z{/Control}");
    expect(cell("B2")).toHaveValue("2y");
  });

  it("moves down with Enter, and adds a row on the last one", async () => {
    const { last } = open();
    await userEvent.click(cell("B2"));
    await userEvent.keyboard("{Enter}");
    expect(cell("B3")).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(cell("B4")).toHaveFocus();
    expect(last()).toBe("| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n|  |  |");
  });

  it("moves to the next and previous cell with Tab, and leaves the cells after the last one without adding a row", async () => {
    open();
    await userEvent.click(cell("B1"));
    await userEvent.tab();
    expect(cell("A2")).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(cell("B1")).toHaveFocus();
    await userEvent.click(cell("B3"));
    await userEvent.tab();
    // On to the summary row's controls.
    expect(screen.getByRole("combobox", { name: "Summary of column A" })).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "A4" })).not.toBeInTheDocument();
  });

  it("inserts a column or a row exactly where its station is", async () => {
    const { last } = open();
    await userEvent.click(screen.getByRole("button", { name: "Insert column after A" }));
    expect(last()).toBe("| a |  | b |\n| --- | --- | --- |\n| 1 |  | 2 |\n| 3 |  | 4 |");
    expect(cell("B1")).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await userEvent.click(screen.getByRole("button", { name: "Insert column before A" }));
    expect(values()[0]).toEqual(["", "a", "b"]);
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await userEvent.click(screen.getByRole("button", { name: "Insert row after 1" }));
    expect(last()).toBe("| a | b |\n|---|---|\n|  |  |\n| 1 | 2 |\n| 3 | 4 |");
    expect(cell("A2")).toHaveFocus();
  });

  it("deletes a column or a row, and keeps the header and the last column", async () => {
    const { last } = open();
    await userEvent.click(screen.getByRole("button", { name: "Delete row 2" }));
    expect(last()).toBe("| a | b |\n|---|---|\n| 3 | 4 |");
    expect(screen.queryByRole("button", { name: "Delete row 1" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete column A" }));
    expect(last()).toBe("| b |\n| --- |\n| 4 |");
    expect(screen.queryByRole("button", { name: "Delete column A" })).not.toBeInTheDocument();
  });

  it("cycles a column's alignment through none, left, centre and right", async () => {
    const { last } = open();
    const align = () => screen.getByRole("button", { name: /^Align column B/ });
    expect(align()).toHaveAccessibleName("Align column B, now none");
    await userEvent.click(align());
    expect(last()).toBe("| a | b |\n| --- | :--- |\n| 1 | 2 |\n| 3 | 4 |");
    await userEvent.click(align());
    await userEvent.click(align());
    expect(align()).toHaveAccessibleName("Align column B, now right");
    expect(cell("B2")).toHaveClass("text-right");
    await userEvent.click(align());
    expect(last()).toBeNull();
  });

  describe("dragging", () => {
    // jsdom lays nothing out: every column 100 px wide, every row 30 px high.
    beforeEach(() => {
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const col = (this as HTMLElement).dataset?.col;
        const row = (this as HTMLElement).dataset?.row;
        if (col !== undefined) return DOMRect.fromRect({ x: 40 + Number(col) * 100, y: 0, width: 100, height: 20 });
        if (row !== undefined) return DOMRect.fromRect({ x: 0, y: 20 + Number(row) * 30, width: 40, height: 30 });
        return DOMRect.fromRect({ x: 0, y: 0, width: 400, height: 200 });
      });
    });

    it("moves a column by its handle, the indicator showing where it goes", () => {
      const { last } = open();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Move column A" }), { button: 0, clientX: 60, clientY: 10 });
      fireEvent.pointerMove(window, { clientX: 230, clientY: 10 });
      expect(screen.getByTestId("drop-indicator")).toHaveStyle({ left: "240px" });
      fireEvent.pointerUp(window, { clientX: 230, clientY: 10 });
      expect(screen.queryByTestId("drop-indicator")).not.toBeInTheDocument();
      expect(last()).toBe("| b | a |\n| --- | --- |\n| 2 | 1 |\n| 4 | 3 |");
    });

    it("moves a body row, never above the header", () => {
      const { last } = open();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Move row 3" }), { button: 0, clientX: 10, clientY: 115 });
      fireEvent.pointerMove(window, { clientX: 10, clientY: 0 });
      fireEvent.pointerUp(window, { clientX: 10, clientY: 0 });
      expect(last()).toBe("| a | b |\n|---|---|\n| 3 | 4 |\n| 1 | 2 |");
    });

    it("leaves the table as it was when dropped where it started", () => {
      const { last } = open();
      fireEvent.pointerDown(screen.getByRole("button", { name: "Move column B" }), { button: 0, clientX: 160, clientY: 10 });
      fireEvent.pointerUp(window, { clientX: 170, clientY: 10 });
      expect(last()).toBeNull();
      expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled();
    });
  });

  it("moves a row or a column with the arrow keys on its handle", async () => {
    const { last } = open();
    screen.getByRole("button", { name: "Move row 2" }).focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(last()).toBe("| a | b |\n|---|---|\n| 3 | 4 |\n| 1 | 2 |");
    expect(screen.getByRole("button", { name: "Move row 3" })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}{ArrowUp}{ArrowUp}");
    expect(last()).toBeNull();
    screen.getByRole("button", { name: "Move column A" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(values()[0]).toEqual(["b", "a", null]);
  });

  it("writes a pasted line break as a space", async () => {
    const { last } = open();
    cell("A2").focus();
    cell("A2").setSelectionRange(1, 1);
    await userEvent.paste("x\ny");
    expect(last()).toBe("| a | b |\n|---|---|\n| 1x y | 2 |\n| 3 | 4 |");
  });

  describe("the header's highlight", () => {
    it("is on by default and remembered in this browser when switched off", async () => {
      open();
      const toggle = screen.getByRole("button", { name: "Highlight header" });
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      expect(cell("A1").parentElement).toHaveAttribute("data-highlight");
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "false");
      expect(cell("A1").parentElement).not.toHaveAttribute("data-highlight");
      cleanup();
      open();
      expect(screen.getByRole("button", { name: "Highlight header" })).toHaveAttribute("aria-pressed", "false");
    });

    it("never goes into the note", async () => {
      const { onChange } = open();
      await userEvent.click(screen.getByRole("button", { name: "Highlight header" }));
      expect(onChange.mock.calls.every(([next]) => next === null)).toBe(true);
    });

    it("works where the browser's storage refuses", async () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      open();
      const toggle = screen.getByRole("button", { name: "Highlight header" });
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute("aria-pressed", "false");
    });
  });

  it("says which cells beyond the header are dropped, and adds the columns for them", async () => {
    const { last } = open("| a | b |\n|---|---|\n| 1 | 2 | 3 | 4 |\n| 5 | 6 | 7 |");
    expect(screen.getByText(/3 cells beyond the header are dropped from rows you change/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add 2 columns for them" }));
    expect(screen.queryByText(/beyond the header/)).not.toBeInTheDocument();
    expect(last()).toBe("| a | b |  |  |\n| --- | --- | --- | --- |\n| 1 | 2 | 3 | 4 |\n| 5 | 6 | 7 |  |");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last()).toBeNull();
  });

  it("speaks of one cell as one", () => {
    open("| a | b |\n|---|---|\n| 1 | 2 | 3 |");
    expect(screen.getByText(/1 cell beyond the header is dropped from rows you change/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add 1 column for it" })).toBeInTheDocument();
  });

  it("starts a new table with three empty columns and two empty rows, nothing to write while every cell is empty", async () => {
    const { last } = open("");
    expect(values()).toEqual([
      ["", "", ""],
      ["", "", ""],
      ["", "", ""],
      [null, null, null],
    ]);
    expect(last()).toBeNull();
    await userEvent.type(cell("A1"), "Name");
    expect(last()).toBe("| Name |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
    await userEvent.clear(cell("A1"));
    expect(last()).toBeNull();
  });

  it("takes a blank line it goes on for a new table", async () => {
    const { last } = open("  ");
    expect(cell("C3")).toHaveValue("");
    expect(last()).toBeNull();
    await userEvent.type(cell("A1"), "x");
    expect(last()).toBe("| x |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
  });
});

describe("CSV in the table editor", () => {
  const importCsv = async (csv: string) => {
    await userEvent.click(screen.getByRole("button", { name: "From CSV…" }));
    fireEvent.change(screen.getByRole("textbox", { name: "CSV text" }), { target: { value: csv } });
  };

  it("replaces the table with a pasted CSV, its delimiter detected, as one step of Undo", async () => {
    const { last } = open();
    await importCsv("Name;Price\nTea;3,50\nCoffee;\"2|90\"");
    expect(screen.getByRole("combobox", { name: "Delimiter" })).toHaveDisplayValue("semicolon-separated (detected)");
    expect(screen.getByRole("table", { name: "Preview" })).toHaveTextContent("NamePriceTea3,50");
    await userEvent.click(screen.getByRole("button", { name: "Replace table" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(last()).toBe("| Name | Price |\n| --- | --- |\n| Tea | 3,50 |\n| Coffee | 2\\|90 |");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last()).toBeNull();
  });

  it("reads with the delimiter chosen instead", async () => {
    open();
    await importCsv("a;b,c\n1;2,3");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Delimiter" }), "comma-separated");
    await userEvent.click(screen.getByRole("button", { name: "Replace table" }));
    expect(values().slice(0, 2)).toEqual([["a;b", "c", null], ["1;2", "3", null]]);
  });

  it("reads a chosen file, in Windows-1252 where it isn't UTF-8", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "From CSV…" }));
    const file = new File([new Uint8Array([0x4b, 0xe4, 0x73, 0x65, 0x3b, 0x50, 0x72, 0x65, 0x69, 0x73, 0x0a, 0x31, 0x3b, 0x32])], "k.csv", { type: "text/csv" });
    await userEvent.upload(screen.getByLabelText("Choose file…"), file);
    await userEvent.click(await screen.findByRole("button", { name: "Replace table" }));
    expect(cell("A1")).toHaveValue("Käse");
    expect(cell("B2")).toHaveValue("2");
  });

  it("says why nothing is imported, and Escape closes the dialog only", async () => {
    const { last } = open();
    await importCsv(Array.from({ length: 101 }, () => Array(100).fill("x").join(",")).join("\n"));
    expect(screen.getByRole("alert")).toHaveTextContent("more than 10,000 cells");
    expect(screen.getByRole("button", { name: "Replace table" })).toBeDisabled();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(last()).toBeNull();
  });

  it("downloads the table as CSV in the delimiter chosen, and remembers it", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => {
      blobs.push(b as Blob);
      return "blob:csv";
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    render(<TableEditor text={"| a | b \\| c |\n|---|---|\n| =1+1 | x;y |"} name="Groceries" onChange={() => {}} />);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "CSV delimiter" }), "comma");
    await userEvent.click(screen.getByRole("button", { name: "To CSV" }));
    expect(names).toEqual(["Groceries table.csv"]);
    // The text decoder drops the byte order mark, so its bytes are looked at.
    expect([...new Uint8Array(await blobs[0].arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await blobs[0].text()).toBe("a,b | c\r\n'=1+1,x;y\r\n");
    expect(localStorage.getItem("kumbu.csvDelimiter")).toBe(",");
  });

  it("keeps To CSV's options together, apart from the table's own settings", () => {
    render(<TableEditor text={["<!-- kumbu:table", "formulas:", '  B: "A * 2"', "-->", "| A | B |", "|---|---|", "| 1 | |"].join("\n")} name="Groceries" onChange={() => {}} />);
    const csv = screen.getByRole("group", { name: "CSV export" });
    expect(within(csv).getByRole("button", { name: "To CSV" })).toBeInTheDocument();
    expect(within(csv).getByRole("combobox", { name: "CSV delimiter" })).toBeInTheDocument();
    expect(within(csv).getByRole("checkbox", { name: "Formulas as spreadsheet formulas" })).toBeInTheDocument();
    expect(within(csv).queryByRole("button", { name: "Highlight header" })).toBeNull();
    expect(within(csv).queryByRole("button", { name: "From CSV…" })).toBeNull();
  });
});

describe("formats in the table editor", () => {
  it("sets a column's format from its strip, as one step of Undo, aligned right and written into the settings comment", async () => {
    const { last } = open("| Item | Price |\n|---|---|\n| Tea | 3.5 |");
    await userEvent.click(screen.getByRole("button", { name: "Format of column B, now text" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Format" }), "Currency");
    expect(screen.getByRole("textbox", { name: "Currency code" })).toHaveValue("EUR");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Decimals" }), "2 decimals");
    await userEvent.click(screen.getByRole("button", { name: "Set format" }));
    expect(last()).toBe("<!-- kumbu:table\nformats:\n  Price: currency:EUR:2\n-->\n| Item | Price |\n| --- | ---: |\n| Tea | 3.5 |");
    expect(screen.getByRole("button", { name: "Format of column B, now currency" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last()).toBeNull();
  });

  it("keeps the format as it was on Escape", async () => {
    const { last } = open("| Item | Price |\n|---|---|\n| Tea | 3.5 |");
    await userEvent.click(screen.getByRole("button", { name: "Format of column B, now text" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Format" }), "Date");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(last()).toBeNull();
  });

  it("marks a cell that isn't a raw value of its column's format, and offers no format to a column without a name", () => {
    open("<!-- kumbu:table\nformats:\n  On: date\n-->\n| On | |\n|---|---|\n| 29.11.2026 | x |\n| 2026-11-29 | y |");
    expect(cell("A2")).toHaveAttribute("aria-invalid", "true");
    expect(cell("A2")).toHaveAttribute("title", "Not a date: write 2026-11-29");
    expect(cell("A3")).not.toHaveAttribute("aria-invalid");
    expect(screen.getByRole("button", { name: "Format of column B, now text" })).toBeDisabled();
  });
});

describe("the table editor's chart view (chart preview spec §2)", () => {
  it("switches to the chart and back, a chart choice a step of Undo", async () => {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const onChange = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TableEditor text={"| k | v |\n|---|---|\n| a | 1 |"} onChange={onChange} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    expect(screen.getByRole("img", { name: "Bar chart" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("radio", { name: "Pie" }));
    expect(onChange.mock.lastCall?.[0]).toContain("  type: pie\n");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onChange.mock.lastCall?.[0]).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("textbox", { name: "A1" })).toHaveValue("k");
  });
});

describe("Copy chart block (ADR 0091)", () => {
  async function chartOf(text: string, note: string) {
    const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
    const onChange = vi.fn();
    const writeText = vi.fn((_text: string) => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <TableEditor text={text} note={note} start={0} path="/Work/Reports/Sales.md" name="Sales" onChange={onChange} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Chart" }));
    await userEvent.click(screen.getByRole("button", { name: "Copy chart block" }));
    return { onChange, writeText };
  }

  it("copies the chart as shown with the embed of a table that has an id, and changes nothing", async () => {
    const table = "| k | v |\n|---|---|\n| a | 1 |";
    const { onChange, writeText } = await chartOf(table, `${table}\n\n^q3\n`);
    expect(writeText).toHaveBeenCalledWith(["<!-- kumbu:chart", "type: bar", "x: k", "series:", '  v: "#257de0"', "-->", "![[Reports/Sales#^q3]]"].join("\n"));
    expect(await screen.findByText("Copied. Paste it into any note of this vault to show the chart there.")).toBeInTheDocument();
    expect(onChange.mock.lastCall?.[0]).toBeNull();
  });

  it("gives a table without an id one, written below it with Done", async () => {
    const table = "| k | v |\n|---|---|\n| a | 1 |";
    const { onChange, writeText } = await chartOf(table, `${table}\n`);
    const id = /#\^([a-z0-9]{6})\]\]$/.exec(writeText.mock.lastCall![0])![1];
    expect(onChange.mock.lastCall?.[0]).toBe(`${table}\n\n^${id}`);
    expect(await screen.findByText(`Copied. The table gets the block id ^${id} when you press Done; then paste the block into any note of this vault.`)).toBeInTheDocument();
  });
});

describe("formulas in the table editor (table formulas spec §6, §7)", () => {
  const sheet = ["<!-- kumbu:table", "formulas:", '  C: "A * B"', "-->", "| A | B | C |", "|---|---|---|", "| 1 | 2 | |", "| 3 | 4 | |"].join("\n");

  it("shows a formula cell's value, its column's formula on focus with a hint, and writes the values", async () => {
    const { last } = open(sheet);
    expect(cell("C2")).toHaveValue("2");
    expect(cell("C3")).toHaveValue("12");
    expect(screen.getByRole("img", { name: "Formula column" })).toBeInTheDocument();
    expect(last()).toBe(sheet.replace("| 1 | 2 | |", "| 1 | 2 | 2 |").replace("| 3 | 4 | |", "| 3 | 4 | 12 |"));
    await userEvent.click(cell("C2"));
    expect(cell("C2")).toHaveValue("=A * B");
    expect(screen.getByRole("status")).toHaveTextContent("Formula of column C, for every row");
  });

  it("says where formulas and summaries are kept while the table has one, and nothing for a plain table", async () => {
    open(sheet);
    expect(screen.getByRole("status")).toHaveTextContent("formulas and summaries in the settings comment above the table");
    cleanup();
    open();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("changes the formula for every row as one step of Undo", async () => {
    const { last } = open(sheet);
    await userEvent.type(cell("C3"), " + 1");
    expect(cell("C2")).toHaveValue("3");
    expect(last()).toContain('  C: "A * B + 1"');
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(cell("C2")).toHaveValue("2");
  });

  it("makes a column a formula column with =, and turns it back into values when the = goes, the values kept", async () => {
    const { last } = open();
    await userEvent.type(cell("B2"), "{Backspace}=a + 1");
    expect(cell("B3")).toHaveValue("4");
    expect(last()).toContain('formulas:\n  b: "a + 1"');
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(cell("B2")).toHaveValue("2");
    await userEvent.type(cell("B2"), "{Backspace}=a + 1");
    await userEvent.clear(cell("B2"));
    await userEvent.type(cell("B2"), "7");
    expect(last()).toBe("| a | b |\n|---|---|\n| 1 | 7 |\n| 3 | 4 |");
  });

  it("writes '= as a text that starts with =, shown with its escape", async () => {
    const { last } = open();
    await userEvent.clear(cell("B2"));
    await userEvent.type(cell("B2"), "'=x");
    expect(last()).toBe("| a | b |\n|---|---|\n| 1 | =x |\n| 3 | 4 |");
    expect(cell("B2")).toHaveValue("'=x");
  });

  it("shows an error as ⚠ with its message", () => {
    open(sheet.replace('"A * B"', '"Hourz"'));
    expect(cell("C2")).toHaveValue("⚠");
    expect(cell("C2")).toHaveAttribute("title", "No column 'Hourz'");
  });

  it("carries a rename along into the formulas, and refuses the name of another column", async () => {
    const { last } = open(sheet);
    await userEvent.type(cell("A1"), "mount");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(last()).toContain('  C: "Amount * B"');
    expect(cell("C2")).toHaveValue("2");
    await userEvent.clear(cell("B1"));
    await userEvent.type(cell("B1"), "Amount");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(cell("B1")).toHaveValue("B");
    expect(screen.getByRole("status")).toHaveTextContent("Column B keeps its name 'B': another column is called 'Amount'.");
  });

  it("says so when another table of the note reads the renamed column", async () => {
    const other = "\n\n<!-- kumbu:table\nformulas:\n  X: \"tables.one.A.last()\"\n-->\n| X |\n|---|\n| |";
    const note = `${sheet}\n^one${other}`;
    render(<TableEditor text={sheet} note={note} start={0} onChange={vi.fn()} />);
    await userEvent.type(cell("A1"), "a");
    await userEvent.click(cell("B2"));
    expect(screen.getByRole("status")).toHaveTextContent("Another table's formulas read 'A' of this one");
  });

  it("sets a column's summary from the summary row, and shows its value", async () => {
    const { last } = open(sheet);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Summary of column A" }), "Sum");
    expect(last()).toContain("summaries:\n  A: Sum");
    expect(screen.getAllByText("4").some((el) => el.hasAttribute("data-summary-value"))).toBe(true);
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Summary of column C" }), "custom");
    expect(screen.getByRole("textbox", { name: "Summary of column C, a formula over values" })).toHaveValue("values.last()");
    expect(last()).toContain('  C: "values.last()"');
  });

  it("sorts the rows for good by a column, numbers as numbers, as one Undo step", async () => {
    const { last } = open("| n | name |\n|---|---|\n| 10 | b |\n| 9 | a |\n|  | c |");
    await userEvent.click(screen.getByRole("button", { name: "Sort rows by column A" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Descending" }));
    // Already in that order: nothing changes.
    expect(last()).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Sort rows by column A" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Ascending" }));
    expect(last()).toBe("| n | name |\n|---|---|\n| 9 | a |\n| 10 | b |\n|  | c |");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(last()).toBeNull();
  });

  it("says that a formula reading the row above computes anew after a sort", async () => {
    open("<!-- kumbu:table\nformulas:\n  d: n - prev.n\n-->\n| n | d |\n|---|---|\n| 3 | |\n| 1 | |");
    await userEvent.click(screen.getByRole("button", { name: "Sort rows by column A" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Ascending" }));
    expect(screen.getByText(/prev/)).toBeInTheDocument();
  });
});
