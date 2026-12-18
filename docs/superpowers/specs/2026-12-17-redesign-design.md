# Redesign: a website for reading, not a control room

Approved by the owner on 2026-12-17 from a mockup of five screens.

## Why

The three-panel workspace showed engine details (`FP16`, `RRF k=60`, coordinates) before the answer, in 10-12px text.
A reader wants to ask, read, and check the source. The colours, the sharp corners and the amber-for-citations rule stay.

## Screens

| Address | Screen |
|---|---|
| `#` | Home: ask box, what the product does, recent questions and documents |
| `#answer/<id>` | One conversation on the left, the document page on the right |
| `#document/<id>/<page>/<passage>` | The same two columns, opened from a document or a saved quote |
| `#library` | Documents as paper covers, folders, upload, delete, coordinate inspector |
| `#history` | Past questions by day, saved quotes |
| `#benchmarks`, `#settings` | Linked from the footer |

Addresses live in the hash, so Back, reload and links between screens work without a second page.
Below 1024px the answer takes the whole width and a cited passage opens as a sheet at the bottom.

## Features in this step

1. Question history that survives a reload.
2. Saving a quote with a note and opening it on its page.
3. Folders, and asking only in chosen documents or a folder.
4. Copying an answer together with its sources.

## Where personal data lives

- A guest's data stays in the browser (`veritas.library`).
- A signed-in user's data is in one JSON file per user on the server. Signing in moves the guest data into the account.
- Both sides apply the same small changes (`src/lib/library.ts`), so two devices do not overwrite each other.

Considered and rejected for now: PostgreSQL tables (the app must also run without a database, as accounts already do),
and sending the whole library on every change (the last device to write would win).

Documents are still shared by everyone who can open the app. A private library per user is a separate step.

## Kept, but moved

Retrieval trace and search settings open from "How was this answer found?". Block layout, all boxes and word search
open from the page's view options. The block inspector and re-parse are in the library's document details.
