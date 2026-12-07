// SPDX-License-Identifier: AGPL-3.0-or-later
import { Download } from "lucide-react";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fileAtUrl, type FileAt } from "../api/paths";
import { fetchFile } from "../api/notes";
import { download } from "../data/exportUrl";
import { notOnDevice, OPENS_ONLINE } from "../offline/source";
import { schemes } from "../theme/schemes";
import type { TextLanguage } from "./textPreview";

// The lightbox is black in every colour scheme: its code takes the Kumbu scheme's colours, which read on black.
const kumbu = schemes.find((s) => s.id === "kumbu")!.tokens;
const codeColours = {
  "--code-keyword": kumbu.codeKeyword,
  "--code-string": kumbu.codeString,
  "--code-number": kumbu.codeNumber,
  "--code-name": kumbu.codeName,
  "--muted": kumbu.muted,
  "--warning": kumbu.warning,
} as CSSProperties;

/** Past this much text, it is shown plain: highlighting it would hold the page up. */
const MAX_HIGHLIGHTED = 256 * 1024;

type Highlight = (typeof import("./textHighlight"))["highlightText"];
// The highlighter (Lezer and the legacy modes) loads with the first file it highlights, not with the lightbox.
let highlighter: Highlight | null = null;
let loading: Promise<void> | null = null;

/** The text as spans with Lezer's tok-* classes in `language`, React elements from the parser's pieces: no HTML from a string. */
function useHighlighted(text: string, language: TextLanguage | null) {
  const wanted = !!language && text.length <= MAX_HIGHLIGHTED;
  const [highlight, setHighlight] = useState(() => highlighter);
  useEffect(() => {
    if (!wanted || highlight) return;
    let gone = false;
    loading ??= import("./textHighlight").then(
      (m) => void (highlighter = m.highlightText),
      () => void (loading = null),
    );
    void loading.then(() => !gone && setHighlight(() => highlighter));
    return () => void (gone = true);
  }, [wanted, highlight]);
  return useMemo(
    () => (wanted && highlight ? highlight(text, language!).map((p, i) => (p.classes ? <span key={i} className={p.classes}>{p.text}</span> : p.text)) : text),
    [wanted, highlight, text, language],
  );
}

/**
 * A file's bytes as UTF-8 text, fetched at `at`: null while it comes, "binary" when it isn't UTF-8 text, "failed" when
 * it can't be fetched. `path` is below `vault`.
 */
export function useFileText(vault: string, path: string, at: FileAt = {}) {
  const [state, setState] = useState<{ text: string } | "binary" | "failed" | null>(null);
  const { version, checkpoint } = at;

  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    void fetchFile(vault, path, { version, checkpoint }, "arrayBuffer", controller.signal)
      .then(({ data, response }) => {
        if (controller.signal.aborted) return;
        if (!response.ok || !data) return setState("failed");
        try {
          setState({ text: new TextDecoder("utf-8", { fatal: true }).decode(data as ArrayBuffer) });
        } catch {
          setState("binary");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("failed");
      });
    return () => controller.abort();
  }, [vault, path, version, checkpoint]);

  return state;
}

/**
 * A text file (a skill's, or one in a common text format such as YAML or JSON) as its text, in a `pre`: never
 * rendered, highlighted in `language` where one is given. A script, an HTML or an SVG file is data here; React sets it
 * as text, and no frame, object or object URL puts it on the page. The server serves a skill's file as `text/plain`
 * with a policy that forbids anything to run, as a second line. A file that isn't UTF-8 text shows `fallback`, where
 * one is given. `path` is below `vault`.
 */
export default function TextFile({ vault, path, at = {}, language = null, fallback }: { vault: string; path: string; at?: FileAt; language?: TextLanguage | null; fallback?: ReactNode }) {
  const { t } = useTranslation();
  const state = useFileText(vault, path, at);
  const highlighted = useHighlighted(typeof state === "object" && state ? state.text : "", language);
  if (state === "binary" && fallback) return <>{fallback}</>;

  const href = fileAtUrl(vault, path, at);
  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden px-3 pt-[4.5rem] pb-[5.5rem]">
      {state === "failed" || state === "binary" ? (
        <p role="alert" className="text-[0.875rem] text-[#a09d96]">
          {notOnDevice(`/${vault}/${path}`) ? OPENS_ONLINE : t("attachments.couldntRead")}
        </p>
      ) : (
        <pre
          tabIndex={0}
          aria-label={t("attachments.fileContent")}
          style={codeColours}
          className="min-h-0 flex-1 overflow-auto rounded-[10px] bg-[#1a1a1e] p-3 font-mono text-[0.8125rem] leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere] text-[#eceae4]"
        >
          {highlighted}
        </pre>
      )}
      {/* A button, as the lightbox's: no link names the file's path. */}
      <button
        type="button"
        onClick={() => download(`${href}${href.includes("?") ? "&" : "?"}download=1`)}
        className="flex items-center gap-2 self-start text-[0.875rem] text-[#f0a848] underline"
      >
        <Download size={16} aria-hidden />
        {t("attachments.download")}
      </button>
    </div>
  );
}
