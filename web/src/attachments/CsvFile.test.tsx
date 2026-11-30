// SPDX-License-Identifier: AGPL-3.0-or-later
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeApi } from "../test/app";
import CsvFile from "./CsvFile";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as unknown as { hit?: number }).hit;
});

const text = (body: string) => new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
const fallback = <p>No preview for this file</p>;

describe("CsvFile", () => {
  it("shows the file as a table, its first record as the header", async () => {
    fakeApi({ "GET /api/files/W/data/runs.csv": () => text("Name;Km\nAda;12,5\nBob;7\n") });
    render(<CsvFile vault="W" path="data/runs.csv" name="runs.csv" fallback={fallback} />);
    const table = await screen.findByRole("table", { name: "runs.csv" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Name", "Km"]);
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(within(table).getByRole("cell", { name: "12,5" })).toBeInTheDocument();
    expect(screen.getByText("2 rows · separated by semicolons")).toBeInTheDocument();
  });

  it("shows markup in a cell as text, never rendered", async () => {
    fakeApi({ "GET /api/files/W/x.csv": () => text('a,b\n"<img src=x onerror=""window.hit=1"">",<b>bold</b>\n') });
    render(<CsvFile vault="W" path="x.csv" name="x.csv" fallback={fallback} />);
    expect(await screen.findByRole("cell", { name: "<b>bold</b>" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: '<img src=x onerror="window.hit=1">' })).toBeInTheDocument();
    expect(document.querySelector("img, b")).toBeNull();
    expect((window as unknown as { hit?: number }).hit).toBeUndefined();
  });

  it("says how many rows it shows of how many", async () => {
    fakeApi({ "GET /api/files/W/x.csv": () => text("n\n" + Array.from({ length: 1200 }, (_, i) => i).join("\n")) });
    render(<CsvFile vault="W" path="x.csv" name="x.csv" fallback={fallback} />);
    expect(await screen.findByText("Showing the first 1,000 of 1,200 rows · separated by commas")).toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(1001);
  });

  it("switches to the plain text and back", async () => {
    fakeApi({ "GET /api/files/W/x.tsv": () => text("a\tb\n1\t2\n") });
    render(<CsvFile vault="W" path="x.tsv" name="x.tsv" fallback={fallback} />);
    await screen.findByRole("table");
    const textButton = screen.getByRole("button", { name: "Text" });
    expect(textButton).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(textButton);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByLabelText("File content")).toHaveTextContent("a b 1 2");
    expect(textButton).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Table" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  it("keeps the left and right arrows for scrolling the table, not for paging", async () => {
    fakeApi({ "GET /api/files/W/x.csv": () => text("a,b\n1,2\n") });
    const paged = vi.fn();
    document.addEventListener("keydown", paged);
    render(<CsvFile vault="W" path="x.csv" name="x.csv" fallback={fallback} />);
    const region = await screen.findByRole("region", { name: "x.csv as a table" });
    fireEvent.keyDown(region, { key: "ArrowRight" });
    fireEvent.keyDown(region, { key: "Escape" });
    expect(paged.mock.calls.map(([e]) => (e as KeyboardEvent).key)).toEqual(["Escape"]);
    document.removeEventListener("keydown", paged);
  });

  it("shows the fallback for a file that isn't UTF-8 text", async () => {
    fakeApi({ "GET /api/files/W/x.csv": () => new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47])) });
    render(<CsvFile vault="W" path="x.csv" name="x.csv" fallback={fallback} />);
    expect(await screen.findByText("No preview for this file")).toBeInTheDocument();
  });

  it("says so for an empty file, and when the file can't be read", async () => {
    fakeApi({ "GET /api/files/W/x.csv": () => text(""), "GET /api/files/W/y.csv": () => new Response("no", { status: 500 }) });
    render(<CsvFile vault="W" path="x.csv" name="x.csv" fallback={fallback} />);
    expect(await screen.findByText("This file is empty.")).toBeInTheDocument();
    cleanup();
    render(<CsvFile vault="W" path="y.csv" name="y.csv" fallback={fallback} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't be read/i);
  });
});
