import assert from "node:assert/strict";
import test from "node:test";
import { toggleServiceOption, validOptionSelection } from "../../src/lib/service-templates.ts";

test("choosing a new alternative replaces only the selection from that group", () => {
  const groups = [
    { name: "Length", min: 1, max: 1, ids: ["waist", "ankle"] },
    { name: "Curl material", min: 0, max: 1, ids: ["human", "synthetic"] },
  ];
  assert.deepEqual(toggleServiceOption(groups, ["waist", "human", "beads"], "ankle", true),
    ["human", "beads", "ankle"]);
  assert.equal(validOptionSelection(groups, ["human", "beads"]), false);
  assert.equal(validOptionSelection(groups, ["ankle", "human", "synthetic"]), false);
  assert.equal(validOptionSelection(groups, ["ankle", "human", "beads"]), true);
});
