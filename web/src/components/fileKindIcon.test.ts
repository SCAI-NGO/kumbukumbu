// SPDX-License-Identifier: AGPL-3.0-or-later
import { File, FileBraces, FileCode, FileCog, FileSpreadsheet, FileText, Image } from "lucide-react";
import { describe, expect, it } from "vitest";
import { fileIcon } from "./fileKindIcon";

describe("fileIcon", () => {
  it("tells the files the lightbox shows as text or a table apart, and leaves the rest to their kind", () => {
    expect(fileIcon("/W/runner.py", "file")).toBe(FileCode);
    expect(fileIcon("/W/collect.js", "file")).toBe(FileCode);
    expect(fileIcon("/W/data.json", "file")).toBe(FileBraces);
    expect(fileIcon("/W/probe.yaml", "file")).toBe(FileCog);
    expect(fileIcon("/W/runs.csv", "file")).toBe(FileSpreadsheet);
    expect(fileIcon("/W/run.log", "file")).toBe(FileText);
    expect(fileIcon("/W/data.xlsx", "file")).toBe(File);
    expect(fileIcon("/W/shot.png", "image")).toBe(Image);
  });
});
