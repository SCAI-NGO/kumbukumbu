// SPDX-License-Identifier: AGPL-3.0-or-later
import { useSourceType } from "../api/notes";
import SourceMark from "./SourceMark";

/** The source's mark of the note at `path`, for a list whose rows don't say what a note is; nothing beside her own notes.
 * From what the vault's tree holds already, asking nothing more. */
export default function NoteMark({ path }: { path: string }) {
  const type = useSourceType(path);
  return type && <SourceMark type={type} />;
}
