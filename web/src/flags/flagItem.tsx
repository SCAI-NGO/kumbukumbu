// SPDX-License-Identifier: AGPL-3.0-or-later
import { Flag } from "lucide-react";
import type { MenuItem } from "../components/Menu";
import { isFlag, type FlagName } from "./api";
import FlagSwatches from "./FlagSwatches";

/**
 * A note's Flag in its menu (UX package spec §1): the swatch row, one click sets the flag and closes the menu. Where the
 * items are read as a list (the command palette), it is "Flag", which opens the Flag dialog.
 */
export const flagItem = (current: string | null | undefined, pick: (flag: FlagName | null) => void, open: () => void): MenuItem => ({
  label: "Flag",
  icon: Flag,
  group: "organise",
  needsConnection: true,
  onSelect: open,
  render: (close) => (
    <FlagSwatches
      value={isFlag(current) ? current : null}
      onPick={(flag) => {
        close();
        pick(flag);
      }}
    />
  ),
});
