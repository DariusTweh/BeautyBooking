import { getIdentity } from "@/lib/session";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client, userId } = await getIdentity();
  if (!userId || !/^dp_[A-Za-z0-9]{3,150}$/.test(id)) return new Response(null, { status: 404 });
  const { data, error } = await client.rpc("export_chargeback_evidence", { reference: id });
  if (error || !data) return new Response(null, { status: 404 });
  return new Response(JSON.stringify(data, null, 2), { headers: {
    "Content-Type": "application/json",
    "Content-Disposition": `attachment; filename="favored-evidence-${id}.json"`,
    "Cache-Control": "private, no-store",
  } });
}
