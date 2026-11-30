// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { isCsvPath, MAX_ROWS, previewCsv } from "./csvPreview";

describe("isCsvPath", () => {
  it("knows .csv and .tsv in any case, nothing else", () => {
    expect(isCsvPath("/W/data/runs.csv")).toBe(true);
    expect(isCsvPath("/W/data/RUNS.TSV")).toBe(true);
    expect(isCsvPath("/W/data/runs.csv.bak")).toBe(false);
    expect(isCsvPath("/W/csv/readme.txt")).toBe(false);
  });
});

describe("previewCsv", () => {
  it("takes the first record as the header and detects the delimiter", () => {
    expect(previewCsv("Name;Km\nAda;12,5\nBob;7\n", "/W/runs.csv")).toEqual({
      header: ["Name", "Km"],
      rows: [
        ["Ada", "12,5"],
        ["Bob", "7"],
      ],
      total: 2,
      delimiter: ";",
    });
  });

  it("reads a .tsv by tab whatever its content", () => {
    expect(previewCsv("a,b\tc\n1,2\t3\n", "/W/x.tsv")).toMatchObject({ header: ["a,b", "c"], rows: [["1,2", "3"]], delimiter: "\t" });
  });

  it("pads short records to the widest one", () => {
    expect(previewCsv("a,b\n1\n1,2,3\n", "/W/x.csv")).toMatchObject({ header: ["a", "b", ""], rows: [["1", "", ""], ["1", "2", "3"]] });
  });

  it("keeps the first rows and counts them all", () => {
    const text = "n\n" + Array.from({ length: MAX_ROWS + 5 }, (_, i) => `${i}`).join("\n");
    const preview = previewCsv(text, "/W/x.csv")!;
    expect(preview.rows).toHaveLength(MAX_ROWS);
    expect(preview.total).toBe(MAX_ROWS + 5);
    expect(preview.rows.at(-1)).toEqual([`${MAX_ROWS - 1}`]);
  });

  it("has nothing to show for an empty file", () => {
    expect(previewCsv("﻿\n\n", "/W/x.csv")).toBeNull();
  });
});
