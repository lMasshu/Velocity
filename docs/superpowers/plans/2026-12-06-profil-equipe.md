# Profil d’équipe Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an authenticated team profile with a public-facing name/photo identity and captain-only editing, enforcing a separate rolling seven-day cooldown for the name and photo.

**Architecture:** Keep team rules in `TeamService` and atomic team writes in `ITeamRepository` adapters. Store image bytes and profile-change timestamps on the existing team row; validate image bytes with the existing avatar decoder. Add a whitelist HTTP read/edit contract and mobile profile route, with no public roster or personal activity data.

**Tech Stack:** Node.js 22, TypeScript, Fastify/Zod, PostgreSQL, Vitest, React, Ionic, React Router, Cypress.

**Spec:** `docs/superpowers/specs/2026-12-06-profil-equipe-design.md`

## Global Constraints

- Use Node.js 22.
- Keep business rules in `apps/api/src/core`; PostgreSQL and HTTP adapters stay in `infrastructure`.
- Apply schema changes in both `database/init.sql` and a replayable migration in `database/migrations/`.
- Team profile and image reads require authentication; an inaccessible team returns `404`, including when the existing block rule hides it from discovery.
- The profile exposes team-level identity only: no roster, player account fields, distances, or activity.
- Only the current captain edits the identity. Name and photo each have an independent rolling cooldown of exactly seven days, held by the team; the first edit is immediately available.
- Photo uploads accept JPEG, PNG, or WebP only, verify actual file bytes, and reject payloads over 256 KiB; removal consumes the photo cooldown.
- Keep existing duel behavior: duel screens read the team's current name, including for past duels; emitted notifications keep their existing frozen name.
- Preserve the existing app vocabulary and use `Intl.NumberFormat("fr-FR")` or project formatters for displayed numbers.

## Review Focus

- **Exact cooldown boundary and concurrent edits:** repository tests prove an edit is refused before `changedAt + 7 days`, accepted at the boundary, and only one concurrent same-field edit succeeds (Task 1).
- **Captain transfer or removal during a write:** repository tests prove the current captain is rechecked under the team lock, so a former captain cannot retain edit rights (Task 1).
- **Blocked-team direct access:** route tests prove profile and image requests return `404` when the same block rule makes the team undiscoverable (Task 2).
- **MIME spoofing, oversize image, and photo-removal cooldown:** HTTP tests prove invalid images are rejected without storage writes and removal is subject to the same independent seven-day window (Task 2).
- **Stale cached photo or unauthorized image read:** tests prove each replacement changes the versioned URL and an unauthenticated request cannot retrieve the bytes (Tasks 1–2).

---

## File Map

- `apps/api/src/core/entities/team.ts` — team profile timing constants and versioned team-image URL.
- `apps/api/src/core/ports/teamRepository.ts` — profile/summary/image DTOs and atomic repository operations.
- `apps/api/src/core/services/teamService.ts` — authenticated visibility, captain checks, validation, cooldown errors, and profile availability.
- `apps/api/src/infrastructure/repositories/postgres/pgTeamRepo.ts` — locked profile changes, filtered reads, search summary image paths, and persisted image bytes.
- `apps/api/src/infrastructure/repositories/inMemory/inMemoryTeamRepo.ts` — serialized equivalent behavior for HTTP/unit tests.
- `database/migrations/031_team_profile.sql`, `database/init.sql` — synchronized team identity columns and constraints.
- `apps/api/src/infrastructure/http/teamRoutes.ts` — team profile, image, name and image mutation routes and response whitelists.
- `apps/api/src/infrastructure/http/teamRoutes.test.ts` — in-memory HTTP contract, privacy, permissions, and upload tests.
- `apps/api/src/infrastructure/repositories/postgres/pgTeamRepo.integration.test.ts` — real PostgreSQL locking and persistence tests.
- `apps/api/src/core/services/teamService.test.ts` — service-level error and time behavior.
- `docs/api-reference.md` — route contracts, cooldown error, image limits and visibility rules.
- `mobile-ionic/src/services/teamsDto.ts` and `.test.ts` — validated profile/summary DTOs and seven-day response dates.
- `mobile-ionic/src/services/apiClient.ts` and `.test.ts` — profile reads and captain edit requests.
- `mobile-ionic/src/pages/TeamProfile.tsx`, `.css`, `.test.tsx` — authenticated public-facing team identity page.
- `mobile-ionic/src/components/teams/TeamAvatar.tsx`, `.css`, and `.test.tsx` — bearer-authenticated image download, object-URL lifecycle and neutral fallback.
- `mobile-ionic/src/App.tsx` — `/equipes/:teamId` route.
- `mobile-ionic/src/components/teams/duels/DuelProposalForm.tsx` and `.test.tsx` — profile navigation from discovered opponents.
- `mobile-ionic/src/components/teams/duels/DuelList.tsx` and its tests — profile navigation from duel entries using the existing team ID.
- `mobile-ionic/src/components/teams/MyTeamView.tsx`, `.test.tsx`, and `Teams.css` — own-team identity and captain-only edit controls.
- `mobile-ionic/src/components/teams/TeamProfileEditor.tsx`, `.css`, `.test.tsx` — focused name/photo editing, cooldown display, loading and error states.

---

### Task 1: Team identity persistence and atomic domain rules

**Files:**
- Modify: `apps/api/src/core/entities/team.ts`
- Modify: `apps/api/src/core/ports/teamRepository.ts`
- Modify: `apps/api/src/core/services/teamService.ts`
- Modify: `apps/api/src/core/services/teamService.test.ts`
- Modify: `apps/api/src/infrastructure/repositories/postgres/pgTeamRepo.ts`
- Modify: `apps/api/src/infrastructure/repositories/inMemory/inMemoryTeamRepo.ts`
- Modify: `apps/api/src/infrastructure/repositories/postgres/pgTeamRepo.integration.test.ts`
- Modify: `database/init.sql`
- Create: `database/migrations/031_team_profile.sql`

**Interfaces:**
- Add `TEAM_PROFILE_CHANGE_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000` and `teamAvatarPath(teamId: string, updatedAt: Date | null): string | null` in `team.ts`.
- Extend the `Team` row with `nameChangedAt`, `avatarChangedAt`, and nullable `avatarUpdatedAt`; image bytes and MIME are returned only from the image-specific repository method.
- Add `TeamProfileView` (`id`, `name`, `avatarUrl`, `createdAt`, `memberCount`, `sport`) and add nullable `avatarUrl` to `TeamSummary`.
- Add repository methods `findPublicProfile(teamId: string, viewerId: string, hiddenIds: readonly string[], weekStart: Date): Promise<TeamProfileView | null>`, `findPublicAvatar(teamId: string, viewerId: string, hiddenIds: readonly string[]): Promise<StoredAvatar | null>`, `renameTeam({ captainId, name, at })`, `saveTeamAvatar({ captainId, image: AvatarImage, at })`, and `removeTeamAvatar({ captainId, at })`. Mutations return either the updated `Team`, a `CaptainRefusal`, or a cooldown refusal carrying `availableAt`; use `AvatarImage`/`StoredAvatar` from the existing avatar repository port.
- Add `TeamProfileCooldownError` in `teamService.ts`, carrying `field: "name" | "avatar"` and the server-computed `availableAt`. Add `TeamService.publicProfile(viewerId, teamId)`, `publicAvatar(viewerId, teamId)`, `renameTeam(captainId, name)`, `uploadTeamAvatar(captainId, dataUrl)`, and `removeTeamAvatar(captainId)`, returning the filtered profile/image or the refreshed `MyTeamView`.

- [x] **Step 1: Write failing service/memory and PostgreSQL tests**: `autorise_la_premiere_modification_puis_respecte_les_sept_jours_par_champ` asserts initial eligibility, refusal one millisecond before `changedAt + 7 days`, acceptance exactly at the boundary, and independent name/photo windows; `suppression_photo_consomme_le_delai` asserts deletion sets `avatarChangedAt` even when `avatarUpdatedAt` becomes null; `nom_identique_ne_consomme_pas_le_delai` asserts a no-op preserves eligibility; `deux_modifications_concurrentes_ne_passent_pas_le_meme_delai` asserts one same-field write wins; `remplacement_photo_change_url_versionnee` asserts the avatar URL version changes.
- [x] **Step 2: Run the focused tests and verify they fail** with missing repository operations or schema columns.

Run: `npm run api:test -- teamService pgTeamRepo`

Expected: service tests failed on missing methods; PostgreSQL cases first skipped without `TEST_DATABASE_URL` and later passed via `npm run check -- --recette`.

- [x] **Step 3: Add the replayable schema change** to `database/migrations/031_team_profile.sql` and mirror it in the `teams` definition in `database/init.sql`: independent nullable name/photo change timestamps, nullable image bytes/MIME/version, and a check that image bytes and MIME are either both present or both absent. New teams start with both change timestamps null. Keep `avatar_changed_at` after removal so cooldown state survives.
- [x] **Step 4: Implement profile/image domain types, repository operations, and service methods** in both adapters and `TeamService`. PostgreSQL mutations must begin with `SELECT … FROM teams … FOR UPDATE`, then re-read the membership and captain role under the lock before comparing the field timestamp and writing. Store the accepted change timestamp from the injected `at`; compare `at >= changedAt + TEAM_PROFILE_CHANGE_COOLDOWN_MS`. The memory adapter must serialize the same operations. `TeamService` validates names with `normalizeTeamName`, decodes images with `decodeAvatar`, exposes `nameEditableAt`/`avatarEditableAt` (`null` if immediately available), and translates a repository cooldown refusal into `TeamProfileCooldownError`. An unchanged name succeeds without changing its timestamp. Profile/image reads apply the existing discovery block predicate and visible-member count (`memberCountSql`); expose only team-level fields.
- [x] **Step 5: Run focused unit and PostgreSQL tests** and verify equivalent results for memory and PostgreSQL, including a former captain and a blocked viewer.

Run: `npm run api:test -- teamService pgTeamRepo`

Expected: focused tests passed; Postgres integration, including the new persistence/cooldown test, passed in the full disposable-PostGIS recipe.

- [x] **Step 6: Format and run the repository check before committing.**

Run: `npm --prefix mobile-ionic run format`

Run: `npm run check -- --recette`

Expected: both commands passed; one existing ESLint warning remains at `TrophyMedal.tsx:105`.

- [x] **Step 7: Commit the task and the restored PR #154 changes in one coherent feature commit** (`feat: améliorer l’expérience des équipes et des profils`). The original worktree arrived with those related changes uncommitted; staging only Task 1 paths would leave an incomplete PR snapshot.

### Task 2: Team profile HTTP contract and API documentation

**Files:**
- Modify: `apps/api/src/infrastructure/http/teamRoutes.ts`
- Modify: `apps/api/src/infrastructure/http/teamRoutes.test.ts`
- Modify: `apps/api/src/infrastructure/http/app.ts` only if route/service wiring requires a new dependency.
- Modify: `docs/api-reference.md`

**Interfaces:**
- `GET /api/teams/:teamId` returns a whitelisted `{ team: TeamProfileView }` to authenticated callers or the standard team-not-found `404` when absent/blocked.
- `GET /api/teams/:teamId/avatar` returns only image bytes with validated MIME, `nosniff`, restrictive CSP, authenticated access, and a short private cache lifetime; missing/blocked image returns `404`.
- `PUT /api/teams/me/name` accepts strict `{ name: string }` and returns `{ team: MyTeamView }`.
- `PUT /api/teams/me/avatar` accepts strict `{ image: dataUrl }`; `DELETE /api/teams/me/avatar` removes it. Both return `{ team: MyTeamView }`. Reuse `decodeAvatar()` and `AVATAR_MAX_BYTES` from `avatarService.ts`.
- Cooldown refusal is HTTP `409` with `{ code: "TEAM_PROFILE_COOLDOWN", field: "name" | "avatar", availableAt: ISODate, error: string }`. Invalid name/image is `400`; `NO_TEAM` is `404`; `NOT_CAPTAIN` is `403`.

- [x] **Step 1: Add failing HTTP tests** for authenticated profile retrieval, no roster/player details, blocked direct profile/avatar `404`, closed-team profile retention with edits refused, missing/invalid UUID, non-captain edit refusal, invalid name, spoofed/oversized image, versioned image URL, cooldown response shape, and deletion cooldown.
- [x] **Step 2: Run `teamRoutes` tests and verify the new cases fail** before route implementation.

Run: `npm run api:test -- teamRoutes`

Expected: new route cases failed with missing-route `404`s before implementation.

- [x] **Step 3: Implement the authenticated Fastify routes** by calling the Task 1 `TeamService` methods and using existing `noStore`, `perPlayerLimit`, and error mapping conventions. For uploads, set a 512 KiB body limit and a per-player rate limit of 20/minute; return only explicit team fields. Apply the same blocked-team predicate to profile and image reads. Keep JSON responses `no-store`; the versioned image response may override this with `private, max-age=300`, while image errors remain `no-store`.
- [x] **Step 4: Document the endpoints and response examples** in `docs/api-reference.md`, including the seven-day rolling rule, independent fields, deletion behavior, authenticated-only image, and block-driven `404`.
- [x] **Step 5: Run focused HTTP and API typecheck verification.**

Run: `npm run api:test -- teamRoutes`

Run: `npm --prefix apps/api run typecheck:tests`

Expected: 17 team HTTP tests pass and test TypeScript compiles without errors.

- [x] **Step 6: Format and run the repository check before committing.**

Run: `npm --prefix mobile-ionic run format`

Run: `npm run check`

Expected: formatting, lint, 1311 frontend tests, 591 API tests (63 integrations skipped), and both builds pass; one existing TrophyMedal lint warning remains.

- [x] **Step 7: Commit the task** with `feat: exposer le profil public des équipes`.

### Task 3: Mobile DTOs, client methods and read-only team profile navigation

**Files:**
- Modify: `mobile-ionic/src/services/teamsDto.ts`
- Modify: `mobile-ionic/src/services/teamsDto.test.ts`
- Modify: `mobile-ionic/src/services/apiClient.ts`
- Modify: `mobile-ionic/src/services/apiClient.teams.test.ts`
- Create: `mobile-ionic/src/pages/TeamProfile.tsx`
- Create: `mobile-ionic/src/pages/TeamProfile.css`
- Create: `mobile-ionic/src/pages/TeamProfile.test.tsx`
- Create: `mobile-ionic/src/components/teams/TeamAvatar.tsx`
- Create: `mobile-ionic/src/components/teams/TeamAvatar.css`
- Create: `mobile-ionic/src/components/teams/TeamAvatar.test.tsx`
- Modify: `mobile-ionic/src/App.tsx`
- Modify: `mobile-ionic/src/components/teams/duels/DuelProposalForm.tsx` and `.test.tsx`
- Modify: `mobile-ionic/src/components/teams/duels/DuelList.tsx` and `mobile-ionic/src/components/teams/TeamDuels.test.tsx`.
- Modify: `mobile-ionic/src/components/teams/MyTeamView.tsx` and `.test.tsx` for the own-profile link and team avatar.

**Interfaces:**
- Add `TeamProfileDto` and `toTeamProfile(value: unknown): TeamProfileDto | null`; validate each field, nullable/versioned `avatarUrl`, member count, sport, and `createdAt`. Extend `TeamSummaryDto` with nullable `avatarUrl` and `MyTeamDto` with nullable `avatarUrl`, `nameEditableAt`, and `avatarEditableAt` (nullable date; null means immediately available).
- Add API methods `getTeamProfile(teamId: string, signal?: AbortSignal): Promise<TeamProfileDto>`, `fetchTeamAvatar(teamId: string, avatarUrl: string, signal?: AbortSignal): Promise<Blob>`, `renameMyTeam(name: string): Promise<MyTeamDto>`, `uploadTeamAvatar(dataUrl: string): Promise<MyTeamDto>`, and `deleteTeamAvatar(): Promise<MyTeamDto>`. Mutation responses include the refreshed `MyTeamDto`, including `avatarUrl`, `nameEditableAt`, and `avatarEditableAt`. `fetchTeamAvatar` uses `authorizedFetch` so the image request includes Bearer auth.
- Add a `TeamAvatar` component that downloads via `fetchTeamAvatar`, displays the resulting object URL or initials, and revokes object URLs when the team/photo changes or the component unmounts.
- Add the React Router route `/equipes/:teamId` and a `TeamProfile` page that fetches/retries, displays name/photo/member count/current sport, and contains no member identities or individual data.

- [x] **Step 1: Add failing DTO and API-client tests** for valid/invalid profile payloads, optional photo, unreadable fields, `MyTeamDto` avatar and cooldown dates, `TeamSummaryDto` avatar, successful profile fetch, upload/delete/name requests, cooldown `ApiError` preservation, and versioned image URL resolution.
- [x] **Step 2: Run the focused mobile tests and verify they fail.**

Run: `npm --prefix mobile-ionic run test.unit -- --run teamsDto apiClient`

Expected: new tests fail on missing DTO/client behavior.

- [x] **Step 3: Implement the validated DTO and API-client methods** to match Task 2's contract; reject an invalid profile response rather than rendering partial team identity. Add the `fetchTeamAvatar` test asserting an authenticated GET and propagation of cancellation.
- [x] **Step 4: Implement `TeamAvatar`** with an authenticated binary request, an object URL for the image, initial fallback on missing/error, and object-URL revocation on cleanup; test replacement and unmount cleanup.
- [x] **Step 5: Build the read-only profile page and route** with `TeamAvatar`, a stable `IonPage`/`TopBar` layout, accessible heading/status/retry behavior, and existing theme tokens. Preserve a return destination when navigating to and from the page.
- [x] **Step 6: Link discovered team cards and duel opponent IDs to `/equipes/:teamId`** and render their summary photos with `TeamAvatar`, while keeping the existing select-opponent and open-duel actions operable. Do not expose IDs of roster members or add roster fields to duel DTOs.
- [x] **Step 7: Add page/navigation tests** for success, missing/blocked `404`, retry, back navigation, and links from discovery and duel rows; assert no player/member data is rendered.
- [x] **Step 8: Run focused tests and typecheck.**

Run: `npm --prefix mobile-ionic run test.unit -- --run teamsDto apiClient.teams TeamProfile TeamAvatar DuelProposalForm TeamDuels MyTeamView`

Run: `npm --prefix mobile-ionic run build`

Expected: all selected tests pass and the build's TypeScript check reports no errors.

- [x] **Step 9: Format and run the repository check before committing.**

Run: `npm --prefix mobile-ionic run format`

Run: `npm run check`

Expected: both commands pass.

- [x] **Step 10: Commit the task.** Tasks 3–4 share commit `65fee6d` because their changes overlap in `MyTeamView` and the API client.

### Task 4: Captain-only mobile identity editor

**Files:**
- Create: `mobile-ionic/src/components/teams/TeamProfileEditor.tsx`
- Create: `mobile-ionic/src/components/teams/TeamProfileEditor.css`
- Create: `mobile-ionic/src/components/teams/TeamProfileEditor.test.tsx`
- Modify: `mobile-ionic/src/components/teams/MyTeamView.tsx`
- Modify: `mobile-ionic/src/components/teams/MyTeamView.test.tsx`
- Modify: `mobile-ionic/src/components/teams/Teams.css`
- Modify: `mobile-ionic/src/services/apiClient.ts` and `.test.ts` only for any missing contract coverage.

**Interfaces:**
- `TeamProfileEditor` receives `team: MyTeamDto`, `onTeamUpdated(team: MyTeamDto): void`, and `onTeamChanged(): void`; render only for `myRole === "captain"`.
- Reuse `prepareAvatar(file)` from `mobile-ionic/src/services/avatarImage.ts`. Use API-provided `nameEditableAt` and `avatarEditableAt`; do not rely on client time to enforce permissions.

- [x] **Step 1: Add failing component tests** proving only a captain sees edit controls; name and photo have separate eligibility dates; one field's cooldown does not disable the other; removing a photo uses the photo cooldown; API `409` shows the retry time and refreshes team data; upload preparation rejects invalid files with the existing `AvatarImageError` copy.
- [x] **Step 2: Run the component tests and verify they fail** before implementation.

Run: `npm --prefix mobile-ionic run test.unit -- --run TeamProfileEditor MyTeamView`

Expected: editor tests fail because the component does not yet exist.

- [x] **Step 3: Implement `TeamProfileEditor`** with separate name/photo controls, accessible status/error feedback, pending states, a confirmation before removing a photo, and French-formatted availability dates. Keep the name/photo controls independent.
- [x] **Step 4: Mount the editor in `MyTeamView` for captains only** and update the overview avatar/name after successful edits; refresh `GET /api/teams/me` after cooldown errors or role changes.
- [x] **Step 5: Run editor and team component tests.**

Run: `npm --prefix mobile-ionic run test.unit -- --run TeamProfileEditor MyTeamView TeamsPanel`

Expected: selected tests pass, including the non-captain absence of edit controls and separate cooldown behavior.

- [x] **Step 6: Format and run the repository check before committing.**

Run: `npm --prefix mobile-ionic run format`

Run: `npm run check`

Expected: both commands pass.

- [x] **Step 7: Commit the task.** Included in `65fee6d` with Task 3.

### Task 5: End-to-end verification and final contract pass

**Files:**
- Modify: `mobile-ionic/cypress/e2e/equipes.cy.ts` or `mobile-ionic/cypress/e2e/recette-equipes.cy.ts` only where an existing team user journey can cover profile navigation/editing.
- Recheck: `docs/api-reference.md`, `database/init.sql`, `database/migrations/031_team_profile.sql`.

- [x] **Step 1: Add one Cypress journey** for discovery → team profile, and one captain flow that changes name and photo independently; verify a non-captain cannot edit and a blocked lookup behaves as not found.
- [x] **Step 2: Run the targeted mobile and API suites.**

Run: `npm --prefix mobile-ionic run test.unit -- --run`

Run: `npm run api:test`

Run: `npm --prefix mobile-ionic run test.e2e -- --browser chrome --spec cypress/e2e/recette-equipes.cy.ts`

Expected: all unit tests pass; PostgreSQL integration tests may be skipped only when `TEST_DATABASE_URL` is unset; the Cypress team recipe passes against the configured local API/front and test database.

- [x] **Step 3: Run PostgreSQL integration tests** against a disposable database initialized with `database/init.sql` and replayed migrations, then verify the 031 migration can be replayed safely.

Expected: migration is idempotent and team profile persistence/cooldown tests pass.

- [x] **Step 4: Run formatting, checks, and diff review.**

Run: `npm --prefix mobile-ionic run format`

Run: `npm run check`

Run: `git diff --check`

Expected: formatting and checks pass; no conflict-marker, encoding, or whitespace errors.

- [x] **Step 5: Commit the final integration changes** with `test: vérifier le profil d’équipe sur mobile`.

Final verification: `npm run check -- --recette` passed (1,341 mobile tests, 655 API/PostGIS tests, 43 simulated Cypress scenarios). The real-API team recipe passed all 7 scenarios. Discovery and the profile return were checked at 390 px and desktop width. The schema and deployment migrations replayed twice on disposable PostGIS, with the team integration suite passing 10/10 after replay. The existing `TrophyMedal.tsx` lint warning remains.
