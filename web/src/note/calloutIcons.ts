// SPDX-License-Identifier: AGPL-3.0-or-later
import { Bug, Check, CircleCheck, CircleHelp, ClipboardList, Flame, Info, List, MessageCircle, MessageSquareText, Pencil, Quote, TriangleAlert, X, Zap, type LucideIcon } from "lucide-react";

const icons: Record<string, LucideIcon> = {
  note: Pencil,
  abstract: ClipboardList,
  info: Info,
  todo: CircleCheck,
  tip: Flame,
  success: Check,
  question: CircleHelp,
  warning: TriangleAlert,
  failure: X,
  danger: Zap,
  bug: Bug,
  example: List,
  quote: Quote,
  comment: MessageCircle,
};

/** A callout type's icon, as Callout ▾ and the completion after `> [!` show it. */
export const calloutIcon = (type: string): LucideIcon => icons[type] ?? MessageSquareText;

/** `question` → `Question`. */
export const calloutName = (type: string) => type[0].toUpperCase() + type.slice(1);
