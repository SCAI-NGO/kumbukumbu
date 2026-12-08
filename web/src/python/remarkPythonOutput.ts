// SPDX-License-Identifier: AGPL-3.0-or-later
// Kept output as the block's own in Read mode (Python read mode spec §3): what Keep output wrote right after a python
// block, from its ```output fence through its end marker, in one node the view frames under the block.
import { endMarker } from "./keepOutput";
import { codeHash } from "./provenance";

interface Node {
  type: string;
  lang?: string | null;
  value?: string;
  children?: Node[];
  position?: { start: unknown; end: unknown };
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

const isPython = (n: Node | undefined) => n?.type === "code" && (n.lang === "python" || n.lang === "py");
const isOutput = (n: Node | undefined) => n?.type === "code" && n.lang === "output";
/** A paragraph of image links only, as Keep output writes its figures (one per line). */
const isImages = (n: Node | undefined) =>
  n?.type === "paragraph" && !!n.children?.some((c) => c.type === "image") && n.children.every((c) => c.type === "image" || (c.type === "text" && c.value?.trim() === ""));

const paragraphText = (n: Node | undefined) => (n?.type === "paragraph" && n.children?.every((c) => c.type === "text") ? n.children.map((c) => c.value ?? "").join("") : null);
/** A kept chart's block id under its table, and the embed its chart block draws (ADR 0113; the comment is already on it). */
const isBlockId = (n: Node | undefined) => /^\^[A-Za-z0-9-]+\s*$/.test(paragraphText(n) ?? "");
const isChartEmbed = (n: Node | undefined) => n?.type === "paragraph" && n.data?.hProperties?.dataChart !== undefined;

/**
 * A remark plugin, before the wiki links (which show raw HTML as text): a python block's kept output, the fence right
 * after it and, where its end marker follows past only the tables and figure links a keep writes, those and the marker,
 * becomes one `div` with `data-python-output` (and `data-ran`, the run's time the marker names; a marker that says
 * more, ADR 0105, also as `data-marker`, with the hash of the block's code now as `data-code-now`); the marker itself
 * goes. The block gets `data-kept`, so the view joins the two. A fence without its marker is framed alone, as a keep
 * would take it alone (keepOutput.replaceOutput).
 */
export function remarkPythonOutput() {
  return (tree: Node) => {
    const walk = (parent: Node) => {
      const children = parent.children;
      if (!children) return;
      for (let i = 0; i < children.length; i++) {
        const block = children[i]!;
        walk(block);
        if (!isPython(block) || !isOutput(children[i + 1])) continue;
        let last = i + 1;
        let ran: string | null = null;
        let more: Record<string, string> = {};
        let k = i + 2;
        while (children[k]?.type === "table" || isImages(children[k]) || isBlockId(children[k]) || isChartEmbed(children[k])) k++;
        const end = children[k]?.type === "html" ? endMarker(children[k]!.value ?? "") : null;
        if (end) {
          last = k - 1;
          ran = end.ran;
          if (end.code !== null || end.with.length > 0 || end.read.length > 0) more = { dataMarker: children[k]!.value!.trim(), dataCodeNow: codeHash(block.value ?? "") };
        }
        const taken = children.slice(i + 1, last + 1);
        const output: Node = {
          type: "pythonOutput",
          children: taken,
          data: { hName: "div", hProperties: { dataPythonOutput: "", ...(ran ? { dataRan: ran } : {}), ...more } },
          position: { start: taken[0]!.position?.start, end: (end ? children[k]! : taken.at(-1)!).position?.end },
        };
        block.data = { ...block.data, hProperties: { ...block.data?.hProperties, dataKept: true } };
        children.splice(i + 1, (end ? k : last) - i, output);
        i++;
      }
    };
    walk(tree);
  };
}
