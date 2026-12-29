import { readLegal } from "@/lib/legal-server";

export async function GET(_: Request, { params }: { params: Promise<{ slug: string; version: string }> }) {
  const { slug, version } = await params;
  const documents = await readLegal();
  if (!documents) return new Response(null, { status: 503 });
  const agreement = documents.find(document => document.slug === slug && document.version === version);
  if (!agreement?.body) return new Response(null, { status: 404 });

  return new Response(`${agreement.title}\nVersion ${version}\nEffective ${agreement.effective_at}\n\n${agreement.body}\n`, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="favored-${slug}-${version}.txt"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
