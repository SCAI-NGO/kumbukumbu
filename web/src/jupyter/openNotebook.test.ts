// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { PutResult } from "../upload/putFile";
import { freeNoteName, importNotebook } from "./openNotebook";

const state = { version: "v1" } as never;
const book = JSON.stringify({
  nbformat: 4,
  nbformat_minor: 5,
  metadata: {},
  cells: [{ cell_type: "code", source: "plot()", outputs: [{ output_type: "display_data", data: { "image/png": btoa("\x89PNG") } }] }],
});

describe("freeNoteName", () => {
  it("the notebook's name, else the next number free", () => {
    expect(freeNoteName("Runs", [])).toBe("Runs");
    expect(freeNoteName("Runs", ["Runs.md", "Runs 2.md", "Runs.ipynb"])).toBe("Runs 3");
    expect(freeNoteName("Runs", ["runs.MD"])).toBe("Runs 2");
  });
});

describe("importNotebook", () => {
  it("writes the figures next to the notebook first, then the note, and answers its path", async () => {
    const writes: string[] = [];
    const path = await importNotebook("/Work/Lab/Runs.ipynb", book, ["Runs.ipynb", "Runs.md"], {
      putFile: async (vault, file): Promise<PutResult> => (writes.push(`${vault}:${file}`), { kind: "created", state }),
      createNote: async (path, content) => (writes.push(`${path}\n${content.split("\n")[0]}`), path),
    });
    expect(writes).toEqual(["Work:Lab/Runs 2-output-1-1.png", "/Work/Lab/Runs 2.md\n```python"]);
    expect(path).toBe("/Work/Lab/Runs 2.md");
  });

  it("replaces a figure of that name at its version, as Keep output does", async () => {
    const versions: (string | undefined)[] = [];
    await importNotebook("/Work/Runs.ipynb", book, [], {
      putFile: async (_v, _f, _b, version): Promise<PutResult> => (versions.push(version), version ? { kind: "replaced", state } : { kind: "conflict", current: { version: "old" } as never }),
      createNote: async (path) => path,
    });
    expect(versions).toEqual([undefined, "old"]);
  });
});
