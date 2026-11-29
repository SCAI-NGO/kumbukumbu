// SPDX-License-Identifier: AGPL-3.0-or-later
import { render } from "@testing-library/react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { remarkTableFormats } from "./remarkTableFormats";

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
