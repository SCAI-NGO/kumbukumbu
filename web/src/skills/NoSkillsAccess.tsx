// SPDX-License-Identifier: AGPL-3.0-or-later
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { api, call } from "../api/client";
import { useVaults } from "../api/notes";
import type { components } from "../api/schema";
import type { Right } from "../routes/accessForm";
import { isOver, RightsDialog } from "../routes/Connections";

type Connection = components["schemas"]["ConnectionView"];

const calloutClass = "flex flex-col gap-3 rounded-[12px] border border-warning/40 bg-warning/10 p-4 text-sm text-text";
// The callout's one thing to do, in the accent at its own width (spec §0.9).
const giveClass = "min-h-11 self-start rounded-[10px] bg-accent px-4 font-medium text-on-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * A callout for each of `names`, the keys and connections the server names as having no access to the vault Skills
 * (UX package spec §11.11). A connection's offers "Give it read access…": its rights dialog with Skills at Read. A key's
 * vaults are set when it is made, so a key's leads to the API keys instead. The connections are asked only when there
 * is a name to look up.
 */
export default function NoSkillsAccess({ names }: { names: readonly string[] }) {
  const { t } = useTranslation();
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => call(api.GET("/api/connections")), enabled: names.length > 0 });
  const vaults = useVaults();
  const [giving, setGiving] = useState<Connection | null>(null);
  if (names.length === 0) return null;
  const skills = vaults.data?.find((v) => v.kind === "skills")?.name ?? "Skills";
  // The server names them, not their ids: a live connection of that name without the vault is the one it means.
  const connectionOf = (name: string) => connections.data?.find((c) => c.name === name && !isOver(c) && !(skills in c.vaults));

  return (
    <>
      {names.map((name) => {
        const connection = connectionOf(name);
        return (
          <div key={name} role="note" className={calloutClass}>
            <p>
              {t("skills.noAccess.cantSee", { name, vault: skills })}
              {!connection && connections.data && ` ${t("skills.noAccess.keyVaults")}`}
            </p>
            {connection ? (
              <button type="button" onClick={() => setGiving(connection)} className={giveClass}>
                {t("skills.noAccess.giveRead")}
              </button>
            ) : (
              connections.data && (
                <Link to="/settings/access/keys" replace className="self-start text-accent-text underline underline-offset-[3px]">
                  {t("skills.noAccess.openKeys")}
                </Link>
              )
            )}
          </div>
        );
      })}
      {giving && <RightsDialog connection={giving} proposed={{ ...(giving.vaults as Record<string, Right>), [skills]: "read" }} onClose={() => setGiving(null)} />}
    </>
  );
}
