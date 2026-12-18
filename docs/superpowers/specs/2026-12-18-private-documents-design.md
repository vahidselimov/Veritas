# Private documents per user

Status: approved by the owner on 2026-12-18, who chose this feature and the plan below:
an owner column checked by both engines, and documents without an owner stay shared.
Points marked "My call" were decided by the author and can be changed.

## Why

Today everyone who can open the app sees, searches and can delete every document. Accounts already keep history,
quotes and folders apart, but the documents behind them are common. The reason given is the feature itself;
the demo must keep working without signing in.

## Who sees what

| Document | Guest | Its owner, signed in | Another user, signed in |
|---|---|---|---|
| Uploaded while signed in | no | yes | no |
| Uploaded by a guest, or before this change | yes | yes | yes |

- "Sees" covers every way in: lists, opening, page text and coordinates, search, answers, re-reading, deleting.
- For anyone else a private document does not exist: the answer is 404, the same as for an unknown id.
- Shared documents behave as today, so anyone can still delete them.

## Goals

1. A signed-in user's upload is visible to that user only, in both engines.
2. The app without an account works exactly as now.
3. The reader can tell before uploading, and later in the Library, who sees a document.

## Not in this step

- Sharing a private document with chosen people, or switching a document between private and shared.
- Claiming guest uploads after signing in. They stay shared, because others may already use them.
- Account deletion, password reset, encryption of files on disk.

## What would make it a failure

- A private passage reaches another person through a path nobody checked, such as the Node.js fallback or a cache.
- A search limited to foreign documents falls back to searching everything.
- Search becomes slower than its target (p95 under 140 ms for one user).

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Owner column, checked in both engines (chosen)** | `documents.owner_id`; every query filters by it | More work; the rule sits next to the data |
| B. A document-to-owner list in Next.js only | Engines stay as they are | Less work; one forgotten check leaks a document, and the list can drift from the database |
| C. A separate schema or store per user | Full separation | Shared documents need a second search and merged ranking |

## Design

### Data

- `documents.owner_id uuid NULL`, with an index. Null means shared, so existing rows need no change.
- The column is added by a new Drizzle migration and, as with `embedding_model`, by `HybridIndexInitializer`
  (`ADD COLUMN IF NOT EXISTS`). Both must be safe to run in either order.
- The Node.js store gets an optional `ownerId`; a missing value means shared.
- Responses never contain the owner's id. They carry `isPrivate: boolean`.

### Who is asking

- Next.js reads the user from the signed session cookie. One helper in `src/lib` builds every request to the .NET API
  and adds `X-Veritas-User: <uuid>` when someone is signed in. Headers sent by the browser are never passed on.
- The .NET API trusts that header because only Next.js reaches it: it listens on 127.0.0.1 inside the package.
  Opening that port to a network would break this, and the code says so.
- No header means a guest, who gets shared documents only. A value that is not a UUID is refused with 400.

### Rules in both engines

1. One predicate, written once per engine: `owner is null or owner = user`.
2. **Search** applies it inside the candidate query, before the pool limit, for vectors and for words.
   It is combined with the chosen documents by AND. Filtering afterwards would let foreign passages push out the
   user's own. In the Node.js engine the corpus is filtered before word statistics are computed.
3. **Open, chunks, coordinates, re-read, delete** check visibility before touching a cache or a file.
4. **Upload** stores the user as the owner.
5. **Duplicates** are looked up among documents with the same owner only. Two people can upload the same file and each
   gets a copy. My call: a signed-in user who uploads a file that is already shared also gets a private copy, because
   "already in the library" would leave it open to everyone. Searching all documents can then show both copies.
6. **Fallback.** When the .NET API answers 404, Next.js must not turn that into an empty 200 from the Node.js store,
   as the chunk and coordinate routes do now. The Node.js store is used only when the API is down or fails, and
   applies the same rule.

Routes to change: `documents`, `documents/summary`, `documents/upload`, `documents/upload-batch`, `documents/[id]`,
its `chunks`, `coordinates` and `reparse`, and `hybridsearch`. The answer route needs nothing: it only sees passages the browser
already received. `system` shows a count of waiting passages and no content.

Document responses change from `max-age=60` to `no-store`, so a page does not stay in the browser after signing out.

### Interface

```
Library                                        [ Upload files ]
                                     Only you will see them

+-----------+   +-----------+   +-----------+
| Thesis    |   | CUDA      |   | RFC 9110  |
|           |   | kernel    |   |           |
| Only you  |   |           |   |           |
+-----------+   +-----------+   +-----------+
```

- Private covers say "Only you". Shared ones have no label, so nothing changes for a guest.
- A line at the upload button says who will see the files: "Only you will see them" when signed in,
  "Everyone who uses this site will see them" for a guest.
- An upload states who the page said would see it. When the session has ended or changed since, the server refuses it
  (409) and the page shows the new state, so a private file never becomes a shared one.
- The note in the sign-in window now says documents are common to all (`auth.sub_note`); it must say the new rule.
- Signing in or out reloads the document list, closes an open private document and drops a running search.
  A late reply that belongs to the previous user is ignored.
- Every text in English, Azerbaijani and Russian. Colours and sizes follow PROJECT_RULES section 2.

### Sign-in limit

Private documents make passwords worth guessing, and the sign-in route now accepts 1200 tries a minute.
My call: sign-in and registration together accept 20 a minute per client, then answer 429 like the other limits.

## Known limits

- If the `accounts` volume is lost and the database is kept, private documents have an owner who no longer exists.
  Nobody can open them. Back up both volumes together.
- Signing out removes the cookie, but a copied cookie stays valid for up to 7 days, as today.
- Whoever runs the server can read every file.
- Without a proxy in front, a client can name a new address in `X-Forwarded-For` for each try and avoid the sign-in
  limit, as it can with the limits that were there before.

## How it is checked

Each rule is tested in both engines:

- **xUnit:** the rule itself, the header, and that the owner is never serialized. These tests run without a database.
- **Parity:** the running .NET API over HTTP and PostgreSQL, for an owner, a stranger and a guest: list, summary, open,
  chunks, coordinates, re-read, delete, search by words and by vectors, search limited to a foreign document, private
  passages crowding out a shared one, duplicates per owner.
- **Unit:** the same for the Node.js store and search, the sign-in limit, and that a browser's own
  `X-Veritas-User` header is not passed on.
- **Playwright, in the Docker package and with the Node.js engine alone:** two users and a guest in separate browser
  contexts, through the interface and through direct API calls; signing out with a private document open; all three languages.
- **Upgrade:** a database filled before the change still shows its documents to everyone.
- **Speed:** `npm run eval:performance` before and after, on the same machine.

## Left to the builder

Names of helpers and tests, the form of the SQL predicate, how the .NET cache learns the owner, and the order of work.
Both engines change in the same piece of work.
