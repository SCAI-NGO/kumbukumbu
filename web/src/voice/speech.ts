// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-aloud's text (voice spec, decision 9): a note's Markdown as the sentences a voice reads, block by block.
import type { TFunction } from "i18next";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { fileKindOf, titleOf } from "../api/paths";
import { remarkChartComments } from "../note/blocks/chartBlock";
import { calloutTypes, remarkCallouts } from "../note/callouts";
import { lineStart } from "../note/clickToSource";
import { maskedBody, remarkMaskedComments } from "../note/comments";
import { remarkHighlights } from "../note/highlights";
import { prepareMath, remarkRestoreDollars } from "../note/prepareMath";
import { remarkHideBlockIds } from "../reader/blockIds";
import { remarkTags } from "../tags/tags";

export type SpeechKind = "heading" | "paragraph" | "list" | "table" | "code" | "callout" | "quote" | "other";

/** What is read for one block: its text, and where the block is in the note, for the view to mark it. */
export interface SpeechSegment {
  text: string;
  kind: SpeechKind;
  /** The block's offsets in the note, `end` excluded. */
  start: number;
  end: number;
  /** The block's first and last 1-based lines, as the view's `data-line` and `data-line-end` name them. */
  line: number;
  endLine: number;
  /** A table's rows, each a sentence, read when its announcement is clicked. */
  rows?: string[];
}

// The parts of mdast read here.
interface MdNode {
  type: string;
  value?: string;
  lang?: string | null;
  alt?: string | null;
  checked?: boolean | null;
  children?: MdNode[];
  position?: { start: { line: number; column: number; offset?: number }; end: { line: number; column: number; offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
}

// As the view parses a note (MarkdownView), without what only draws: the same reading of comments, dollars, callouts,
// tags, highlights and block ids.
function parse(body: string, mask: string | null): MdNode {
  const prepared = prepareMath(body);
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkMath)
    .use(remarkRestoreDollars as never, { original: body })
    .use(remarkMaskedComments as never, { mask })
    .use(remarkChartComments as never)
    .use(remarkCallouts as never)
    .use(remarkTags as never)
    .use(remarkHideBlockIds as never)
    .use(remarkHighlights as never);
  return processor.runSync(processor.parse(prepared.source), body) as MdNode;
}

// As wikiLinks.ts finds them: `[[target#Heading|alias]]`, an embed with `!`.
const wikiLink = /(!?)\[\[([^[\]\n]+?)\]\]/g;

// Obsidian's size for an embedded image (`|300`, `|300x200`), which is no alt text.
const size = /^\d+(x\d+)?$/;

/** A wikilink's target and alias: `Work/Plan.md#Goals|the goals` → `Work/Plan.md`, `Goals`, `the goals`. */
function wikiParts(inner: string) {
  const bar = inner.indexOf("|");
  const target = (bar >= 0 ? inner.slice(0, bar) : inner).trim();
  const alias = bar >= 0 ? inner.slice(bar + 1).trim() : "";
  const hash = target.indexOf("#");
  return { path: hash >= 0 ? target.slice(0, hash) : target, sub: hash >= 0 ? target.slice(hash + 1).replace(/^\^/, "") : "", alias };
}

/** The name a wikilink is read by: its alias, else its note's name, else (`[[#Heading]]`) the heading. */
function wikiName(inner: string) {
  const { path, sub, alias } = wikiParts(inner);
  return alias || titleOf(path) || sub;
}

const isImage = (path: string) => fileKindOf(path, "") === "image";

// A sentence's end: Latin and CJK full stops, and what may end one as well.
const ended = /[.!?…:;。！？：]["'”’»)\]]*$/;

const names: Record<string, string> = {
  js: "JavaScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  jsx: "JSX",
  py: "Python",
  python: "Python",
  sh: "Shell",
  bash: "Bash",
  zsh: "Zsh",
  shell: "Shell",
  ps1: "PowerShell",
  powershell: "PowerShell",
  cs: "C#",
  csharp: "C#",
  cpp: "C++",
  "c++": "C++",
  rs: "Rust",
  rb: "Ruby",
  kt: "Kotlin",
  md: "Markdown",
  yml: "YAML",
  yaml: "YAML",
  json: "JSON",
  html: "HTML",
  css: "CSS",
  sql: "SQL",
  xml: "XML",
  php: "PHP",
  csv: "CSV",
  toml: "TOML",
};

/** How a code block's language is said: its usual name (`ts` → TypeScript), else the word capitalised. */
const languageName = (lang: string) => names[lang.toLowerCase()] ?? lang[0].toUpperCase() + lang.slice(1);

// Obsidian's callout aliases, by their type (`caution` → `warning`).
const calloutType = new Map(calloutTypes.flatMap(({ type, aliases }) => [type, ...aliases].map((name) => [name, type] as const)));

/**
 * The note's `markdown` as the segments read-aloud speaks, one a top-level block (one a list's item), in the
 * language of `t`. Blocks with nothing to say are left out.
 */
export function toSpeech(markdown: string, t: TFunction): SpeechSegment[] {
  const { body, mask } = maskedBody(markdown);
  const tree = parse(body, mask);

  const end = (text: string) => (text && !ended.test(text) ? text + t("voice.speech.end") : text);
  const join = (parts: string[]) => parts.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();

  const wikiText = (value: string) =>
    value.replace(wikiLink, (_, bang: string, inner: string) => {
      if (!bang) return wikiName(inner);
      const { path, alias } = wikiParts(inner);
      return isImage(path) ? (alias && !size.test(alias) ? alias : t("voice.speech.imageInline")) : wikiName(inner);
    });

  const inline = (nodes: MdNode[] = []): string =>
    nodes
      .map((node) => {
        switch (node.type) {
          case "text":
            return wikiText(node.value ?? "");
          case "inlineCode":
            return node.value ?? "";
          case "inlineMath":
            return t("voice.speech.formulaInline");
          case "image":
          case "imageReference":
            return node.alt || t("voice.speech.imageInline");
          case "tag":
            return inline(node.children).replace(/^#/, "").replaceAll("/", " ");
          case "break":
            return " ";
          case "html":
          case "footnoteReference":
            return "";
          default:
            return inline(node.children);
        }
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim();

  // A paragraph that is only an embed or an image is announced; with a chart comment above it, as a chart.
  const alone = (paragraph: MdNode): string | null => {
    const children = (paragraph.children ?? []).filter((c) => c.type !== "text" || c.value?.trim());
    if (children.length !== 1) return null;
    const [only] = children;
    if (only.type === "inlineMath") return t("voice.speech.formula");
    if (only.type === "image") return only.alt ? t("voice.speech.imageNamed", { name: only.alt }) : t("voice.speech.image");
    const embed = only.type === "text" ? /^!\[\[([^[\]\n]+?)\]\]$/.exec(only.value!.trim()) : null;
    if (!embed) return null;
    if (paragraph.data?.hProperties?.dataChart !== undefined) return t("voice.speech.chart");
    const { path, alias } = wikiParts(embed[1]);
    if (isImage(path)) return alias && !size.test(alias) ? t("voice.speech.imageNamed", { name: alias }) : t("voice.speech.image");
    return t("voice.speech.embedded", { name: wikiName(embed[1]) });
  };

  const code = (node: MdNode) => {
    const lang = node.lang?.trim() ?? "";
    if (lang === "mermaid") return t("voice.speech.diagram");
    if (lang === "chart") return t("voice.speech.chart");
    if (lang === "base") return t("voice.speech.query");
    if (lang === "math") return t("voice.speech.formula");
    const lines = t("voice.speech.lines", { count: node.value ? node.value.split("\n").length : 0 });
    return lang ? t("voice.speech.code", { language: languageName(lang), lines }) : t("voice.speech.codePlain", { lines });
  };

  const cells = (row: MdNode) => (row.children ?? []).map((cell) => inline(cell.children));

  const table = (node: MdNode) => {
    const [head, ...rows] = node.children ?? [];
    const headers = head ? cells(head) : [];
    const separator = t("voice.speech.separator");
    return {
      text: t("voice.speech.table", {
        rows: t("voice.speech.rows", { count: rows.length }),
        columns: t("voice.speech.columns", { count: headers.length }),
        headers: headers.filter(Boolean).join(separator),
      }),
      rows: rows.map((row, i) => {
        const said = cells(row).flatMap((value, c) => (value ? [join([headers[c] ?? "", value])] : []));
        return t("voice.speech.row", { n: i + 1, cells: said.join(separator) });
      }),
    };
  };

  const callout = (node: MdNode): string => {
    const [title, ...rest] = node.children ?? [];
    // The plugin keeps no type and names an untitled callout by it: both are in the callout's first line.
    const offset = node.position?.start.offset ?? 0;
    const head = /\[!([\w-]+)\][+-]?[ \t]*([^\n]*)/.exec(body.slice(offset).split("\n", 1)[0]);
    const raw = (head?.[1] ?? "note").toLowerCase();
    const type = calloutType.get(raw);
    const kind = type ? t(`voice.speech.kinds.${type}` as never) : raw[0].toUpperCase() + raw.slice(1);
    const titled = head?.[2]?.trim() ? inline(title.children) : "";
    const named = titled && titled.toLowerCase() !== kind.toLowerCase() && titled.toLowerCase() !== raw ? end(titled) : "";
    return t("voice.speech.callout", { kind, text: join([named, ...rest.flatMap(sentences)]) });
  };

  const item = (node: MdNode) => {
    const text = join((node.children ?? []).flatMap(sentences));
    if (node.checked === true) return t("voice.speech.done", { text });
    if (node.checked === false) return t("voice.speech.open", { text });
    return text;
  };

  // The sentences of a block, each ended.
  function sentences(node: MdNode): string[] {
    switch (node.type) {
      case "paragraph":
      case "heading":
        return [alone(node) ?? end(inline(node.children))];
      case "list":
        return (node.children ?? []).map(item);
      case "table":
        return [table(node).text];
      case "code":
        return [code(node)];
      case "math":
        return [t("voice.speech.formula")];
      case "blockquote":
        return node.data?.hProperties?.dataCallout ? [callout(node)] : (node.children ?? []).flatMap(sentences);
      case "html":
      case "thematicBreak":
      case "footnoteDefinition":
      case "definition":
        return [];
      default:
        return node.children ? node.children.flatMap(sentences) : [end(inline([node]))];
    }
  }

  const kindOf = (node: MdNode): SpeechKind => {
    switch (node.type) {
      case "heading":
      case "paragraph":
      case "list":
      case "table":
      case "code":
        return node.type;
      case "math":
        return "other";
      case "blockquote":
        return node.data?.hProperties?.dataCallout ? "callout" : "quote";
      default:
        return "other";
    }
  };

  const segment = (node: MdNode, kind: SpeechKind, text: string): SpeechSegment => {
    const { start: from, end: to } = node.position!;
    return {
      text,
      kind,
      start: lineStart(markdown, from.line) + from.column - 1,
      end: lineStart(markdown, to.line) + to.column - 1,
      line: from.line,
      endLine: to.line,
    };
  };

  return (tree.children ?? []).flatMap((node): SpeechSegment[] => {
    if (!node.position) return [];
    if (node.type === "list") return (node.children ?? []).flatMap((li) => (li.position ? [segment(li, "list", item(li))] : []));
    if (node.type === "table") {
      const { text, rows } = table(node);
      return [{ ...segment(node, "table", text), rows }];
    }
    const text = join(sentences(node));
    return text ? [segment(node, kindOf(node), text)] : [];
  }).filter((s) => s.text);
}

// A sentence and the space after it: Latin full stops count before a space or the end, CJK ones anywhere.
const sentence = /[^]+?(?:[.!?…]+["'”’»)\]]*(?=\s|$)|[。！？]+)\s*|[^]+$/g;

/**
 * Segments longer than `max` characters split into several with the same place, at sentences where they fit, else
 * at a space, else where `max` falls.
 */
export function chunk(segments: SpeechSegment[], max = 1000): SpeechSegment[] {
  return segments.flatMap((segment) => {
    if (segment.text.length <= max) return [segment];
    const parts: string[] = [];
    let current = "";
    const push = () => {
      if (current.trim()) parts.push(current.trim());
      current = "";
    };
    for (let piece of segment.text.match(sentence) ?? []) {
      if ((current + piece).trimEnd().length <= max) {
        current += piece;
        continue;
      }
      push();
      while (piece.trimEnd().length > max) {
        const space = piece.lastIndexOf(" ", max);
        const cut = space > 0 ? space : max;
        parts.push(piece.slice(0, cut).trim());
        piece = piece.slice(cut).trimStart();
      }
      current = piece;
    }
    push();
    return parts.map((text) => ({ ...segment, text }));
  });
}
