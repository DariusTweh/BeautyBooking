// Adapted from the licensed Aveeya src/components/home/Hero.tsx.
import Image from "next/image";
import Link from "next/link";
import { NameSearch } from "@/components/name-search";
import { Container } from "./sections";
import styles from "./customer.module.css";

export function HomeHero() {
  return <section className={styles.homeHero} aria-labelledby="home-title">
    <Container className={styles.heroContainer}>
      <div className={styles.heroLead}>
        <div>
          <p className="eyebrow">Beauty, booked with confidence</p>
          <h1 id="home-title">Find your next <em>favorite.</em></h1>
        </div>
        <div className={styles.heroIntro}>
          <p>Book with independent beauty professionals. Browse your stylist’s services, choose the details, and get a quote before you commit.</p>
          <Link className="button" href="/find">Explore professionals <span aria-hidden="true">↗</span></Link>
        </div>
      </div>
      <div className={styles.heroGallery}>
        <figure className={styles.heroFigure}>
          <Image src="/braids-editorial.jpg" alt="Editorial portrait with long knotless braids" fill
            sizes="(max-width: 760px) 100vw, 63vw" preload />
          <figcaption>Style inspiration</figcaption>
        </figure>
        <section className={styles.heroSearch} aria-labelledby="hero-search-title">
          <div>
            <p className="eyebrow">Find a professional</p>
            <h2 id="hero-search-title">Know who you want to book?</h2>
          </div>
          <p>Search by their full name or business name to open their services and booking page.</p>
          <NameSearch id="home-search" />
        </section>
      </div>
    </Container>
  </section>;
}
