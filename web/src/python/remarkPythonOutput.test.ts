// SPDX-License-Identifier: AGPL-3.0-or-later
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { codeHash } from "./provenance";
import { remarkChartComments } from "../note/blocks/chartBlock";
import { remarkPythonOutput } from "./remarkPythonOutput";

const html = (source: string) => renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkPythonOutput] }, source));
const kept = "```output\n1\n```\n\n| a |\n| --- |\n| 1 |\n\n![Figure 1](B-output-1-1.png)\n\n<!-- end of output, ran 2026-12-06T23:05:41Z -->";

describe("remarkPythonOutput", () => {
  it("frames a kept output under its block, the marker gone", () => {
    const out = html(`\`\`\`python\n1\n\`\`\`\n\n${kept}\n\nAfter\n`);
    expect(out.replace(/^<link [^>]*>/, "")).toMatch(/^<pre><code class="language-python" data-kept="true">1\n<\/code><\/pre>\n<div data-python-output="" data-ran="2026-12-06T23:05:41Z"><pre><code class="language-output">1\n<\/code><\/pre>\n?<table>.*<\/table>\n?<p><img src="B-output-1-1.png" alt="Figure 1"\/><\/p><\/div>\n<p>After<\/p>$/s);
    expect(out).not.toContain("end of output");
  });

  it("reads a marker from before 1.0 without a time", () => {
    const out = html("```python\n1\n```\n\n```output\n1\n```\n\n<!-- end of output -->\n");
    expect(out).toContain('<div data-python-output=""><pre>');
    expect(out).not.toContain("data-ran");
    expect(out).not.toContain("end of output");
  });

  it("frames a fence without its marker alone, and leaves what follows", () => {
    const out = html("```python\n1\n```\n\n```output\n1\n```\n\n| mine |\n| --- |\n| x |\n\nText\n");
    expect(out).toMatch(/<div data-python-output=""><pre><code class="language-output">1\n<\/code><\/pre><\/div>\n<table>/);
  });

  it("stops at the person's own paragraph: a marker past it is not the output's", () => {
    const out = html("```python\n1\n```\n\n```output\n1\n```\n\nMine\n\n<!-- end of output -->\n");
    expect(out).toMatch(/<\/pre><\/div>\n<p>Mine<\/p>/);
  });

  it("leaves an output fence that follows no python block, and a python block without output", () => {
    expect(html("Text\n\n```output\n1\n```\n")).not.toContain("data-python-output");
    expect(html("```python\n1\n```\n\nText\n")).not.toContain("data-kept");
  });

  it("finds the block in a quote and a list item", () => {
    expect(html("> ```python\n> 1\n> ```\n>\n> ```output\n> 1\n> ```\n>\n> <!-- end of output -->\n")).toContain("data-python-output");
    expect(html("- ```python\n  1\n  ```\n\n  ```output\n  1\n  ```\n\n  <!-- end of output -->\n")).toContain("data-python-output");
  });

  it("hands the view a new marker as it is, and the hash of the block's code now (ADR 0105)", () => {
    const marker = "<!-- end of output, ran 2026-12-07T21:04:11Z, code 3f9a1c2e7b4d5a60, read /W/a.csv@v1 -->";
    const out = html(`> \`\`\`python\n> x = 1\n> \`\`\`\n>\n> \`\`\`output\n> 1\n> \`\`\`\n>\n> ${marker}\n`);
    expect(out).toContain(`data-marker="${marker.replace(/>/g, "&gt;").replace(/</g, "&lt;")}"`);
    expect(out).toContain(`data-code-now="${codeHash("x = 1")}"`);
  });
});

describe("a kept chart (ADR 0113)", () => {
  it("frames the chart's table, its block id and its chart block as the block's output", () => {
    const chartKept = "```output\n```\n\n| t | T |\n| --- | --- |\n| 0 | 1 |\n\n^abc123\n\n<!-- kumbu:chart\ntype: xy\n-->\n![[N#^abc123]]\n\n<!-- end of output -->";
    const out = renderToStaticMarkup(
      createElement(Markdown, { remarkPlugins: [remarkGfm, remarkChartComments, remarkPythonOutput] }, `\`\`\`python\n1\n\`\`\`\n\n${chartKept}\n\nAfter\n`),
    );
    expect(out).toMatch(/<div data-python-output="">.*<table>.*<p>\^abc123<\/p>.*<p data-chart="\[&quot;type: xy&quot;\]">!\[\[N#\^abc123\]\]<\/p><\/div>\n<p>After<\/p>/s);
    expect(out).not.toContain("end of output");
  });
});
