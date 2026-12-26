import Image from "next/image";
import Link from "next/link";
import { NameSearch } from "@/components/name-search";

export default function Home() {
  return (
    <>
      <section className="wrap hero" aria-labelledby="home-title">
        <div className="hero-copy">
          <p className="eyebrow">Independent beauty</p>
          <h1 id="home-title">Find your<br /><em>beauty professional.</em></h1>
          <p className="hero-description">Look up a professional you know by their full name or business name. View their services and open their booking page directly.</p>
          <NameSearch id="home-search" />
        </div>
        <figure className="hero-figure">
          <Image src="/braids-editorial.jpg" alt="Editorial portrait showing long knotless braids" fill
            sizes="(max-width: 760px) 100vw, 46vw" unoptimized preload />
          <figcaption>Illustrative portrait</figcaption>
        </figure>
      </section>
      <section className="pro-band" aria-labelledby="pro-title">
        <div className="wrap pro-band-inner">
          <div>
            <h2 id="pro-title">A page of your own.</h2>
            <p>Publish your profile and share your service menu with your clients.</p>
          </div>
          <Link href="/sign-up?intent=stylist" className="button secondary">Open pro workspace <span aria-hidden="true">↗</span></Link>
        </div>
      </section>
    </>
  );
}
