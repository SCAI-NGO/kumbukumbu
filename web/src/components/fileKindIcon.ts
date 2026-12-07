// SPDX-License-Identifier: AGPL-3.0-or-later
import { File, FileBraces, FileCode, FileCog, FileSpreadsheet, FileText, FileType, Folder, Image, type LucideIcon } from "lucide-react";
import type { FileKind } from "../api/paths";
import { isCsvPath } from "../attachments/csvPreview";
import { textFormatOf, type TextFormat } from "../attachments/textPreview";

/** The icon of a file by what it holds, wherever files are listed: tree, chips, trash, activity. */
/** What stands for a file of kind `file` where another would be drawn (files spec, decision 5): the lightbox, a comparison. */
export const noPreviewText = "No preview for this file";

export const fileKindIcon: Record<FileKind, LucideIcon> = { note: FileText, image: Image, pdf: FileType, folder: Folder, text: FileCode, file: File };

const formatIcon: Record<TextFormat, LucideIcon> = { code: FileCode, data: FileBraces, config: FileCog, plain: FileText };

/**
 * The icon of the file at `path` of kind `kind`: a file the lightbox shows as its text or as a table says which
 * (code, data such as JSON, settings such as YAML, a table, plain text) where its kind alone would be a bare page.
 */
export function fileIcon(path: string, kind: FileKind): LucideIcon {
  if (kind !== "file" && kind !== "text") return fileKindIcon[kind];
  if (isCsvPath(path)) return FileSpreadsheet;
  const format = textFormatOf(path);
  return format ? formatIcon[format] : fileKindIcon[kind];
}
