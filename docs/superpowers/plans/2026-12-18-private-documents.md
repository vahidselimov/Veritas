# Private Documents Implementation Plan

> Executed natively in one session (superpowers:executing-plans). Steps use checkbox (`- [x]`) syntax.

**Goal:** A document uploaded while signed in is visible to its owner only, in both engines; everything else stays shared.

**Architecture:** `documents.owner_id` (null = shared). Next.js reads the user from the session cookie and passes it to the
.NET API as `X-Veritas-User`. Each engine has one visibility rule that lists, opens, searches and deletes go through.

**Tech Stack:** .NET 9, EF Core, PostgreSQL + pgvector, Next.js 15, Drizzle, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-18-private-documents-design.md`

## Global Constraints

- Not visible means 404, the same as an unknown id. Responses carry `isPrivate`, never the owner's id.
- No header means a guest. A header that is not a UUID is refused with 400 `INVALID_USER`.
- The rule applies inside the candidate query, before the pool limit, and is joined to chosen documents by AND.
- Duplicates are looked up among documents with the same owner only.
- Sign-in and registration: 20 a minute per client together, then 429.
- Document responses: `Cache-Control: private, no-store`.
- Every new text in English, Azerbaijani and Russian. No amber outside citations.

## Review Focus

1. A guest opens a link to a private document, then signs in as its owner: the page must open without a reload. (Task 4)
2. Signing out while a private document is open, then pressing Back: nothing of it may show. (Task 4)
3. A search limited only to foreign documents: no results, not a search of everything. (Tasks 1, 2)
4. The .NET API goes down: the Node.js store must not show another user's documents. (Tasks 2, 3)
5. A database filled before the change, migrated in either order: old documents stay visible to all. (Task 5)

### Task 1: .NET engine

**Files:** `Entities.cs`, `VeritasDbContext.cs`, new `Infrastructure/DocumentAccess.cs`, `HybridIndexInitializer.cs`,
`HybridSearchService.cs`, `Interfaces.cs`, new `Api/RequestUser.cs`, both controllers, `Program.cs`, new `DocumentAccessTests.cs`

**Produces:** `IQueryable<Document>.VisibleTo(Guid? userId)`; `DocumentAccess.SqlClause(Guid? userId)`;
`RequestUser.TryParse(string? header, out Guid? userId)`; `SearchDetailedAsync(..., Guid? userId, CancellationToken)`.

- [x] Tests: `VisibleToShowsSharedAndOwnDocumentsOnly`, `SqlClauseAsksForTheOwnerOnlyWhenThereIsOne`,
      `AbsentHeaderIsAGuestAndAMalformedOneIsRefused`, `TheOwnerIsNeverSerialized`
- [x] Implement; `npm run test:backend` passes

### Task 2: Node.js engine

**Files:** `cloud-store.ts`, `cloud-ingestion.ts`, `hybrid-search.ts`, new `scripts/tests/document-access.test.ts`

**Produces:** every store function takes a required `userId: string | null`; `getCloudCoordinates` returns null when the
document is not visible; `searchCloudCorpusHybrid(options, userId)`.

- [x] Tests: owner, stranger and guest over list, summary, open, coordinates (cold and warm), search, search limited to a
      foreign document, delete, duplicates per owner, a store file without owners
- [x] Implement; `npm run test:unit` passes

### Task 3: Requests between the two, migration, sign-in limit

**Files:** `core-api.ts`, all document and search routes, `request-guard.ts`, `schema.ts`, `drizzle/0002_*`, `AuthModal.tsx`

**Produces:** `sessionUserId(req): string | null`; `callCoreApi(path, userId, init?)`.

- [x] Tests: the limit covers login and register but not logout; a browser's own `X-Veritas-User` is not passed on
- [x] A 404 from the API is final. Only 400 (an id the API cannot hold), 5xx and no answer reach the Node.js store
- [x] `verify-parity.ts`: the same owner, stranger and guest checks against the running API and the Node.js store

### Task 4: Interface

**Files:** `page.tsx`, `CorpusView.tsx`, `HomeView.tsx`, `Upload.tsx`, `AuthModal.tsx`, `messages.ts`, new `e2e/private-documents.spec.ts`

- [x] Playwright: two users and a guest; signing out with a private document open; signing in on a private link; three languages at 390 px
- [x] Implement label, upload note, reload on sign-in and sign-out

### Task 5: Proof, documents, push

- [x] Upgrade in both orders on a scratch database; parity on both engines
- [x] Docker package: all Playwright tests; then the Node.js engine alone
- [x] `npm run eval:performance` with the old and the new API build, then both builds asked in turn on one database, because the machine was busy
- [x] README, PROJECT_RULES, commit, push
