# Community security gate

Status: design-only; public community access is intentionally disabled.

## Current identity boundary

The application currently authenticates trading sessions through Deriv OAuth and Deriv WebSocket authorization. A Deriv login ID is a broker account identifier, not a verified MrTradeAssassin community identity. It must never be accepted from a browser request as proof of ownership.

The current Supabase project has no established public application-user identity bridge for community ownership. Do not create public posting, profile, messaging, or moderation endpoints until that bridge is implemented and verified.

## Required identity architecture

1. Establish a first-party MrTradeAssassin account identity using a supported server-verified authentication flow.
2. Link a Deriv account to that identity only after a server-side verification step. Never trust a submitted login ID, email, display name, or browser-supplied owner ID.
3. Issue short-lived, audience-restricted credentials for community APIs. Do not reuse Deriv access tokens as community bearer credentials.
4. Store the immutable first-party subject ID as the owner key. Keep broker account identifiers private and out of public profile records.
5. Define account deletion, unlinking, export, and moderation appeal behavior before public launch.

## Data model proposal (not yet applied)

- community_profiles: one row per verified first-party subject; public handle, display name, avatar reference, visibility and moderation state. No broker login IDs or tokens.
- community_posts: author subject, sanitized body, visibility, moderation state, timestamps and soft-delete metadata.
- community_comments: post ID, author subject, sanitized body, moderation state and timestamps.
- community_reports: reporter subject, target type/ID, reason, review state and timestamps; reporter identity is private.
- community_blocks: owner subject and blocked subject, with uniqueness and self-block prevention.
- community_moderation_audit: append-only staff actions, actor, target, reason and timestamp; never writable by ordinary users.

Every table must enable RLS. User writes must derive ownership from the verified server identity (auth.uid() or an equivalent trusted claim), never from request JSON. Public reads must be explicitly limited to published, non-deleted, non-restricted content. Reports, blocks, private metadata and moderation audit rows must not be publicly readable.

## Abuse and privacy controls

- Enforce server-side body length, content type, request size and per-subject/IP rate limits.
- Sanitize rendered content and disallow arbitrary HTML, scripts and unsafe embeds.
- Add spam/repeat-post controls, reporting, blocking, moderation queues and appeal procedures.
- Keep private messages out of the first release; they materially increase privacy, abuse and retention obligations.
- Log moderation actions without logging access tokens or unnecessary personal data.
- Add automated tests for cross-user reads/writes, forged owner IDs, deleted/restricted content, rate limits and moderation bypass attempts.

## Release gates

Community must remain unavailable until all of the following are demonstrated:

- A server-verified first-party identity exists and is tested independently of Deriv login state.
- Identity linking and unlinking are verified server-side.
- RLS tests prove one user cannot read or mutate another user's private data.
- Moderation, reporting, blocking, rate limiting and deletion flows are operational.
- Security review and abuse-case tests pass.
- Privacy notice and retention policy accurately describe the feature.

No community tables, public endpoints, or production policies are created by this design document. This prevents a misleading or insecure forum from appearing in the product before identity and ownership controls exist.
