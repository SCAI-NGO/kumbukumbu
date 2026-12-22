// SPDX-License-Identifier: AGPL-3.0-or-later
import { FileText, Image, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useTree } from "../api/notes";
import { vaultOf } from "../api/paths";
import { Menu, type MenuItem } from "../components/Menu";
import { connectedOn, describeLevelOf, levels, type AiInfo, type AiLevel } from "./api";
import { Bee } from "./Bee";
import { LevelChip, useBlocked } from "./BeeMenu";
import { pdfLevelOf } from "./documents/api";
import { useResolvedFor } from "./Levels";

/**
 * The bee in the file viewer (understanding documents design §1): the AI actions on the file at `path`, as the note bar's
 * (`BeeMenu`) offers those on a note, its reasons for greying them included: an image is described, a PDF made notes of. What
 * a level resolves to is asked among the models that read pictures. `ready`: what every action names is known, the file's
 * version and a PDF's pages.
 */
export default function FileBee({ path, kind, info, ready, className, onDescribe, onNotes }: { path: string; kind: "image" | "pdf"; info: AiInfo; ready: boolean; className: string; onDescribe(level: AiLevel): void; onNotes(): void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  // The file's own Not for AI mark is in its vault's tree, which a viewer opened from a note hasn't asked for.
  useTree(vaultOf(path));
  const blocked = useBlocked(path);
  const { resolved } = useResolvedFor(path, true);
  const keyed = connectedOn(info);

  // The PDF's level is chosen in its dialog, so one without a model doesn't bar the way there.
  const lacking = (level: AiLevel) => !!resolved && (kind === "pdf" ? levels : [level]).every((l) => !resolved[l].name);

  const item = (id: string, label: string, icon: LucideIcon, level: AiLevel, run: (level: AiLevel) => void): MenuItem => {
    const why = blocked ?? (keyed && lacking(level) ? (resolved![level].reason ?? "") : null);
    return {
      id,
      label,
      icon,
      disabled: why !== null || (keyed && !ready),
      title: why ?? undefined,
      needsConnection: true,
      onSelect: () => (keyed ? run(level) : navigate("/settings/services/ai-actions")),
      after: keyed && <LevelChip level={level} resolved={resolved?.[level]} />,
    };
  };

  const items: MenuItem[] = [
    ...(keyed || blocked
      ? []
      : [{ id: "no-key", label: t("ai.menu.noKey"), icon: kind === "image" ? Image : FileText, onSelect() {}, render: () => <p className="max-w-64 px-1 text-sm text-text-body">{t("ai.menu.noKey")}</p> }]),
    kind === "image" ? item("describe", t("ai.describe.title"), Image, describeLevelOf(info), onDescribe) : item("pdf-notes", t("ai.documents.item"), FileText, pdfLevelOf(info), onNotes),
  ];

  return (
    <Menu label={t("ai.menu.label")} title={t("ai.menu.label")} items={items} placement="below" className={className}>
      {/* The viewer is black in every scheme: the bee keeps the amber that reads on it. */}
      <Bee className="text-[#f0a848]!" />
    </Menu>
  );
}
