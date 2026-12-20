-- Persistent, server-only audit trail for asynchronous AI market reviews.
create table if not exists public.ai_market_intelligence_reviews (
    id bigint generated always as identity primary key,
    account_id text not null,
    symbol text not null,
    contract_family text not null,
    model_version text not null,
    assessment text not null check (assessment in ('NO_ANOMALY', 'INSPECT', 'INSUFFICIENT_CONTEXT')),
    notes jsonb not null default '[]'::jsonb,
    validation_accuracy numeric not null check (validation_accuracy >= 0 and validation_accuracy <= 1),
    validation_brier numeric not null check (validation_brier >= 0 and validation_brier <= 2),
    reviewed_at timestamptz not null default now(),
    constraint ai_market_intelligence_notes_array check (jsonb_typeof(notes) = 'array')
);

create index if not exists ai_market_intelligence_reviews_account_time_idx
    on public.ai_market_intelligence_reviews (account_id, reviewed_at desc);
create index if not exists ai_market_intelligence_reviews_market_time_idx
    on public.ai_market_intelligence_reviews (symbol, contract_family, reviewed_at desc);

alter table public.ai_market_intelligence_reviews enable row level security;
revoke all on public.ai_market_intelligence_reviews from anon, authenticated;
grant all on public.ai_market_intelligence_reviews to service_role;

comment on column public.ai_market_intelligence_reviews.account_id is 'HMAC-SHA-256 pseudonymous key of the Deriv account identifier using the server-side service-role secret; raw account identifiers are not stored.';
