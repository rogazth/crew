import { expect, it } from "vitest";
import { knownFor } from "./commands";

it.each([
  ["npm test", "tests"],
  ["cd /a/b && CI=1 npx vitest run src/a.test.ts 2>&1 | tail -20", "tests"],
  ["timeout 60 cargo test -p crewd", "tests"],
  ["npm ci", "install"],
  ["npm run build", "build"],
  ["git add -A && git commit -m \"fix: npm test; it broke\"", "commit"],
  ["git commit -F - <<'EOF'\nfix: x\n\nnpm install\nEOF", "commit"],
  ["git -C /a push origin main", "push"],
  ["npm install && npm test", null],
  ["npm run dev", null],
  ["npm testing", null],
  ["grep -rn \"npm test\" docs", null],
  ["echo done", null],
  ["", null],
])("%j is known for %s", (command, known) => expect(knownFor(command)).toBe(known));
