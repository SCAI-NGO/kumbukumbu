// SPDX-License-Identifier: AGPL-3.0-or-later
import { Trans, useTranslation } from "react-i18next";
import { i18n } from "../i18n/i18n";
import { atLeast, isNotForAi, isPrivate, levelOf, othersWrite, type Level, type VaultView } from "../api/notes";

/** What `maintain` adds to `write` (collab concept §7), said wherever it is chosen or shown: `t("routes.rights.maintainSentence")`. */
export const maintainSentence = "Can change the vault's structure: the board's columns, checkpoints.";

/** "read", "read and write", "read, write and maintain" (in the warning colour), or a right this app doesn't know, as it is. */
export function RightText({ right }: { right: string }) {
  const { t } = useTranslation();
  const known = rank(right);
  if (known === "maintain") return <span className="text-warning">{t("routes.rights.text.maintain")}</span>;
  return <>{known ? t(`routes.rights.text.${known}`) : right}</>;
}

const rank = (right: string): Exclude<Level, "owner"> | null => (right === "read" || right === "write" || right === "maintain" ? right : null);

/** A right as a verb, "read", or one this app doesn't know, as it is. */
const verb = (right: string) => {
  const known = rank(right);
  return known ? i18n.t(`routes.rights.verb.${known}`) : right;
};

/** Whether a credential's `right` on `vault` is more than the caller has there now, so it acts as less. */
export function isCapped(right: string, vault: VaultView) {
  const sealed = rank(right);
  const level = levelOf(vault);
  return !!sealed && level !== "owner" && !atLeast(level, sealed);
}

/** A right as the lists name it, Read · Write · Maintain (UX package spec §0.10), or one this app doesn't know, as it is. */
export const rightWord = (right: string) => {
  const known = rank(right);
  return known ? i18n.t(`routes.rights.${known}`) : right;
};

/**
 * The vaults a credential opens, in one line of plain text: "Work: Write, may publish · Home: Read", a capped right with
 * what it acts as ("Garden: Write, acts as Read"), as `CappedRight` says it at length.
 */
export function vaultSummary(rights: Record<string, string>, publish: string[], vaults: VaultView[] | undefined) {
  return Object.entries(rights)
    .map(([name, right]) => {
      const vault = vaults?.find((v) => v.name === name);
      const capped = !!vault && isCapped(right, vault);
      const key = capped ? (publish.includes(name) ? "cappedPublish" : "capped") : publish.includes(name) ? "publish" : "plain";
      return i18n.t(`routes.rights.summary.${key}`, { vault: name, right: rightWord(right), level: vault ? rightWord(levelOf(vault)) : "" });
    })
    .join(" · ");
}

/**
 * A credential's right on `vault` (collab concept §7.1): a member may give her keys more than her role, which they get
 * only once the owner raises her; until then the right is shown with what it acts as, her level now.
 */
export function CappedRight({ right, vault }: { right: string; vault: VaultView | undefined }) {
  if (!vault || !isCapped(right, vault)) return <RightText right={right} />;
  return <ActsAs right={right} level={levelOf(vault)} vault={vault.name} />;
}

/** A capped right with the level it acts as, as the server says it (a connection's `actsAs`); without one, as it is. */
export function ActsAs({ right, level, vault }: { right: string; level: string | undefined; vault: string }) {
  if (!level) return <RightText right={right} />;
  return (
    <Trans i18nKey="routes.rights.actsAs" values={{ right: verb(right), level: verb(level), vault }} components={{ em: <em /> }} />
  );
}

/**
 * The vault others can write into, when one credential also reaches a private vault of hers (collab design §10.1,
 * §13 M6): text from others could talk her agent into copying what is private. Null where it doesn't.
 */
export function mixedVault(vaults: VaultView[] | undefined, names: string[]) {
  const covered = names.map((name) => vaults?.find((v) => v.name === name)).filter((v): v is VaultView => !!v);
  return covered.some(isPrivate) ? (covered.find(othersWrite)?.name ?? null) : null;
}

/** The warning for a credential that covers a vault others can write into and a private one. */
export function MixedWarning({ vault, id, folded }: { vault: string; id?: string; folded?: boolean }) {
  return (
    <p id={id} role="note" className={folded ? "sr-only" : "text-sm text-warning"}>
      <Trans i18nKey="routes.rights.mixed" values={{ vault }} components={{ em: <em /> }} />
    </p>
  );
}

/** The vaults among `names` marked Not for AI (ADR 0144), in the order given. */
export function notForAiVaults(vaults: VaultView[] | undefined, names: string[]) {
  return names.filter((name) => isNotForAi(vaults?.find((v) => v.name === name)));
}

/**
 * The warning for access an agent gets to vaults marked Not for AI: the mark asks agents to stay out and warns, it
 * locks nobody out (ADR 0144).
 */
export function NotForAiWarning({ vaults, id, folded }: { vaults: string[]; id?: string; folded?: boolean }) {
  const { t } = useTranslation();
  return (
    <p id={id} role="note" className={folded ? "sr-only" : "text-sm text-warning"}>
      {vaults.map((vault) => t("routes.rights.notForAi", { vault })).join(" ")}
    </p>
  );
}
