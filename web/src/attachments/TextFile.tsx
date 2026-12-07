// SPDX-License-Identifier: AGPL-3.0-or-later
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileAtUrl, type FileAt } from "../api/paths";
import { fetchFile } from "../api/notes";
import { download } from "../data/exportUrl";
import { notOnDevice, OPENS_ONLINE } from "../offline/source";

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
 * A text file of a skill's folder as its text, in a `pre`: never rendered. A script, an HTML or an SVG file is data
 * here; React sets it as text, and no frame, object or object URL puts it on the page. The server serves it as
 * `text/plain` with a policy that forbids anything to run, as a second line. `path` is below `vault`.
 */
export default function TextFile({ vault, path, at = {} }: { vault: string; path: string; at?: FileAt }) {
  const { t } = useTranslation();
  const state = useFileText(vault, path, at);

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
          className="min-h-0 flex-1 overflow-auto rounded-[10px] bg-[#1a1a1e] p-3 font-mono text-[0.8125rem] leading-[1.5] whitespace-pre-wrap [overflow-wrap:anywhere] text-[#eceae4]"
        >
          {typeof state === "object" && state?.text}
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
