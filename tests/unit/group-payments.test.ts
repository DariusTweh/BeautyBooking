import assert from "node:assert/strict";
import { test } from "node:test";
import { allocateGroupProcessingFee } from "../../src/lib/stripe-sandbox/group-release.ts";

test("group processing fees apportion exactly once across guests and the single protection line", () => {
  const lines=[
    {guest_id:null,phase:"protection",cents:1299},
    ...Array.from({length:6},(_,i)=>({guest_id:String(i),phase:"deposit",cents:5000})),
  ];
  const fees=allocateGroupProcessingFee(lines,1187);
  assert.equal(fees.length,7);
  assert.equal(fees.reduce((sum,part)=>sum+part,0),1187);
  assert.equal(lines.reduce((sum,line)=>sum+line.cents,0),31299);
  assert.ok(fees.every((part,i)=>part>=0 && part<=lines[i].cents));
  assert.deepEqual(allocateGroupProcessingFee(lines,1187),fees);
  assert.throws(()=>allocateGroupProcessingFee(lines,31300));
});
