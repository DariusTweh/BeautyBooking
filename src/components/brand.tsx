import Link from "next/link";
import Image from "next/image";
import { site } from "@/lib/site";

export function Brand() {
  return (
    <Link href="/" className="wordmark">
      {site.logo
        ? <Image src={site.logo} alt="" width={28} height={28} unoptimized />
        : <span className="brand-mark" aria-hidden="true">✦</span>}
      {site.name}
    </Link>
  );
}
