// SPDX-License-Identifier: LGPL-3.0-or-later
// checkArgument, which a form shows next to a field; what a call refuses is in the conformance cases.
import { describe, expect, it } from "vitest";
import { QueryNote } from "../src/query/note";
import { Properties } from "../src/query/properties";
import { Query, checkArgument } from "../src/query/query";

const content = "---\ntype: query\nparams:\n  month:\n    type: number\n    min: 1\n    max: 12\n  kind:\n    type: text\n    options: [task, event]\n  at:\n    type: number\n    max: 3\n---\n```base\n```\n";
const [month, kind, at] = Query.read(new QueryNote("Q.md", content, Properties.read(content))).params;

describe("checkArgument", () => {
  it("is null for values a call takes", () => {
    expect(checkArgument(month!, ["12"])).toBeNull();
    expect(checkArgument(kind!, ["task"])).toBeNull();
  });

  it("is the message a call would refuse a value with", () => {
    expect(checkArgument(month!, ["13"])).toBe("'13' is no value for the parameter 'month': it is from 1 to 12.");
    expect(checkArgument(at!, ["4"])).toBe("'4' is no value for the parameter 'at': it is at most 3.");
    expect(checkArgument(month!, ["twelve"])).toBe("'twelve' is no value for the parameter 'month', number.");
    expect(checkArgument(kind!, ["meeting"])).toBe("'meeting' is no value for the parameter 'kind': it is one of task, event.");
    expect(checkArgument(month!, ["1", "2"])).toBe("The parameter 'month' takes one value, not 2.");
  });

  it("gives the range with the parameter", () => {
    expect([month!.min, month!.max, kind!.min, at!.min, at!.max]).toEqual([1, 12, null, null, 3]);
  });
});
