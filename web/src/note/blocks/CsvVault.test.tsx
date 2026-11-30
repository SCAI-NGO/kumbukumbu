// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "../../api/client";
import TableEditor from "./TableEditor";

const put = vi.hoisted(() => vi.fn());
const fetchFile = vi.hoisted(() => vi.fn());
const tree = vi.hoisted(() => ({
  root: {
    path: "/Work",
    folders: [{ path: "/Work/plans", folders: [], notes: [{ path: "/Work/plans/Budget.md", kind: "note" }, { path: "/Work/plans/costs.csv", kind: "text" }] }],
    notes: [
      { path: "/Work/a.tsv", kind: "text" },
      { path: "/Work/shot.png", kind: "image" },
      { path: "/Work/z.CSV", kind: "file" },
    ],
  },
}));
vi.mock("../../upload/putFile", () => ({ putFile: put }));
vi.mock("../../api/notes", () => ({ fetchFile, useTree: () => ({ data: tree }) }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const text = "| Item | Price |\n|---|---|\n| Tea | 3.5 |";

function open() {
  const onChange = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TableEditor text={text} name="Budget" path="/Work/plans/Budget.md" onChange={onChange} />
    </QueryClientProvider>,
  );
  return { last: () => onChange.mock.lastCall?.[0] as string | null };
}

const bytes = (s: string) => new TextEncoder().encode(s).buffer;
const cell = (address: string) => screen.getByRole<HTMLInputElement>("textbox", { name: address });

describe("From CSV… from the vault", () => {
  it("lists the vault's CSV and TSV files, the note's folder first, and filters them", async () => {
    open();
    await userEvent.click(screen.getByRole("button", { name: "From CSV…" }));
    await userEvent.click(screen.getByRole("button", { name: "From vault…" }));
    const list = screen.getByRole("list", { name: "CSV files in Work" });
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["plans/costs.csv", "a.tsv", "z.CSV"]);
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter" }), "TSV");
    expect(within(list).getAllByRole("button").map((b) => b.textContent)).toEqual(["a.tsv"]);
  });

  it("reads a picked file into the preview, and Replace table puts it in place", async () => {
    fetchFile.mockResolvedValueOnce({ data: bytes("Name;Price\nCoffee;2,90"), response: new Response(null, { status: 200 }) });
    open();
    await userEvent.click(screen.getByRole("button", { name: "From CSV…" }));
    await userEvent.click(screen.getByRole("button", { name: "From vault…" }));
    await userEvent.click(screen.getByRole("button", { name: "plans/costs.csv" }));
    expect(fetchFile).toHaveBeenCalledWith("Work", "plans/costs.csv", {}, "arrayBuffer", expect.anything());
    expect(await screen.findByRole("table", { name: "Preview" })).toHaveTextContent("NamePriceCoffee2,90");
    expect(screen.getByRole("combobox", { name: "Delimiter" })).toHaveDisplayValue("semicolon-separated (detected)");
    await userEvent.click(screen.getByRole("button", { name: "Replace table" }));
    expect(cell("A2")).toHaveValue("Coffee");
  });

  it("says when a picked file can't be read", async () => {
    fetchFile.mockResolvedValueOnce({ response: new Response(null, { status: 404 }) });
    open();
    await userEvent.click(screen.getByRole("button", { name: "From CSV…" }));
    await userEvent.click(screen.getByRole("button", { name: "From vault…" }));
    await userEvent.click(screen.getByRole("button", { name: "a.tsv" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("a.tsv couldn't be read. Nothing is imported.");
  });
});

describe("Save to vault…", () => {
  const saveDialog = async () => {
    await userEvent.click(screen.getByRole("button", { name: "Save to vault…" }));
    return screen.getByRole("textbox", { name: "File in Work" });
  };

  it("saves the table next to the note by default, in the delimiter chosen", async () => {
    put.mockResolvedValueOnce({ kind: "created", state: {} });
    open();
    expect(await saveDialog()).toHaveValue("plans/Budget table.csv");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(put).toHaveBeenCalledWith("Work", "plans/Budget table.csv", expect.anything());
    expect(new TextDecoder().decode(put.mock.calls[0][2] as Uint8Array)).toBe("Item;Price\r\nTea;3,5\r\n");
    expect(await screen.findByText("Saved as plans/Budget table.csv.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("names a tab-separated file .tsv, and writes a .tsv with tabs whatever the delimiter", async () => {
    put.mockResolvedValue({ kind: "created", state: {} });
    open();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "CSV delimiter" }), "tab");
    expect(await saveDialog()).toHaveValue("plans/Budget table.tsv");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "CSV delimiter" }), "comma");
    const field = await saveDialog();
    await userEvent.clear(field);
    await userEvent.type(field, "data/prices.tsv");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(put).toHaveBeenCalledWith("Work", "data/prices.tsv", expect.anything());
    expect(new TextDecoder().decode(put.mock.calls[0][2] as Uint8Array)).toBe("Item\tPrice\r\nTea\t3.5\r\n");
  });

  it("takes only a .csv or .tsv name", async () => {
    open();
    const field = await saveDialog();
    await userEvent.clear(field);
    await userEvent.type(field, "prices.xlsx");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The name ends in .csv or .tsv.");
    expect(put).not.toHaveBeenCalled();
  });

  it("asks before replacing a file that is there, and keeps the old one as a version", async () => {
    put.mockResolvedValueOnce({ kind: "conflict", current: { version: "7" } }).mockResolvedValueOnce({ kind: "replaced", state: {} });
    open();
    await saveDialog();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("plans/Budget table.csv is there already. Replacing it keeps the old one in its history.");
    await userEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(put).toHaveBeenLastCalledWith("Work", "plans/Budget table.csv", expect.anything(), "7");
    expect(await screen.findByText("Saved as plans/Budget table.csv.")).toBeInTheDocument();
  });

  it("shows the server's refusal, which names what is missing", async () => {
    put.mockRejectedValueOnce(new HttpError(403, "vault Work is read-only"));
    open();
    await saveDialog();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("vault Work is read-only");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
