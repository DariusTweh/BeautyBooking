import { FaqItem } from "./FaqItem";

export function MarketingFacts({ facts }: { facts: readonly (readonly [string, string])[] }) {
  return <dl className="divide-y divide-line border-y border-line">
    {facts.map(([label, detail]) => <div key={label} className="grid gap-1 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] sm:gap-5">
      <dt className="font-medium">{label}</dt>
      <dd className="max-w-[55ch] text-[15px] leading-6 text-ink-2">{detail}</dd>
    </div>)}
  </dl>;
}

export function MarketingFaq({ entries }: { entries: readonly (readonly [string, string])[] }) {
  return <div>{entries.map(([question, answer], index) => <FaqItem key={question}
    question={question} answer={answer} last={index === entries.length - 1} />)}</div>;
}
