// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { rehypeTableFoot, remarkTableFormats } from "./remarkTableFormats";

const show = (source: string) =>
  render(<ReactMarkdown remarkPlugins={[remarkGfm, [remarkTableFormats, { locale: "en-GB" }]]}>{source}</ReactMarkdown>).container;

describe("a table's formats in Read mode", () => {
  it("hides the settings comment and shows the body's raw values formatted, the header and other cells as written", () => {
    const view = show("<!-- kumbu:table\nformats:\n  Price: currency:EUR\n  On: date\n-->\n| Price | On | Note |\n|--:|---|---|\n| 1234.5 | 2026-11-29 | 3 |\n| about 3 | | x |");
    expect(view.textContent).not.toContain("kumbu:table");
    expect([...view.querySelectorAll("td")].map((td) => td.textContent)).toEqual(["€1,234.50", "29 Nov 2026", "3", "about 3", "", "x"]);
    expect(view.querySelector("th")?.textContent).toBe("Price");
  });

  it("leaves a comment that isn't above a table, or isn't settings, alone", () => {
    const view = show("<!-- kumbu:table\nformats:\n  a: number\n-->\n\n| a |\n|---|\n| 1.5 |");
    expect(view.querySelector("td")?.textContent).toBe("1.5");
  });
});

const showComputed = (source: string) =>
  render(
    <ReactMarkdown remarkPlugins={[remarkGfm, [remarkTableFormats, { locale: "en-GB", now: "2026-11-30T12:00:00" }]]} rehypePlugins={[rehypeTableFoot]}>
      {source}
    </ReactMarkdown>,
  ).container;

describe("a table's formulas in Read mode", () => {
  const sheet = [
    "<!-- kumbu:table",
    "formats:",
    "  Balance: number:2",
    "formulas:",
    '  Balance: "(prev.Balance || 0) + Hours - Target"',
    "  Wrong: \"Hourz\"",
    "summaries:",
    "  Hours: Sum",
    "  Day: Filled",
    "-->",
    "| Day | Hours | Target | Balance | Wrong |",
    "|---|--:|--:|--:|---|",
    "| 1 | 8 | 7.7 | 9 | |",
    "| 2 | 7 | 7.7 | | |",
    "^december",
  ].join("\n");

  it("shows the computed values formatted, not the cells' text", () => {
    const view = showComputed(sheet);
    const balance = [...view.querySelectorAll("tbody tr")].map((tr) => tr.querySelectorAll("td")[3].textContent);
    expect(balance).toEqual(["0.30", "-0.40"]);
  });

  it("shows the summary row as the table's foot, and hides the block id's row", () => {
    const view = showComputed(sheet);
    expect(view.querySelectorAll("tbody tr")).toHaveLength(2);
    expect([...view.querySelectorAll("tfoot td")].map((td) => td.textContent)).toEqual(["2", "15", "", "", ""]);
    expect(view.textContent).not.toContain("^december");
  });

  it("shows an error as ⚠ with its message as the title", () => {
    const marker = showComputed(sheet).querySelector("tbody tr td:nth-child(5) span");
    expect(marker?.textContent).toBe("⚠");
    expect(marker?.getAttribute("title")).toBe("No column 'Hourz'");
  });
});
