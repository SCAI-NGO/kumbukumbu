// SPDX-License-Identifier: AGPL-3.0-or-later
import { useVaultIcon } from "../api/vaultIcons";

/**
 * Her emoji for a vault, beside its name wherever it is chosen or found (vault icons design §2.3); nothing where it has
 * none, as a placeholder would make every vault look alike again. Hidden from screen readers: the name says it.
 */
export default function VaultIcon({ vault, className = "" }: { vault: string | null | undefined; className?: string }) {
  const icon = useVaultIcon(vault);
  if (!icon) return null;
  return (
    <span aria-hidden data-vault-icon className={`flex-none leading-none ${className}`}>
      {icon}
    </span>
  );
}
