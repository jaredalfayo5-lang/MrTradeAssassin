// @ts-nocheck
import React, { useMemo, useState } from "react";
import "./free-bots.css";

function createBotXml(bot) {
  const id = "ta-free-" + bot.id + "-manual";
  const isDigitBot = bot.kind === "digit";
  const tradeTypeCategory = isDigitBot ? "digits" : "callput";
  const tradeType = bot.tradeType || "risefall";
  const predictionRequired = ["overunder", "matchesdiffers"].includes(tradeType);
  const predictionInput = predictionRequired
    ? '<value name="PREDICTION"><shadow type="math_number_positive" id="' + id + '-prediction"><field name="NUM">' + bot.prediction + '</field></shadow></value>'
    : "";
  // Manual template only: no independent SMA, RSI, parity or digit-frequency
  // rule is preloaded. The user defines entry conditions in native DBot.
  const beforePurchase = "";

  return [
    '<xml xmlns="http://www.w3.org/1999/xhtml" collection="false" is_dbot="true">',
    '<block type="trade_definition" id="' + id + '-trade" x="0" y="0">',
    '<statement name="TRADE_OPTIONS">',
    '<block type="trade_definition_market" id="' + id + '-market">',
    '<field name="MARKET_LIST">volidx</field><field name="SUBMARKET_LIST">random_index</field><field name="SYMBOL_LIST">R_100</field>',
    '<next><block type="trade_definition_tradetype" id="' + id + '-tradetype">',
    '<field name="TRADETYPECAT_LIST">' + tradeTypeCategory + '</field><field name="TRADETYPE_LIST">' + tradeType + '</field>',
    '<next><block type="trade_definition_contracttype" id="' + id + '-contract"><field name="TYPE_LIST">' + bot.direction + '</field>',
    '<next><block type="trade_definition_candleinterval" id="' + id + '-candle"><field name="CANDLEINTERVAL_LIST">60</field>',
    '<next><block type="trade_definition_restartbuysell" id="' + id + '-restart"><field name="TIME_MACHINE_ENABLED">FALSE</field>',
    '<next><block type="trade_definition_restartonerror" id="' + id + '-restart-error"><field name="RESTARTONERROR">FALSE</field></block></next>',
    '</block></next></block></next></block></next></block></next></block>',
    '</statement>',
    '<statement name="SUBMARKET"><block type="trade_definition_tradeoptions" id="' + id + '-options">',
    '<mutation has_first_barrier="false" has_second_barrier="false" has_prediction="' + String(predictionRequired) + '"></mutation>',
    '<field name="DURATIONTYPE_LIST">t</field><field name="CURRENCY_LIST">USD</field>',
    '<value name="DURATION"><shadow type="math_number" id="' + id + '-duration"><field name="NUM">5</field></shadow></value>',
    '<value name="AMOUNT"><shadow type="math_number" id="' + id + '-stake"><field name="NUM">1</field></shadow></value>',
    predictionInput,
    '</block></statement></block>',
    '<block type="before_purchase" id="' + id + '-before" x="0" y="420"><statement name="BEFOREPURCHASE_STACK">',
    beforePurchase,
    '</statement></block>',
    '<block type="after_purchase" id="' + id + '-after" x="0" y="760"><statement name="AFTERPURCHASE_STACK">',
    '<block type="trade_again" id="' + id + '-trade-again"></block>',
    '</statement></block>',
    '</xml>'
  ].join("");
}

const BOTS = [
  ...[5, 8, 10, 14, 20].flatMap(period => [
    { id: "sma-" + period + "-rise", name: "SMA " + period + " Trend Rise", group: "Rise / Fall", risk: "Moderate", description: "Manual Rise contract template for a " + period + "-period SMA study. No indicator entry condition is preloaded.", kind: "sma", tradeType: "callput", period, direction: "CALL", operator: "GT" },
    { id: "sma-" + period + "-fall", name: "SMA " + period + " Trend Fall", group: "Rise / Fall", risk: "Moderate", description: "Manual Fall contract template for a " + period + "-period SMA study. No indicator entry condition is preloaded.", kind: "sma", tradeType: "callput", period, direction: "PUT", operator: "LT" }
  ]),
  { id: "digit-even", name: "Last Digit Even", group: "Even / Odd", risk: "High", description: "Manual Even contract template. No parity trigger or automated signal is preloaded.", kind: "digit", tradeType: "evenodd", direction: "DIGITEVEN", property: "EVEN" },
  { id: "digit-odd", name: "Last Digit Odd", group: "Even / Odd", risk: "High", description: "Manual Odd contract template. No parity trigger or automated signal is preloaded.", kind: "digit", tradeType: "evenodd", direction: "DIGITODD", property: "ODD" },
  { id: "over-4", name: "Last Digit Over 4", group: "Over / Under", risk: "High", description: "Manual Over 4 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 4 },
  { id: "under-5", name: "Last Digit Under 5", group: "Over / Under", risk: "High", description: "Manual Under 5 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 5 },
  { id: "over-6", name: "Last Digit Over 6", group: "Over / Under", risk: "High", description: "Manual Over 6 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 6 },
  { id: "under-3", name: "Last Digit Under 3", group: "Over / Under", risk: "High", description: "Manual Under 3 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 3 },
  { id: "matches-0", name: "Last Digit Matches 0", group: "Matches / Differs", risk: "High", description: "Manual Matches 0 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 0 },
  { id: "differs-0", name: "Last Digit Differs 0", group: "Matches / Differs", risk: "High", description: "Manual Differs 0 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 0 },
  { id: "matches-7", name: "Last Digit Matches 7", group: "Matches / Differs", risk: "High", description: "Manual Matches 7 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 7 },
  { id: "differs-7", name: "Last Digit Differs 7", group: "Matches / Differs", risk: "High", description: "Manual Differs 7 contract template. Add your own entry condition before running.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 7 }
];

export default function FreeBots({ onOpenBuilder = () => {}, onOpenHybridBots = () => {} }) {
  const [group, setGroup] = useState("All");
  const visibleBots = useMemo(() => group === "All" ? BOTS : BOTS.filter(bot => bot.group === group), [group]);

  const loadBot = bot => {
    const xml = createBotXml(bot);
    window.dispatchEvent(new CustomEvent("trade-assassin:inspect-import", {
      detail: { source: xml, name: bot.name + " — Manual Template" }
    }));
    onOpenBuilder();
  };

  return <section className="free-bots-page">
    <div className="free-bots-heading">
      <div>
        <span className="free-bots-eyebrow">TRADE ASSASSIN LIBRARY</span>
        <h2>Free Bots</h2>
        <p>Choose a manual template and define your own entry rules. Automated AI recommendations now come exclusively from the Hybrid Prediction Engine.</p>
      </div>
      <span className="free-bots-count">{BOTS.length} STRATEGIES</span>
    </div>

    <div className="free-bots-mode" role="note">
      <strong>ONE AI SIGNAL SOURCE · HYBRID PREDICTION ENGINE</strong>
      <span>Independent prebuilt SMA, RSI and digit-rule bots have been retired. Use the Hybrid Engine for automated AI signals; manual templates remain available in DBot Builder.</span>
      <button type="button" onClick={onOpenHybridBots}>OPEN HYBRID ENGINE BOTS</button>
    </div>

    <div className="free-bots-safety">
      MANUAL TEMPLATES ONLY · NO PRESET ENTRY SIGNALS · ADD YOUR OWN CONDITIONS · LOADING NEVER STARTS A BOT
      <span> DEMO TESTING RECOMMENDED · DEFAULT STAKE 1 USD · 5 TICKS · NO MARTINGALE · NO AUTO-RESTART</span>
    </div>

    <div className="free-bots-filters" aria-label="Filter strategies">
      {["All", "Rise / Fall", "Even / Odd", "Over / Under", "Matches / Differs"].map(item => (
        <button type="button" key={item} className={group === item ? "is-active" : ""} onClick={() => setGroup(item)}>{item}</button>
      ))}
    </div>

    <div className="free-bots-results">
      <span>{visibleBots.length} manual templates</span>
      <span>Scroll to view every strategy</span>
    </div>

    <div className="free-bots-grid">
      {visibleBots.map((bot, index) => <article className="free-bot-card" key={bot.id}>
        <div className="free-bot-card__top"><span>{String(BOTS.indexOf(bot) + 1).padStart(2, "0")}</span><small>{bot.group}</small></div>
        <h3>{bot.name}</h3>
        <p>{bot.description}</p>
        <div className="free-bot-card__meta"><span>{bot.risk} risk profile</span><span>User-defined entry</span></div>
        <button type="button" onClick={() => loadBot(bot)}>CUSTOMIZE IN BOT BUILDER</button>
      </article>)}
    </div>
  </section>;
}
