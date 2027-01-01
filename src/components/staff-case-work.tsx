import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getIdentity } from "@/lib/session";
import { StaffCaseWorkControls } from "./staff-case-work-controls";
import { OperationalForm } from "./operational-forms";
import { issueProfessionalCaseWarning } from "@/app/operational-actions";

const details = z.object({
  assigned: z.boolean(), mine: z.boolean(), priority: z.string(), topic: z.string().nullable(), canChange: z.boolean(),
  activity: z.array(z.object({ id: z.number(), action: z.string(), at: z.string(), mine: z.boolean() })),
  notes: z.array(z.object({ id: z.string(), body: z.string(), at: z.string() })),
});

export type StaffCaseDetails = z.infer<typeof details>;

export async function StaffCaseWork({ id }: { id: string }) {
  const { client } = await getIdentity();
  const [{ data }, warning] = await Promise.all([
    client.rpc("favored_hq_case_work", { wanted: id, operation: randomUUID(), command: "read", value: "" }),
    client.rpc("favored_professional_case_warning", { wanted: id }),
  ]);
  const result = details.safeParse(data);
  if (!result.success) return null;
  const item = result.data;
  const decision = z.object({ issued_at: z.string().nullable() }).safeParse(warning.data);
  return <>
    <StaffCaseWorkControls id={id} item={item} operations={[randomUUID(),randomUUID(),randomUUID()]} />
    {decision.success && <section className="fv-card fv-stack">
      <h2>Professional accountability</h2>
      {decision.data.issued_at ? <p>Professional warning recorded.</p> : <details>
        <summary>Record a professional warning</summary>
        <OperationalForm action={issueProfessionalCaseWarning.bind(null,id,randomUUID())} label="Issue professional warning">
          <label className="fv-field">Findings and warning reason shared with the case participants
            <textarea name="reason" required maxLength={500} rows={3} />
          </label>
        </OperationalForm>
      </details>}
    </section>}
  </>;
}
