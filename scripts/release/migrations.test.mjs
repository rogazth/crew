import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lastRelease, migrationsIn, newMigrations } from "./migrations.mjs";

const store = (...versions) => `const SCHEMA: i64 = 1;
#[cfg(test)]
static SEEN: usize = 0;

fn migrate_all(conn: &Connection) -> rusqlite::Result<()> {
${versions.map((version) => `    if current < ${version} {\n        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (${version}, ?1)", params![now_millis()])?;\n    }\n`).join("")}    Ok(())
}

#[cfg(test)]
mod tests {
    fn old() {
        conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (99, ?1)", params![0]);
    }
}
`;

describe("the migrations since the last release", () => {
  it("counts what migrate_all writes down and not what its tests do", () => {
    expect(migrationsIn(store(1, 2, 3))).toEqual([1, 2, 3]);
    expect(newMigrations(store(1, 2), store(1, 2, 3, 4))).toBe(2);
    expect(newMigrations(store(1, 2), store(1, 2))).toBe(0);
  });

  it("counts one when they were joined under the last number", () => {
    expect(newMigrations(store(1, 2), store(1, 2, 5))).toBe(1);
  });

  it("does not take a store.rs it cannot read for one with none", () => {
    expect(() => migrationsIn("fn other() {}")).toThrow("migrate_all");
  });

  it("reads the real one", () => {
    const versions = migrationsIn(readFileSync(path.resolve(import.meta.dirname, "../../crates/crew-core/src/store.rs"), "utf8"));
    expect(versions[0]).toBe(1);
    expect(versions.length).toBeGreaterThan(1);
  });

  it("takes the highest version tag as the last release", () => {
    expect(lastRelease(["v0.9.0", "v0.13.1", "v0.9.2", "v1.0.0-rc", "other"])).toBe("v0.13.1");
    expect(lastRelease([])).toBeNull();
  });
});
