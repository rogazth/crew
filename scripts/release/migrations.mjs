// The changes of the schema a release would carry since the one before it. It carries a single one (.claude/skills/release/SKILL.md).

/** The versions `migrate_all` writes down in a crates/crew-core/src/store.rs. Its tests, which write some down too, are not it. */
export function migrationsIn(store) {
  const body = /^fn migrate_all\b[\s\S]*?^}/m.exec(store)?.[0];
  if (!body) throw new Error("store.rs has no migrate_all to count the migrations of");
  return [...body.matchAll(/VALUES \((\d+), \?1\)/g)].map((found) => Number(found[1]));
}

/** How many `now` has that `released` had not. */
export function newMigrations(released, now) {
  const had = new Set(migrationsIn(released));
  return migrationsIn(now).filter((version) => !had.has(version)).length;
}

/** The highest `vX.Y.Z` among these tags, or null. */
export function lastRelease(tags) {
  const versions = tags.map((tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag)).filter((found) => found !== null);
  versions.sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  return versions.at(-1)?.[0] ?? null;
}
