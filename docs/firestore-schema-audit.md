# Firestore Schema Audit

This audit is based on repository code, tests, admin tools, and Firebase configuration inspected on 2026-08-11. No representative production export was inspected, so production data validity is not asserted.

## Collection Inventory

| Collection path | Document ID | Purpose | Fields discovered | Reads | Writes |
| --- | --- | --- | --- | --- | --- |
| `products/{productId}` | Firestore auto ID for generated products; legacy/external product IDs may exist | Device/product root document and shared public content document | `name`, `activated`, `inactive`, `preview`, `visibleSections`, `unlockCode`, `processed`, `category`, business card fields, upload labels, `youtubeLink`, password fields, colors, `logo`, `cv`, `businessFile`, `sharedContacts`, `previewLanguage`, possible `updatedAt` | admin, unlock-code lookup, manage device(s), public show page, business/custom-link/upload/video settings, serial export/uploader, control-state | admin product creation, activation, device settings, visibility, business/custom-link/upload/video/song settings, shared contacts, reset/save product data |
| `users/{uid}` | Firebase Auth UID | User profile and activated product list | `country`, `products` | manage-devices | registration, activation via `arrayUnion` |
| `permissions/{productId}` | Product ID | Feature entitlement flags | `business_card`, `custom_link`, `upload_files`, `upload_video`, `upload_songs`, `baby_journal`, `adult_journal`, `animal_tag` | admin, manage-device, `usePermission` | admin product creation and permission editor, serial uploader |
| `serial_numbers/{serialNumber}` | Physical serial number | Serial-to-product mapping and redirect metadata | `productID`, `type`, `redirectUrl`, `createdAt` | redirect, unlock-code lookup, serial CSV export, serial uploader duplicate check, serial migration | serial uploader, serial migration |
| `baby_journals/{productId}` | Product ID | Baby journal profile and records | scalar profile fields, `sleepSchedule`, parent objects, date-keyed investigation maps, asset arrays | baby settings, workspace, preview | admin empty doc creation, baby journal saves |
| `adult_journals/{productId}` | Product ID | Adult journal profile and medical records | scalar profile fields, `vitalSigns`, many date-keyed investigation maps, `consultations`, `followUp`, asset arrays, legacy `testMultiple` | adult settings, workspace, preview | admin empty doc creation, adult journal saves |
| `animal_tag/{productId}` | Product ID | Pet/animal tag profile | `photo`, `name`, `breed`, `age`, `weight`, `color`, `gender`, `height`, `ownerMessage`, `contact`, `isLost` | animal-tag settings/preview | admin empty doc creation, animal-tag save |
| `mail/{mailId}` | Firestore auto ID | Mail extension queue payload for animal location sharing | `to`, `message.subject`, `message.text` | none in app | animal-tag preview enqueue |

No subcollections, collection-group queries, or transactions were found. `writeBatch` is used for serial number upload and serial product migration. `serverTimestamp` is used only on `serial_numbers.createdAt`. `arrayUnion` is used for `users.products` and `products.sharedContacts`.

Cloud Firestore Security Rules are now managed in `firestore.rules`, linked from `firebase.json`, and verified by `src/firestore/rules/firestore-rules.test.ts` through `npm run test:firestore:rules`. Rules deploy separately with `npm run deploy:firestore:rules`.

Cloud Storage Security Rules are now managed in `storage.rules`, linked from `firebase.json`, and verified by `src/storage/rules/storage-rules.test.ts` through `npm run test:storage:rules`. Rules deploy separately with `npm run deploy:storage:rules`.

## Confirmed Mismatches

- Collection names are centralized in an enum inside `baby-journal-settings.tsx`, but many call sites still use raw strings such as `"products"`, `"permissions"`, and `"users"`.
- `products` documents are written as sparse objects in admin/serial creation, but the app often casts `snapshot.data()` to the full `Product` interface.
- `preview`/`visibleSections` values mix underscore and hyphen conventions: `upload_file`, `upload_video`, `animal_tag`, but `upload-songs`, `baby-journal`, and `adult-journal`.
- Several write paths spread UI state directly into Firestore, including legacy product and journal save helpers.
- `sharedContacts` stores numeric `date` while Firestore timestamps are used elsewhere for `serial_numbers.createdAt`.
- Journal records use arbitrary date strings as map keys, not Firestore timestamp fields.
- `serial_numbers.productID` uses uppercase `ID`, while most code uses `productId` in local variables.
- Existing components use unsafe `snapshot.data() as Type`, `useState<any[]>`, and `Record<string, any>` around Firestore boundaries.

## Suspected Mismatches Requiring Production Data

- Some product documents may contain old `preview` literals such as `upload_songs`, `baby_journal`, or `adult_journal`.
- `createdAt` may be a Firestore `Timestamp`, JavaScript `Date`, ISO string, Unix number, or absent on old serial documents.
- `users.products` may be missing, null, or contain non-string values in older accounts.
- Journal asset objects may use `source` instead of `url` in older upload components.
- `animal_tag.gender` may contain empty string or unsupported legacy values.
- Product `category` and `updatedAt` are read by dashboard types but not consistently written by current code.
- Public password protection is enforced in the browser after public product reads. Firestore rules cannot hide password-protected document fields while the current public page reads product data directly.
- Signed-in activation by unlock code remains a bounded client-side query. Rules require a query limit but cannot prove the user knew a valid unlock code without moving activation behind a backend boundary.
- Serial-number direct reads remain public for QR/redirect compatibility.

## Legacy Formats To Support

- Empty `{}` journal and animal-tag documents created by admin flows.
- Sparse `products` documents containing only activation, unlock code, name, preview, and processed fields.
- Missing optional product fields, nullable product fields, and empty string fields.
- Missing `permissions` documents, defaulting to all current permissions.
- Missing `serial_numbers.type`, defaulting to `default`.
- Date-keyed journal maps where keys are user-entered date strings.

## Proposed Canonical Schemas

- Raw Firestore schemas remain permissive and `.passthrough()` where unknown legacy fields may exist.
- Application models are normalized to complete objects before reaching React UI state.
- New writes use canonical field names already present in production-facing code.
- `products.preview` and `products.visibleSections` accept legacy literals at read time and normalize them to current `Preview` enum values.
- `serial_numbers.createdAt` accepts Firestore timestamps and other legacy date-like values at read time, but new writes use `serverTimestamp()`.

## Implementation Structure

- `src/firestore/collections.ts`: collection constants and typed path/reference helpers.
- `src/firestore/schema/primitives.ts`: reusable Zod primitives, validation logging, undefined stripping, and timestamp conversion.
- `src/firestore/schema/*.ts`: one runtime schema module per collection/domain.
- `src/firestore/repositories/*.ts`: read/write APIs for application code.
- Existing domain helpers remain responsible for display/business logic, but Firestore boundary parsing moves into schema modules.

## Risks And Migration Order

1. Add schemas and tests without changing call sites.
2. Migrate product and permissions reads first because they drive routing and access control.
3. Migrate serial/user/admin write flows next because they create linked documents.
4. Migrate journal and animal-tag flows with diff-based updates preserved.
5. Remove duplicate interfaces and final-search direct Firestore access.

The main regression risk is accidentally making sparse legacy documents invalid. The implementation must log validation context without logging complete document contents and must keep UI fallbacks equivalent to the current defaults.

## Security Rules Notes

- System admin access uses only the Firebase Auth custom claim `role == "system-admin"`. `admin-scripts/setAdminClaim.cjs` removes the old `admin` claim while preserving unrelated custom claims.
- Owner access is derived from `users/{uid}.products` containing the product ID.
- Public reads are intentionally allowed for activated products where `inactive != true` so `/show-product` continues to work without authentication.
- Public mail enqueue requires `productId` and validates that the target animal tag is active, lost, and has a matching contact email.
- Cloud Storage reads are aligned to the same public-active product state and owner/admin checks for `images`, `documents`, `audio`, `baby_journal`, `adult_journal`, `animal_tag`, and legacy `uploads` reads.
- Cloud Storage writes are limited to known current paths and bounded content types/sizes. Legacy `uploads` writes are denied while legacy reads remain compatible.
- Stronger privacy requires a backend boundary for public password-gated reads, public media reads, activation, serial redirects, and mail enqueue. Firestore and Storage rules cannot make browser-fetched password-gated content truly private.

## Development bootstrap (2026-10-19)

`admin-scripts/copyToDev.cjs` is a manual, one-way Admin SDK bootstrap from `bussiness-card-bda7f` to the allowlisted `flexpayz-app-dev`. It preserves raw fields/types and document IDs, visits subcollections, redirects document references and recognized production asset/app URLs to dev, and excludes the `mail` queue to avoid replaying outbound mail. Auth UIDs/custom claims remain aligned with copied ownership records. Production schemas and application repository contracts are unchanged. This is an additional offline reader/writer, not an application data-access path. It defaults to read-only inventory and rejects nonempty targets. See `docs/firebase-development.md` for credentials, commands, partial-copy recovery limits, access risks and verification.

The bootstrap scanner uses 100-document reads and up to 10 concurrent subcollection checks, preserving traversal under nonexistent parent documents. Destination creates run with concurrency 10 and retain create-only semantics. Errors propagate after in-flight work settles; no failed records are silently skipped.

Bootstrap `--only auth|firestore|storage` selects independent inventory/copy phases and destination emptiness checks. Firestore-only copies preserve the same validation/URL transformation and exclude mail, but dependent Auth users and Storage files must be copied separately for full app behavior.

## Business card save diagnostics (2026-10-19)

After a business card Firestore write returns `permission-denied`, `businessCardDiagnostics` performs a server read of `users/{authUid}` to report document existence, whether raw `products` is a list, and exact product-ID membership. This diagnostic reader does not normalize the ownership fields, change data, or treat a failed read as missing ownership. Browser logs include the UID and document paths but exclude profile values and token contents. These checks describe local rule prerequisites, not the deployed server's rule evaluation; a separate server read of `products/{productId}` now reports the submitted field metadata, resulting document field types/lengths, and changed field names to investigate shape and editable-key failures. It excludes field values and does not normalize legacy data or modify it. This post-failure read may reflect concurrent changes.

## Owner editor validation simplification (2026-10-20)

The deployed rules reproduced a 1,000-expression-limit failure when an owner edited `about` on a populated 51-field product. Owner updates now enforce ownership and the existing editable-field allowlist, then validate only changed routing/visibility fields (`inactive`, `preview`, `visibleSections`, `previewLanguage`), `cv`, password controls, and the `sharedContacts` list limit. Ordinary profile text no longer receives full-document type/length validation in rules; editor validation remains UX protection, not a security boundary. Unchanged legacy fields no longer block unrelated edits. No collection, field, canonical repository payload, or ID contract changes.

Admin product creation still uses full `isProductShape` validation. Public reads, activation, public contact submission, ownership assignment, and Storage rules are unchanged. In particular, this change does not resolve the existing user-writable ownership-list risk or separate public/private product fields. Rules changes require deployment before editor behavior changes on the hosted Firebase project.

## Development mirror refresh (2026-10-20)

`admin-scripts/mirrorToDev.cjs` is an offline Admin SDK reader of production and reader/writer of the allowlisted dev project. Its default is read-only planning. Explicit apply replaces changed dev documents with transformed production payloads and deletes dev-only documents, including the dev mail queue and subcollections; production mail is never replayed. Existing document updates/deletes check inspected update times. Auth rebuilds retain production UIDs, so ownership IDs are preserved, but source orphaned ownership records remain orphaned. No source schemas, application repositories or production writes change. Dev-only data/schema experiments are discarded. Selected-service refreshes and interruption recovery are documented in `docs/firebase-development.md`.


## Device query cache pilot (2026-12-03)

- My devices and the device workspace now read through `src/query/devices.ts`, which calls the existing typed products, permissions and users repositories. Product and permission reads run concurrently; dashboard product reads populate the same product cache used by the workspace.
- TanStack Query caches are memory-only and scoped to the authenticated product-session route boundary. Switching accounts, signing out or leaving that boundary discards the cache. Public pages do not consume it.
- Queries stay fresh for 30 seconds; inactive entries expire after five minutes. Window focus, reconnection and stale remounts refresh stale queries. Automatic retries are disabled; failed background refreshes retain existing content and expose Retry.
- Workspace writes update cached products and device lists only after repository success. Activation still rechecks the product directly and preserves the existing two-write sequence; only a fully successful activation is added to the cache. Reset invalidates product/list queries. Entering an unmigrated editor marks product/list caches stale so returning to management revalidates existing editor saves.
- Form drafts remain local and are preserved across cache refreshes. This pilot adds no Firestore fields, collection/path changes, schema changes, rule changes, persistent offline cache or realtime subscriptions. Existing activation partial-write and public-password limitations remain unchanged.


## Business card query migration (2026-12-03)

- The business card editor reuses the authenticated product query and updates the shared product/device-list caches after autosave, manual Firestore save and existing CV metadata writes. Manual vCard generation/upload and diagnostic stages remain in their original order; a later Storage failure does not roll back a successful Firestore cache update.
- Draft fields stay local. Focus/reconnection refreshes merge untouched fields while preserving fields changed since the previous server snapshot. Edits made during an in-flight save schedule the next autosave; PDF upload metadata is integrated before text autosave resumes.
- Business card navigation now uses the router with the product ID intact, preserving the in-memory cache between workspace and editor. The legacy-editor invalidation bridge excludes this migrated route.
- Collection names, schemas, payload fields, public rendering, Storage paths and upload validation are unchanged. Existing image/PDF upload controls are retained; this task changes their cache coordination, not their UI or Storage contract.


## Custom link query migration (2026-12-03)

- Custom Link now reads the authenticated product query and saves through the shared product mutation. Successful writes patch product/device-list caches; failed writes retain the last saved destination and the local draft.
- The 1.2-second autosave, explicit save, URL normalization and validation remain. Empty, credential-bearing and unsupported-protocol drafts do not write. Edits made during saves, including reverts, are queued; focus refreshes update clean destinations without replacing unsaved drafts.
- Workspace/custom-link navigation uses the router with the product ID intact. This migrated route is excluded from legacy-editor invalidation. Changing products resets local editor state and cancels the old pending debounce timer.
- Only the existing `products.customLink` field is written. No schema, rules, collection, public redirect/password behavior, or translation changes are introduced.


## Upload Files query migration (2026-12-03)

- Upload Files reuses the authenticated product query and adds per-product/per-slot Storage metadata queries for `documents/{productId}/file1`, `file2` and `file3`. Missing objects resolve as missing; other metadata failures remain query errors, preserving any previously known metadata and exposing Retry. Focus refreshes use the existing 30-second freshness policy.
- Filename drafts stay local, merge only untouched fields on refresh, and retain edits made during saves. Rename, automatic upload naming and removal writes are serialized within the editor and use the shared typed product mutation/cache updates. Upload completion cancels pending metadata reads before caching the returned metadata; failed/cancelled uploads do not publish new metadata.
- Removal still deletes Storage first and clears the filename second. Successful Storage deletion updates the metadata cache even if the subsequent Firestore write fails, with an explicit retry path. A metadata/network failure alone is never treated as proof of deletion.
- Workspace/upload-files navigation now preserves the query cache through router navigation. The migrated route is excluded from legacy-editor invalidation. The shared `FileUploadField` and `useResumableFileUpload` remain in use, including PDF validation, 10 MB limit, progress, cancellation, retry and replacement.
- Only existing `filename1`, `filename2` and `filename3` fields are written. No collection, schema, rules, Storage path, public routing/password or translation changes are introduced.

## Upload Video query migration (2026-12-03)

- Upload Video reads through the authenticated product query and saves the existing `youtubeLink` field through the shared product mutation. Successful writes patch product/device-list caches; failures retain the local draft. Focus refreshes update clean links while preserving unsaved edits and staged removals.
- YouTube details are cached by video ID for explicit Check video requests, using the existing oEmbed/fallback helper. Checking does not publish; Save changes still publishes a checked canonical URL or staged removal. Late checks cannot replace newer drafts, and edits during saves remain unsaved until explicitly checked/saved.
- Workspace/editor navigation uses the router, and this route is excluded from legacy-editor invalidation. No collections, schemas, rules, Storage upload paths, public playback/password behavior or translations change. This editor configures YouTube links and does not upload video files.

## Baby Journal query migration (2026-12-03)

- The Baby Journal editor reads through a dedicated, authenticated-session query keyed by product ID, backed by the existing journal repository. Missing documents still normalize to an empty journal. Initial failures expose Retry; failed background refreshes retain the editor and its drafts. Public journal readers remain separate.
- Focus/reconnection refreshes merge untouched fields while preserving local nested changes, empty values, dated entries and asset arrays. Refresh merging pauses during saves to preserve edits and reverts made while a write is pending. Successful writes acknowledge only submitted dotted paths and patch the journal cache after cancelling in-flight reads; failures retain drafts for manual retry.
- Saves remain explicit and use the existing `baby_journals/{productId}` update contract. Product/device-list data is unaffected by journal writes. Router navigation preserves the journal cache; switching product IDs resets local editor state. Existing photo and shared PDF upload controls remain in place, with asset references staged until Save journal.
- No collection, schema, field, ID, Security Rules, Storage path, public routing/password or translation changes are introduced.

## Adult Journal query migration (2026-12-03)

- The active Adult Journal workspace reads through a dedicated authenticated-session query keyed by product ID, backed by the existing journal repository. Missing documents still normalize to an empty journal. Initial failures expose Retry; failed background refreshes retain drafts and the active section. Public readers remain separate.
- Focus/reconnection refreshes merge untouched paths while preserving local edits, dated-record removals and asset arrays. Merging pauses during saves to retain edits and reverts made while writes are pending. Successful writes acknowledge only submitted paths and patch the journal cache after cancelling in-flight reads. Failed writes retain drafts for explicit retry.
- Manual saving, identifier masking, existing image/PDF controls, and `adult_journals/{productId}` dotted-path update payloads remain. Workspace navigation uses the router and preserves cached data; changing product IDs resets local editor state. The immutable dotted-path cache helper is shared with Baby Journal.
- No collections, schemas, fields, ID semantics, Security Rules, Storage paths, public routing/password behavior or translations change. Unused legacy adult-journal context helpers remain outside this migration.

## Upload Songs query migration (2026-12-03)

- Upload Songs reads the authenticated product query and per-slot Storage metadata queries for `audio/{productId}/song1`, `song2` and `song3`. Missing objects resolve as missing; other metadata failures preserve previously known files and expose Retry. Stale data refreshes on window focus/reconnection without discarding local title drafts.
- Title autosaves, automatic upload naming and removal writes are serialized through the shared product mutation. Successful writes patch product/device-list caches and acknowledge only matching draft revisions. Upload/retry completion cancels pending metadata reads before caching returned metadata; failed or cancelled uploads leave caches unchanged.
- Removal retains the existing Storage-first order. A successful deletion updates metadata even if clearing the Firestore title fails; failed verification reads never imply deletion. Workspace/editor router navigation preserves the cache and this route is excluded from legacy-editor invalidation.
- Only existing `song1`, `song2` and `song3` product fields are written. Shared `FileUploadField`/`useResumableFileUpload`, MP3/M4A/WAV validation, the 25 MB limit, fixed slot order, Storage paths, public playback and password behavior remain unchanged. No schema, rules or translation changes are introduced.

## Public dashboard and business card query migration (2026-12-04)

- `/show-product` now reads the existing typed product repository through a separate memory-only public query client, scoped to the current product ID and public route lifetime. It never reuses owner/editor cache entries. Stale reads refresh on focus/reconnection; product read failures, including failed refreshes, hide cached public content and expose translated Retry.
- Dashboard/business-card navigation uses the router and reuses the public product cache. Other public sections retain their existing full-page links and feature-specific loaders. Zero/one/multiple-section routing, activation redirect and inactive/suspended/archived checks remain in the shared loader.
- Password verification remains local and protects the whole public experience. Dashboard/business-card navigation preserves verification for the same product/password; changed password settings or product IDs reset verification. No password is persisted by this migration.
- Profile/logo URL queries run only for an available, unlocked business card. Missing images resolve as absent; other image refresh failures retain known URLs and show translated Retry. CV/vCard URL reads are cached on demand. Existing download behavior and generated-vCard fallback remain; contact sharing uses a non-retrying mutation through the existing typed repository and preserves validation/consent.
- No Firestore collection, field, schema, rules or Storage path changes. Public-password-gated media still uses direct browser Storage reads and retains the previously documented privacy limitation. New retry/image-refresh copy is translated into English, Swedish and French.

## Public files, songs and video query migration (2026-12-04)

- Public document metadata and audio metadata/download URLs now use per-product/per-slot queries within the isolated public query boundary. Missing objects resolve as absent; transient or permission errors retain prior slot data and expose translated Retry, including partial initial failures. These queries mount only after the shared product availability/password gate permits content.
- Public YouTube details use a per-product/video-ID query with the existing metadata helper. Failed details requests retain cached details or show the existing fallback poster; explicit playback remains available with a translated retry message. Changing the video ID resets the player; refreshing unchanged details does not restart playback.
- Files, songs and video now use router navigation to/from the dashboard, retaining the same-product cache and global password verification. Other public sections remain outside this migration. Audio selection follows slot identity across refreshes and safely resets when its source or selected slot changes; unchanged tracks retain the player instance.
- Document download/share actions remain user initiated through their existing helpers; media blobs are not cached. No Firestore schemas, readers/writers, Storage paths, validation/rules or public-password security contracts change. Direct Storage access retains the existing privacy limitation. New media retry copy is translated into English, Swedish and French.

## Public journal query migration

- Baby and Adult Journal public previews read through product-keyed TanStack queries backed by the existing journal repositories. The public provider keeps their memory cache separate from authenticated editors and clears it when leaving the public product boundary.
- Queries mount only after the shared public password gate opens. Dashboard navigation retains cached journal reads; stale queries refresh on window focus/reconnection. Failed reads, including background failures, hide journal content and expose translated Retry. Missing documents still normalize to empty journals.
- Collections, fields, normalization, write contracts, Security Rules and Storage paths are unchanged.

## Public custom link query integration

- Custom Link consumes the existing public product query's `customLink` field, including its focus/reconnection refresh and shared availability/password gate. No additional query or repository read is needed.
- Dashboard navigation now uses the router to preserve the same-product cache and unlock. Invalid-link Retry explicitly refetches the public product. Destination changes replace pending redirects; unchanged refreshes leave the redirect timer running, and leaving the page or a failed product refresh cancels it.
- Existing URL validation, external navigation and English/Swedish/French copy remain in use. No collection, field, schema, rules or write contract changes.

## Shared Contacts query migration

- The authenticated Shared Contacts route now consumes the managed product query, sharing its memory cache with the workspace and refreshing stale data on focus/reconnection. Initial loading, missing products and read failures have explicit states; failed background refreshes retain cached contacts with Retry.
- Deletion uses the shared non-retrying product mutation and patches product/device-list caches only after success. Confirmation stores normalized contact data, resolves it against the latest cache, and cancels if the contact disappeared or is ambiguous. Pending submissions are guarded; failures retain confirmation for explicit retry. Switching product IDs resets local state.
- Workspace/contact navigation uses the router and no longer triggers legacy editor invalidation. Existing vCard export and `sharedContacts` array replacement remain unchanged. No schema, collection, ID, rules or public translation changes. Concurrent incoming submissions can still race with array replacement; this migration does not introduce atomic deletion or stable contact IDs.

## Animal Tag editor and public query migration

- The Animal Tag editor now reads through a product-keyed authenticated query. Focus/reconnection refresh merges untouched fields, with independent nested contact merging and photo arrays treated as a single value. Unsaved empty values, false toggles and edits made during saves remain local. Switching product IDs resets drafts.
- Explicit saves use a non-retrying mutation through `updateAnimalTag`, cancelling in-flight reads before writing and before publishing the confirmed submitted snapshot to the editor cache. Failed saves retain drafts for manual retry. The existing full normalized update payload, collection fields and Storage photo paths are unchanged.
- The public Animal Tag uses a separate product-keyed query inside the public provider and shared availability/password gate. Loading and failed reads expose translated states; failed background reads hide cached content. Public/editor dashboard navigation uses the router to retain each boundary's cache. Public contact actions and location-mail enqueue behavior are unchanged.
- No schema, collection, document ID, Security Rules or write contract changes. New public loading/error messages are translated into English, Swedish and French.

## Serial redirect query migration

- `/redirect` reads `serial_numbers/{serialNumber}` through the existing typed repository and a serial-keyed query in an isolated route-local client. Results are fresh for 30 seconds; concurrent reads share a request. Leaving the redirect boundary discards this cache.
- Loading, absent serial, unknown serial, unassigned product and lookup failures are distinct states. Failures expose explicit Retry; automatic retries, focus refresh and reconnect refresh are disabled. The serial comes from React Router, and switching serials unmounts the previous redirect consumer so late results cannot navigate for the old serial.
- Navigation runs separately from the query and only once per mounted serial unless explicitly retried after failure. Existing product redirects, Sanitas templates and fallback destinations are preserved, with encoded product IDs. Error messages use centralized English, Swedish and French copy instead of the prior Romanian strings and placeholder support address.
- No collection, schema, fields, Security Rules or write contracts change.

## Device activation mutation migration

- Code verification and confirmed activation now use separate TanStack mutations in the authenticated device boundary. Both are explicitly triggered, never automatically retried or queued by TanStack while offline, and remove unused mutation records immediately. Unlock-code lookups are not stored in query keys or a reusable query cache.
- Confirmation still rereads the product through the typed repository, rejects missing/already-activated products, then writes `activated: true` and adds the product to the user's existing array. Only completion of both writes publishes success and patches the product/device-list caches through the existing activation cache helper.
- The wizard uses mutation pending states with synchronous duplicate-submit guards, ignores results after unmount, and prevents changing confirmation targets during activation. Errors retain explicit recovery actions.
- No collections, schemas, fields, ownership rules or write ordering change. The two existing writes remain non-atomic: a membership failure after the product write can leave partial activation and requires the existing recovery/support path; this migration does not introduce rollback or ownership changes.

## Business Card editor image query migration

- Profile and logo Storage URL lookups now use product/image-keyed queries in the existing authenticated device client. Fresh URLs are reused across editor navigation; stale queries refresh on focus/reconnection. Missing objects resolve to an empty URL, while other failures retain cached URLs and expose explicit image Retry actions.
- Successful image upload/removal callbacks cancel older URL reads and publish the resulting URL/absence to the same cache. The existing uploader, cropper, Storage paths and upload/delete operations remain unchanged. URL caching does not replace browser image-byte caching.
- Manual vCard generation uses the same logo query via `fetchQuery`, reusing fresh values and fetching stale ones. Public image queries remain isolated. No Firestore collection, field, schema, rules or write contract changes; new editor-only copy is English and needs no public translations.
