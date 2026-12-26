import { Section, SectionLabel } from "./Section";
import { Reveal } from "./Reveal";
import { ScrollText } from "./ScrollText";

const principles = [
  ["Choose your professional", "See the person, their services, and their listed prices before you request."],
  ["Make it yours", "Choose the service and any options your professional offers."],
  ["Review your quote", "See the final price and any deposit before you accept."],
];

export function Philosophy() {
  return (
    <Section>
      <div className="flex flex-col gap-7 md:gap-10 lg:flex-row lg:gap-0">
        <Reveal className="lg:w-[300px] lg:shrink-0">
          <SectionLabel number="01">Our philosophy</SectionLabel>
        </Reveal>
        <div className="flex flex-col gap-10 lg:gap-[72px]">
          <ScrollText
            className="type-statement"
            text="Good beauty appointments start with a professional who understands the look you want and the time it takes."
          />
          <ul className="grid md:grid-cols-3 md:gap-6 lg:gap-0">
            {principles.map(([t, d], i) => (
              <li key={t} className={["border-t border-line", i > 0 ? "lg:pl-7" : "", i < 2 ? "lg:pr-7" : ""].join(" ")}>
                <Reveal delay={i * 0.1} className="flex flex-col gap-2 py-5 md:pb-0 lg:gap-3 lg:pt-6">
                  <span className="text-[13px] text-accent">0{i + 1}</span>
                  <h3 className="text-xl font-medium tracking-[-0.01em]">{t}</h3>
                  <p className="text-[15px] leading-6 text-ink-2">{d}</p>
                </Reveal>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}
