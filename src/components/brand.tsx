import Link from "next/link";
import Image from "next/image";

export function Brand() {
  return <Link href="/" className="wordmark favored-wordmark" aria-label="Favored home">
    <span>
      <Image src="/brand/favored-wordmark.png" alt="" width={2048} height={2048} sizes="185px" loading="eager" />
    </span>
  </Link>;
}
