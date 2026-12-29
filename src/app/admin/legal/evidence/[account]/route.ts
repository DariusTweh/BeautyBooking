import { getIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

export async function GET(_: Request, { params }: { params: Promise<{ account: string }> }) {
  const { account } = await params;
  const { client, userId } = await getIdentity();
  if (!userId || !rowId.safeParse(account).success) return new Response(null, { status: 404 });
  const { data, error } = await client.rpc("favored_legal_staff", { command: "export", payload: { account } });
  if (error || !data) return new Response(null, { status: 404 });
  return new Response(JSON.stringify(data, null, 2), { headers: {
    "Content-Type": "application/json",
    "Content-Disposition": `attachment; filename="favored-legal-evidence-${account}.json"`,
    "Cache-Control": "private, no-store",
  } });
}
