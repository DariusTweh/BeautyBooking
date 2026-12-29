import { legalScopes } from "@/lib/legal";
import { readLegal } from "@/lib/legal-server";

export async function GET(request: Request) {
  const scope = legalScopes.safeParse(new URL(request.url).searchParams.get("scope"));
  if (!scope.success) return new Response(null, { status: 400 });
  const documents = await readLegal(scope.data);
  return Response.json(documents, { status: documents ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
