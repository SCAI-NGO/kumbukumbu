// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import { BaseYamlError, baseBlocks, editBaseBlock, editFrontmatter, getIn, quoted, removeIn, renameIn, setIn } from "./baseYaml";

// A base as people write them: comments, quoting, a flow list, a block scalar the dialog can't read, blank lines.
const BASE = `# Open work, newest first
filters:
  and:
    - file.ext == "md" # notes only
    - '!file.inFolder("_archive")'
formulas:
  daysLeft: |
    (due - today()).days
views:
  - type: table
    name: "Open"
    order: [file.name, due, formula.daysLeft]
    sort:
      - property: due
        direction: ASC

    limit: 10 # cap
  - type: table
    name: All
`;

describe("setIn", () => {
  it("replaces a scalar and keeps its comment", () => {
    expect(setIn(BASE, ["views", 0, "limit"], 20)).toBe(BASE.replace("limit: 10 # cap", "limit: 20 # cap"));
  });

  it("keeps a quoted scalar's quotes", () => {
    expect(setIn(BASE, ["views", 0, "name"], "Due")).toBe(BASE.replace('name: "Open"', 'name: "Due"'));
  });

  it("quotes a text that would read as something else", () => {
    expect(setIn(BASE, ["views", 1, "name"], "12")).toBe(BASE.replace("name: All", 'name: "12"'));
    expect(setIn(BASE, ["views", 1, "name"], "a: b")).toBe(BASE.replace("name: All", 'name: "a: b"'));
  });

  it("adds a key at the end of a block map", () => {
    expect(setIn(BASE, ["views", 1, "limit"], 5)).toBe(BASE.replace("name: All\n", "name: All\n    limit: 5\n"));
  });

  it("adds a map under a new key in block style", () => {
    expect(setIn(BASE, ["views", 1, "groupBy"], { property: "status", direction: "ASC" })).toBe(
      BASE.replace("name: All\n", "name: All\n    groupBy:\n      property: status\n      direction: ASC\n"),
    );
  });

  it("adds a list under a new key in block style", () => {
    expect(setIn(BASE, ["views", 1, "sort"], [{ property: "due", direction: "DESC" }])).toBe(
      BASE.replace("name: All\n", "name: All\n    sort:\n      - property: due\n        direction: DESC\n"),
    );
  });

  it("creates the keys a path needs", () => {
    expect(setIn("views:\n  - name: T\n", ["views", 0, "summaries", "due"], "Earliest")).toBe(
      "views:\n  - name: T\n    summaries:\n      due: Earliest\n",
    );
  });

  it("replaces a block list in place, at its own indentation", () => {
    expect(setIn(BASE, ["views", 0, "sort"], [{ property: "file.name", direction: "ASC" }, { property: "due", direction: "DESC" }])).toBe(
      BASE.replace(
        "      - property: due\n        direction: ASC\n",
        "      - property: file.name\n        direction: ASC\n      - property: due\n        direction: DESC\n",
      ),
    );
  });

  it("changes one item of a block list and leaves its neighbours", () => {
    expect(setIn(BASE, ["views", 0, "sort", 0, "direction"], "DESC")).toBe(BASE.replace("direction: ASC", "direction: DESC"));
  });

  it("appends to a block list after the last item, before its blank line", () => {
    expect(setIn(BASE, ["views", 0, "sort", 1], { property: "file.name" })).toBe(
      BASE.replace("        direction: ASC\n", "        direction: ASC\n      - property: file.name\n"),
    );
  });

  it("appends a filter to a block list of expressions", () => {
    expect(setIn(BASE, ["filters", "and", 2], 'status == "active"')).toBe(
      BASE.replace(`    - '!file.inFolder("_archive")'\n`, `    - '!file.inFolder("_archive")'\n    - status == "active"\n`),
    );
  });

  it("keeps a flow list flow", () => {
    expect(setIn(BASE, ["views", 0, "order", 3], "status")).toBe(BASE.replace("formula.daysLeft]", "formula.daysLeft, status]"));
    expect(setIn(BASE, ["views", 0, "order"], ["file.name", "a, b"])).toBe(
      BASE.replace("[file.name, due, formula.daysLeft]", '[file.name, "a, b"]'),
    );
  });

  it("writes into an empty flow list and map", () => {
    expect(setIn("order: []\n", ["order", 0], "due")).toBe("order: [due]\n");
    expect(setIn("summaries: {}\n", ["summaries", "due"], "Earliest")).toBe("summaries: {due: Earliest}\n");
  });

  it("sets and adds keys of a flow map", () => {
    expect(setIn("groupBy: {property: status}\n", ["groupBy", "property"], "due")).toBe("groupBy: {property: due}\n");
    expect(setIn("groupBy: {property: status}\n", ["groupBy", "direction"], "DESC")).toBe("groupBy: {property: status, direction: DESC}\n");
  });

  it("fills a key without a value", () => {
    expect(setIn("params:\nviews: []\n", ["params", "month", "type"], "number")).toBe("params:\n  month:\n    type: number\nviews: []\n");
    expect(setIn("limit:\n", ["limit"], 3)).toBe("limit: 3\n");
  });

  it("replaces a list with a text and a text with a list", () => {
    expect(setIn("a:\n  - x\n  - y\nb: 1\n", ["a"], "z")).toBe("a: z\nb: 1\n");
    expect(setIn("a: z\nb: 1\n", ["a"], ["x", "y"])).toBe("a:\n  - x\n  - y\nb: 1\n");
  });

  it("writes an empty text, a multi-line text, booleans and null", () => {
    expect(setIn("a: x\n", ["a"], "")).toBe('a: ""\n');
    expect(setIn("a: x\n", ["a"], "one\ntwo")).toBe('a: "one\\ntwo"\n');
    expect(setIn("a: x\n", ["a"], true)).toBe("a: true\n");
    expect(setIn("a: x\n", ["a"], null)).toBe("a: null\n");
  });

  it("quotes what the caller marks as quoted", () => {
    // meaning.text: plain names a parameter, quoted is a literal (the engine's rule).
    expect(setIn("meaning:\n  text: about\n", ["meaning", "text"], quoted("winter"))).toBe('meaning:\n  text: "winter"\n');
  });

  it("writes into an empty text", () => {
    expect(setIn("", ["views", 0], { type: "table", name: "Table" })).toBe("views:\n  - type: table\n    name: Table\n");
  });

  it("keeps CRLF line endings", () => {
    const crlf = "views:\r\n  - type: table\r\n    name: T\r\n";
    expect(setIn(crlf, ["views", 0, "sort"], [{ property: "due" }])).toBe(
      "views:\r\n  - type: table\r\n    name: T\r\n    sort:\r\n      - property: due\r\n",
    );
  });

  it("keeps a document without a final line break so", () => {
    expect(setIn("a: 1", ["b"], 2)).toBe("a: 1\nb: 2");
  });

  it("leaves what it doesn't touch byte for byte, the block scalar included", () => {
    const out = setIn(BASE, ["views", 0, "limit"], 50);
    expect(out.slice(0, out.indexOf("limit:"))).toBe(BASE.slice(0, BASE.indexOf("limit:")));
  });

  it("leaves anchors, aliases and comment lines it doesn't touch", () => {
    const yaml = "x: &cols [file.name, due]\nviews:\n  # the main one\n  - name: A\n    order: *cols\n    # no limit yet\n";
    expect(setIn(yaml, ["views", 0, "limit"], 5)).toBe("x: &cols [file.name, due]\nviews:\n  # the main one\n  - name: A\n    order: *cols\n    limit: 5\n    # no limit yet\n");
  });

  it("writes a nested filter group", () => {
    expect(setIn("filters:\n  and:\n    - a\n", ["filters", "and", 1], { or: ["b", "c"] })).toBe("filters:\n  and:\n    - a\n    - or:\n        - b\n        - c\n");
  });

  it("refuses a path through an alias", () => {
    const shared = "x: &s\n  - a\nviews:\n  - order: *s\n";
    expect(() => setIn(shared, ["views", 0, "order", 1], "b")).toThrow(BaseYamlError);
  });

  it("refuses a path through a text", () => {
    expect(() => setIn("filters: file.ext == 'md'\n", ["filters", "and", 0], "x")).toThrow(BaseYamlError);
  });

  it("refuses a list index past the end", () => {
    expect(() => setIn("a: [x]\n", ["a", 2], "y")).toThrow(BaseYamlError);
  });

  it("refuses text that isn't YAML", () => {
    expect(() => setIn("a: [x\n", ["a"], "y")).toThrow(BaseYamlError);
  });
});

describe("removeIn", () => {
  it("removes a pair and its line, comments elsewhere kept", () => {
    expect(removeIn(BASE, ["views", 0, "limit"])).toBe(BASE.replace("    limit: 10 # cap\n", ""));
  });

  it("removes a list item", () => {
    expect(removeIn(BASE, ["filters", "and", 0])).toBe(BASE.replace('    - file.ext == "md" # notes only\n', ""));
  });

  it("moves the next key up when it removes the first key of a list item", () => {
    expect(removeIn(BASE, ["views", 1, "type"])).toBe(BASE.replace("  - type: table\n    name: All\n", "  - name: All\n"));
  });

  it("removes a list item whose map would be left empty", () => {
    expect(removeIn("views:\n  - name: A\n  - name: B\n", ["views", 1, "name"])).toBe("views:\n  - name: A\n");
  });

  it("leaves an empty flow list where the last item of a block list goes", () => {
    expect(removeIn("sort:\n  - property: due\nlimit: 1\n", ["sort", 0])).toBe("sort: []\nlimit: 1\n");
  });

  it("removes from flow lists and maps", () => {
    expect(removeIn("o: [a, b, c]\n", ["o", 0])).toBe("o: [b, c]\n");
    expect(removeIn("o: [a, b, c]\n", ["o", 2])).toBe("o: [a, b]\n");
    expect(removeIn("o: [a]\n", ["o", 0])).toBe("o: []\n");
    expect(removeIn("g: {property: s, direction: ASC}\n", ["g", "direction"])).toBe("g: {property: s}\n");
  });

  it("removes the last line of a document without a final line break", () => {
    expect(removeIn("a: 1\nb: 2", ["b"])).toBe("a: 1");
  });

  it("does nothing for a path that isn't there", () => {
    expect(removeIn(BASE, ["views", 1, "limit"])).toBe(BASE);
  });

  it("keeps CRLF", () => {
    expect(removeIn("a: 1\r\nb: 2\r\nc: 3\r\n", ["b"])).toBe("a: 1\r\nc: 3\r\n");
  });
});

describe("renameIn", () => {
  it("renames a key and keeps its value and comments", () => {
    expect(renameIn(BASE, ["filters", "and"], "or")).toBe(BASE.replace("  and:", "  or:"));
  });

  it("refuses a key that isn't there, or a list item", () => {
    expect(() => renameIn(BASE, ["filters", "not"], "or")).toThrow(BaseYamlError);
    expect(() => renameIn(BASE, ["views", 0], "x")).toThrow(BaseYamlError);
  });
});

describe("getIn", () => {
  it("reads a value as YAML's text", () => {
    expect(getIn(BASE, ["views", 0, "sort"])).toEqual([{ property: "due", direction: "ASC" }]);
    expect(getIn(BASE, ["views", 0, "limit"])).toBe("10");
    expect(getIn(BASE, ["views", 5])).toBeUndefined();
  });
});

const NOTE = `---
type: query
params:
  month:
    type: number # 1 to 12
---
What is due in a month.

\`\`\`base
views:
  - type: table
    name: Due
\`\`\`

Prose between.

~~~base
views:
  - name: Other
~~~
`;

describe("in a note", () => {
  it("finds the base blocks", () => {
    expect(baseBlocks(NOTE).map((b) => NOTE.slice(b.start, b.end))).toEqual([
      "views:\n  - type: table\n    name: Due",
      "views:\n  - name: Other",
    ]);
  });

  it("edits one base block and nothing else", () => {
    expect(editBaseBlock(NOTE, 1, (y) => setIn(y, ["views", 0, "limit"], 5))).toBe(NOTE.replace("  - name: Other\n", "  - name: Other\n    limit: 5\n"));
  });

  it("edits the frontmatter and nothing else", () => {
    expect(editFrontmatter(NOTE, (y) => setIn(y, ["params", "month", "min"], 1))).toBe(
      NOTE.replace("    type: number # 1 to 12\n", "    type: number # 1 to 12\n    min: 1\n"),
    );
  });

  it("gives a note without frontmatter one", () => {
    expect(editFrontmatter("# T\n", (y) => setIn(y, ["type"], "query"))).toBe("---\ntype: query\n---\n# T\n");
    expect(editFrontmatter("\uFEFF# T\r\n", (y) => setIn(y, ["params", "month", "type"], "number"))).toBe(
      "\uFEFF---\r\nparams:\r\n  month:\r\n    type: number\r\n---\r\n# T\r\n",
    );
  });

  it("fills an empty frontmatter and an empty block", () => {
    expect(editFrontmatter("---\n---\nx\n", (y) => setIn(y, ["type"], "query"))).toBe("---\ntype: query\n---\nx\n");
    expect(editBaseBlock("```base\n```\n", 0, (y) => setIn(y, ["views", 0, "name"], "T"))).toBe("```base\nviews:\n  - name: T\n```\n");
  });

  it("edits a CRLF note's frontmatter", () => {
    // CRLF fences aren't base blocks to the engine (its fence pattern stops at \r), so only the frontmatter is tested here.
    expect(editFrontmatter("---\r\ntype: query\r\n---\r\nx\r\n", (y) => setIn(y, ["params"], {}))).toBe("---\r\ntype: query\r\nparams: {}\r\n---\r\nx\r\n");
  });

  it("refuses a block that isn't there", () => {
    expect(() => editBaseBlock(NOTE, 2, (y) => y)).toThrow(BaseYamlError);
  });
});
