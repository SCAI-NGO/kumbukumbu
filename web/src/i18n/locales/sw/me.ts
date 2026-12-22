// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Messages } from "../../types";
import type en from "../en/me";

export default {
  window: { title: "Mimi", whatsOn: "Yanayokuja", tasks: "Kazi", published: "Yaliyochapishwa", callouts: "Callouts", proposals: "Mabadiliko ya mawakala", accessHistory: "Historia ya ufikiaji", activity: "Shughuli", jobs: "Kazi za chinichini" },
  access: {
    noLongerShared: "Halishirikiwi nawe tena",
    vaults: "Maghala",
    allVaults: "Maghala yote",
    titleAll: "Historia ya ufikiaji",
    title: "Ufikiaji",
    things: "matukio",
    empty: "Wanaojiunga, wanaoondoka au wanaobadilisha jukumu katika {{vault}} wataonekana hapa.",
    emptyAll: "Wanaojiunga, wanaoondoka au wanaobadilisha jukumu katika ghala linaloshirikiwa wataonekana hapa.",
  },
} satisfies Messages<typeof en>;
