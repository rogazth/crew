import { PagePart } from "../../../kit/Page";

/** What there is to know of it that is not changed here. */
export function Facts({ facts }: { facts: readonly (readonly [name: string, value: string])[] }) {
  return (
    <PagePart name="About">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1.5 leading-5">
        {facts.map(([name, value]) => (
          <div key={name + value} className="contents">
            <dt className="text-t3">{name}</dt>
            <dd className="wrap-anywhere text-t1 select-text">{value}</dd>
          </div>
        ))}
      </dl>
    </PagePart>
  );
}
