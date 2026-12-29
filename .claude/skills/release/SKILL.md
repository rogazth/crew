---
name: release
description: What has to be done before Crew is released (npm run release, a new version, a tag, merging the redesign into master). Read it before cutting or preparing any release; it has the step that joins the beta's migrations into one.
---

# Before a release

## One migration since the last release

While Crew is in development each change of the schema is a migration of its own, and one may correct another. A release carries a single one.

1. Find the last migration of the last release: `git show <last tag>:crates/crew-core/src/store.rs`. For v0.13.1 it is 63.
2. Replace every step after it with one, which goes from that schema straight to the final one. Leave out what a later step undid.
3. **That one keeps the last number, not the next one.** If the release is at 63 and development at 75, it is `if current < 75`, and there is no 64 to 74. The machines in development already have 75 written down and skip it. Numbered 64, `store_guard` would refuse their data as made by a newer Crew.
4. Every machine in development has to be at that last number before it is updated: one left half way would skip steps. Check each one (`SELECT MAX(version) FROM schema_migrations`).
5. Try both ways, on copies and never on the real data: a database of the last release, and altair's. Both have to end with the same schema (`sqlite_master` and the columns of each table) and lose no rows. Then a new, empty one.

`npm run release` stops when there is more than one migration since the last tag.

## The rest

- The version is above the one altair's daemon was built with (0.13.9x), so 0.14.0 or more.
- When altair goes to the published version, remove `~/.config/systemd/user/crewd.service.d/nuevo.conf`.
- Releases are cut from `master`: the redesign has to be merged first.
