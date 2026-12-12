# Historical DTrader V1 (Option A) — Integration Preparation

Status: research/preparation only. No production deployment or merge is authorized.

## Approved target

- Design: Option A, historical dark DTrader interface.
- Scope: full official-source restoration and integration as a separate module.
- Upstream: https://github.com/deriv-com/dtrader-template
- Historical source checkpoint: 4dff3596b95cded79e0b19495454540ac1a584d1 (4 March 2026).
- Legacy removal commit: 6794dd7caa1b962ab410c099daa4ab7642fb7192 (6 March 2026).
- Legacy removal record: https://github.com/deriv-com/dtrader-template/commit/6794dd7caa1b962ab410c099daa4ab7642fb7192
- Upstream cleanup note: docs/cleanup/remove-app-module.md.

## Source findings

The historical source tree contains the legacy `packages/trader/src/App/` and `packages/trader/src/Modules/Trading/` modules. Deriv's cleanup note says these implement the V1 trade form rendered by App, while AppV2 uses its own trade implementation. The legacy App module was removed from the upstream after the selected checkpoint.

The V1 interface is not just CSS. It depends on the trader package's stores, API provider, SmartChart, trading form, contract lifecycle, positions/sidebar components, and shared UI packages. Restoration must retain the source dependency graph and entry point, not copy selected styles into the existing hand-built Manual Trader.

## Host application constraints

- Host repository: jaredalfayo5-lang/MrTradeAssassin.
- Host default branch at preparation time: master.
- Host baseline: 07e1415764069de84b5a89535e464b7265f6bb81.
- Host is a fork of deriv-com/trading-bot-template, not of deriv-com/dtrader-template.
- Host uses React 18 and React Router 7; historical DTrader source has React 18 and React Router 5 expectations. Do not replace host-wide versions without a compatibility proof.
- Existing DBot routes, Blockly workspace, Charts, Market Scanner, Free Bots, and Run/Stop controls must remain intact.
- Existing Manual Trader must not be overwritten until the original source is integrated and verified.

## Integration architecture proposal

1. Keep the official historical DTrader source isolated as a dedicated trader package/module.
2. Restore its historical V1 App entry point and required V1 trade modules from the pinned checkpoint, preserving upstream provenance.
3. Mount it behind a separate Manual Trader/DTrader route in the existing host shell. Do not replace the DBot application root.
4. Implement a narrow session adapter between the historical DTrader store/API expectations and the host's existing authenticated Deriv session. Reuse the existing API socket and authorization; do not initiate a second OAuth flow or duplicate authenticated sockets.
5. Preserve original SmartChart, trade form, proposal lifecycle, contract monitoring, portfolio/positions, and manual sell behavior.
6. Keep every purchase and sale explicitly user-initiated. No automatic execution.
7. Keep source restoration and host integration on isolated branches; only submit a reviewable PR after build/test evidence exists.

## Compatibility and investigation tasks

- Map the historical V1 entry, initialization/store setup, API provider, router, and required imports.
- Compare the historical package's dependency versions and router assumptions against the host.
- Identify whether the host's shared API object can satisfy the historical DTrader API/store contracts without forking the socket.
- Resolve React Router 5-to-7 boundaries by route isolation or a dedicated compatibility adapter; do not downgrade the host router.
- Verify SmartChart package compatibility, CSS/Sass entry points, localization, feature flags, and account state.
- Check whether upstream package assets and build scripts can be included without disturbing Blockly build configuration.

## Verification gates (all required before production)

- Historical V1 interface visually matches the approved dark Option A reference.
- Desktop and mobile layouts render without clipping or hidden purchase controls.
- One shared authenticated Deriv session is used.
- Market list, ticks, chart, contract selection, duration, stake, proposal quote, and quote expiry work.
- Demo-account purchase is confirmed by a real Deriv API response and appears in portfolio/open contracts.
- Manual sell and contract status updates work.
- Error messages from Deriv are surfaced accurately.
- No auto-trading or background purchases.
- DBot Run/Stop, Charts, Scanner, Free Bots, and existing navigation regression tests pass.
- Production deployment is a separate, explicit approval after all gates pass.

## Current operational boundary

This preparation branch is based on the existing MrTradeAssassin repository. The available GitHub connector exposes branch and file/commit operations but no repository-fork creation operation. Therefore, a separate GitHub fork of deriv-com/dtrader-template has not been created. This branch is a safe planning branch, not a claim that the official DTrader repository has been forked.

No production branch was changed. No PR was merged. No Vercel production deployment was triggered. No live or demo trades were placed.
