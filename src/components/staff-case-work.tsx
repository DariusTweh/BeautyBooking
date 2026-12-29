import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getIdentity } from "@/lib/session";
import { StaffCaseWorkControls } from "./staff-case-work-controls";

const details = z.object({
  assigned: z.boolean(), mine: z.boolean(), priority: z.string(), topic: z.string().nullable(), canChange: z.boolean(),
  activity: z.array(z.object({ id: z.number(), action: z.string(), at: z.string(), mine: z.boolean() })),
  notes: z.array(z.object({ id: z.string(), body: z.string(), at: z.string() })),
});

export type StaffCaseDetails = z.infer<typeof details>;

export async function StaffCaseWork({ id }: { id: string }) {
  const { client } = await getIdentity();
  const { data } = await client.rpc("favored_hq_case_work", { wanted: id, operation: randomUUID(), command: "read", value: "" });
  const result = details.safeParse(data);
  if (!result.success) return null;
  const item = result.data;
  return <StaffCaseWorkControls id={id} item={item} operations={[randomUUID(),randomUUID(),randomUUID()]} />;
}
