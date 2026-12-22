// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { FilePlus } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { driveErrorText } from "../api/drives";
import { entryOf, useTree } from "../api/notes";
import { vaultOf } from "../api/paths";
import { sessionQuery } from "../api/publications";
import { secondaryButtonClass } from "../components/form";
import { useDialog } from "../hooks/useDialog";
import { useEditor } from "../state/editor";
import { collectFromDrop, collectFromInput, type Picked } from "../upload/collectFiles";
import { boundSentence, DEFAULT_MAX_FILE_BYTES } from "../upload/planUpload";
import { useHoldUpdates } from "../update/apply";
import { uploadToDrive, useRefreshDrive } from "./files";

type Item = { name: string; state: "waiting" | "sending" | "done" | "refused"; percent?: number; reason?: string };

/**
 * New files into a folder of a drive (writing to drives design §9), of any type and one after the other: each says what
 * became of it. A name that is there already is refused, as nothing on a drive is replaced by an upload, and nothing is
 * tried twice: where an answer was lost, the server's sentence says to look.
 */
export default function DriveUpload({ folder, dropped }: { folder: string; dropped: Picked[] | null }) {
  const { t } = useTranslation();
  const vault = vaultOf(folder);
  const tree = useTree(vault);
  const refresh = useRefreshDrive();
  const bound = useQuery({ ...sessionQuery, select: (s) => (s.maxFileBytes == null ? DEFAULT_MAX_FILE_BYTES : Number(s.maxFileBytes)) }).data ?? DEFAULT_MAX_FILE_BYTES;
  const [items, setItems] = useState<Item[] | null>(null);
  const busy = !!items?.some((i) => i.state === "waiting" || i.state === "sending");
  useHoldUpdates(busy);
  const close = () => !busy && useEditor.getState().setOverlay("none");
  const dialog = useDialog<HTMLDivElement>(close);

  const refusal = ({ path, file }: Picked) => {
    if (path.includes("/")) return t("drives.files.upload.inFolder");
    if (file.size > bound) return boundSentence(bound);
    if (entryOf(tree.data, `${folder}/${path}`)) return t("drives.files.upload.exists");
    return undefined;
  };

  async function send(picked: Picked[]) {
    if (!picked.length) return;
    setItems(picked.map((p) => ({ name: p.path, state: "waiting" })));
    const set = (at: number, change: Partial<Item>) => setItems((all) => all!.map((item, i) => (i === at ? { ...item, ...change } : item)));
    for (const [at, p] of picked.entries()) {
      const reason = refusal(p);
      if (reason) {
        set(at, { state: "refused", reason });
        continue;
      }
      set(at, { state: "sending", percent: 0 });
      try {
        await uploadToDrive(`${folder}/${p.path}`, p.file, (sent) => set(at, { percent: Math.floor(sent * 100) }));
        set(at, { state: "done" });
      } catch (err) {
        set(at, { state: "refused", reason: driveErrorText(err) });
      }
    }
    refresh(vault);
  }

  // Files dropped open this with them, sent once (StrictMode runs effects twice).
  const took = useRef(false);
  useEffect(() => {
    if (!dropped || took.current) return;
    took.current = true;
    void send(dropped);
  }, []);
  // The buttons the focus was on are gone once it runs, and Close comes back when it is through.
  useEffect(() => {
    if (items) (dialog.current?.querySelector<HTMLElement>("[data-autofocus]") ?? dialog.current)?.focus();
  }, [busy, !!items, dialog]);

  return (
    <div className="absolute inset-0 z-30 flex items-end justify-center bg-black/55 p-3 sm:items-center">
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="drive-upload-title"
        tabIndex={-1}
        onDragOver={(e: DragEvent) => {
          if (!items && e.dataTransfer.types.includes("Files")) e.preventDefault();
        }}
        onDrop={(e: DragEvent) => {
          if (items) return;
          e.preventDefault();
          void collectFromDrop(e.dataTransfer.items).then(send);
        }}
        className="k-sheet flex max-h-full w-full max-w-md flex-col gap-3 overflow-y-auto rounded-[16px] border border-line bg-surface p-[1.125rem]"
      >
        <header>
          <h2 id="drive-upload-title" className="text-[1.25rem] font-bold text-text">
            {t("upload.sheet.title")}
          </h2>
          <p className="font-mono text-[0.75rem] [overflow-wrap:anywhere] text-dim">{t("upload.sheet.into", { folder: folder.split("/").slice(1).join(" / ") })}</p>
        </header>
        {items ? (
          <ul role="status" className="flex flex-col gap-1.5">
            {items.map((item, i) => (
              <li key={i} className="flex flex-col">
                <span className="font-mono text-[0.78125rem] [overflow-wrap:anywhere] text-text">{item.name}</span>
                <span className={`text-[0.78125rem] ${item.state === "refused" ? "text-warning" : "text-muted"}`}>
                  {item.state === "waiting" ? t("drives.files.upload.waiting") : item.state === "sending" ? `${item.percent} %` : item.state === "done" ? t("drives.files.upload.done") : item.reason}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <>
            <p className="text-text-body">{t("drives.files.upload.help")}</p>
            <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-[10px] border border-line px-4 font-medium text-text focus-within:outline-2 focus-within:outline-accent">
              <input type="file" multiple className="sr-only" onChange={(e) => void send(collectFromInput(e.target.files ?? []))} />
              <FilePlus size={18} aria-hidden className="text-muted" />
              {t("upload.sheet.chooseFiles")}
            </label>
          </>
        )}
        {!busy && (
          <button type="button" data-autofocus onClick={close} className={secondaryButtonClass}>
            {t(items ? "common.close" : "common.cancel")}
          </button>
        )}
      </div>
    </div>
  );
}
