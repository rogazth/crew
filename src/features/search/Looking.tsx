import { Card } from "../../kit/Card";

/** How long each line is, by what it is found in: as uneven as what people say. */
const FOUND = [
  { name: "w-24", said: ["w-4/5", "w-3/5"] },
  { name: "w-32", said: ["w-2/3"] },
  { name: "w-20", said: ["w-3/4", "w-1/2"] },
];

/** What is on its way, in the shape it comes in (geometry.ts). Most comes before it is seen. */
export function Looking() {
  return (
    <div aria-hidden className="flex max-w-180 flex-col gap-2.5 pt-0.5 transition-opacity delay-400 duration-150 starting:opacity-0">
      {FOUND.map(({ name, said }) => (
        <Card key={name}>
          <span className="flex h-11 items-center gap-2.5 px-2">
            <i className="size-7 rounded-r2 bg-box" />
            <i className={`h-2.5 rounded-r1 bg-on ${name}`} />
          </span>
          {said.map((wide) => (
            <span key={wide} className="flex h-8.5 items-center pr-20 pl-11.5">
              <i className={`h-2.5 rounded-r1 bg-box ${wide}`} />
            </span>
          ))}
        </Card>
      ))}
    </div>
  );
}
