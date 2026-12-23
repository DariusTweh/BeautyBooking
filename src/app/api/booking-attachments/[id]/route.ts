import { getIdentity } from "@/lib/session";
import { rowId } from "@/lib/validation";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { client, userId } = await getIdentity();
  if (!userId || !rowId.safeParse(id).success) return new Response(null, { status: 404 });
  const { data, error } = await client.rpc("attachment_read", { wanted: id });
  if (error || !data || typeof data !== "object" || Array.isArray(data) ||
    typeof data.content !== "string" || (data.type !== "image/png" && data.type !== "image/jpeg"))
    return new Response(null, { status: 404 });
  const extension = data.type === "image/png" ? "png" : "jpg";
  return new Response(Uint8Array.from(Buffer.from(data.content,"base64")), { headers: {
    "Content-Type": data.type, "Content-Disposition": `attachment; filename="booking-image.${extension}"`,
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
  } });
}
