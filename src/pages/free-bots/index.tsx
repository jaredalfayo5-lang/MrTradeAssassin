// @ts-nocheck
import React, { useMemo, useState } from "react";
import "./free-bots.css";

function createBotXml(bot, mode = "automated") {
  const id = "ta-free-" + bot.id + "-" + mode;
  const isDigitBot = bot.kind === "digit";
  const tradeTypeCategory = isDigitBot ? "digits" : "callput";
  const tradeType = bot.tradeType || "risefall";
  const predictionRequired = ["overunder", "matchesdiffers"].includes(tradeType);
  const predictionInput = predictionRequired
    ? '<value name="PREDICTION"><shadow type="math_number_positive" id="' + id + '-prediction"><field name="NUM">' + bot.prediction + '</field></shadow></value>'
    : "";

  // Manual templates must visibly contain a native purchase block.
  // The default FALSE guard prevents an unconfigured manual template from
  // placing trades immediately when the user presses Run.
  let beforePurchase = "";
  if (mode === "manual") {
    beforePurchase =
      '<block type="controls_if" id="' + id + '-manual-condition">' +
      '<value name="IF0"><block type="logic_boolean" id="' + id + '-manual-guard"><field name="BOOL">FALSE</field></block></value>' +
      '<statement name="DO0"><block type="purchase" id="' + id + '-purchase"><field name="PURCHASE_LIST">' + bot.direction + '</field></block></statement>' +
      '</block>';
  }
  if (mode === "automated" && isDigitBot) {
    const digitCondition = bot.property
      ? '<block type="math_number_property" id="' + id + '-digit-property">' +
        '<field name="PROPERTY">' + bot.property + '</field>' +
        '<value name="NUMBER_TO_CHECK"><block type="last_digit" id="' + id + '-last-digit"></block></value>' +
        '</block>'
      : '<block type="logic_compare" id="' + id + '-digit-compare">' +
        '<field name="OP">' + bot.operator + '</field>' +
        '<value name="A"><block type="last_digit" id="' + id + '-last-digit"></block></value>' +
        '<value name="B"><shadow type="math_number" id="' + id + '-prediction-shadow"><field name="NUM">' + bot.prediction + '</field></shadow></value>' +
        '</block>';

    beforePurchase = '<block type="controls_if" id="' + id + '-condition">' +
      '<value name="IF0">' + digitCondition + '</value>' +
      '<statement name="DO0"><block type="purchase" id="' + id + '-purchase">' +
      '<field name="PURCHASE_LIST">' + bot.direction + '</field></block></statement>' +
      '</block>';
  } else if (mode === "automated") {
    const indicatorType = bot.kind === "sma" ? "sma_statement" : "rsi_statement";
    const variable = bot.kind === "sma" ? "TA_SMA_" + bot.period : "TA_RSI_" + bot.period;
    beforePurchase = [
      '<block type="' + indicatorType + '" id="' + id + '-indicator">',
      '<field name="VARIABLE">' + variable + '</field>',
      '<statement name="STATEMENT">',
      '<block type="input_list" id="' + id + '-input-list">',
      '<value name="INPUT_LIST"><block type="ohlc_values" id="' + id + '-ohlc">',
      '<field name="OHLCFIELD_LIST">close</field><field name="CANDLEINTERVAL_LIST">60</field>',
      '</block></value>',
      '<next><block type="period" id="' + id + '-period">',
      '<value name="PERIOD"><shadow type="math_number" id="' + id + '-period-value"><field name="NUM">' + bot.period + '</field></shadow></value>',
      '</block></next></block></statement>',
      '<next><block type="controls_if" id="' + id + '-condition">',
      '<value name="IF0"><block type="logic_compare" id="' + id + '-compare">',
      '<field name="OP">' + bot.operator + '</field>',
      '<value name="A">' + (bot.kind === "sma"
        ? '<block type="tick" id="' + id + '-tick"></block>'
        : '<block type="variables_get" id="' + id + '-rsi-value"><field name="VAR">' + variable + '</field></block>') + '</value>',
      '<value name="B">' + (bot.kind === "sma"
        ? '<block type="variables_get" id="' + id + '-sma-value"><field name="VAR">' + variable + '</field></block>'
        : '<shadow type="math_number" id="' + id + '-threshold"><field name="NUM">' + bot.threshold + '</field></shadow>') + '</value>',
      '</block></value>',
      '<statement name="DO0"><block type="purchase" id="' + id + '-purchase"><field name="PURCHASE_LIST">' + bot.direction + '</field></block></statement>',
      '</block></next></block>'
    ].join("");
  }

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
    '</xml>'
  ].join("");
}

const BOTS = [
  ...[5, 8, 10, 14, 20].flatMap(period => [
    { id: "sma-" + period + "-rise", name: "SMA " + period + " Trend Rise", group: "Rise / Fall", risk: "Moderate", description: "Rise when the latest tick is above the " + period + "-period simple moving average.", kind: "sma", tradeType: "callput", period, direction: "CALL", operator: "GT" },
    { id: "sma-" + period + "-fall", name: "SMA " + period + " Trend Fall", group: "Rise / Fall", risk: "Moderate", description: "Fall when the latest tick is below the " + period + "-period simple moving average.", kind: "sma", tradeType: "callput", period, direction: "PUT", operator: "LT" }
  ]),
  { id: "digit-even", name: "Last Digit Even", group: "Even / Odd", risk: "High", description: "Even contract when the last digit is even.", kind: "digit", tradeType: "evenodd", direction: "DIGITEVEN", property: "EVEN" },
  { id: "digit-odd", name: "Last Digit Odd", group: "Even / Odd", risk: "High", description: "Odd contract when the last digit is odd.", kind: "digit", tradeType: "evenodd", direction: "DIGITODD", property: "ODD" },
  { id: "over-4", name: "Last Digit Over 4", group: "Over / Under", risk: "High", description: "Over 4 contract when the last digit is greater than 4.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 4 },
  { id: "under-5", name: "Last Digit Under 5", group: "Over / Under", risk: "High", description: "Under 5 contract when the last digit is below 5.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 5 },
  { id: "over-6", name: "Last Digit Over 6", group: "Over / Under", risk: "High", description: "Over 6 contract when the last digit is greater than 6.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 6 },
  { id: "under-3", name: "Last Digit Under 3", group: "Over / Under", risk: "High", description: "Under 3 contract when the last digit is below 3.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 3 },
  { id: "matches-0", name: "Last Digit Matches 0", group: "Matches / Differs", risk: "High", description: "Matches 0 contract when the last digit equals 0.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 0 },
  { id: "differs-0", name: "Last Digit Differs 0", group: "Matches / Differs", risk: "High", description: "Differs 0 contract when the last digit is not 0.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 0 },
  { id: "matches-7", name: "Last Digit Matches 7", group: "Matches / Differs", risk: "High", description: "Matches 7 contract when the last digit equals 7.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 7 },
  { id: "differs-7", name: "Last Digit Differs 7", group: "Matches / Differs", risk: "High", description: "Differs 7 contract when the last digit is not 7.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 7 }
];

export default function FreeBots({ onOpenBuilder = () => {} }) {
  const [mode, setMode] = useState("manual");
  const [group, setGroup] = useState("All");
  const visibleBots = useMemo(() => group === "All" ? BOTS : BOTS.filter(bot => bot.group === group), [group]);

  const loadBot = bot => {
    const xml = createBotXml(bot, mode);
    window.dispatchEvent(new CustomEvent("trade-assassin:inspect-import", {
      detail: { source: xml, name: bot.name + (mode === "manual" ? " — Manual Template" : " — Automated Rules") }
    }));
    onOpenBuilder();
  };

  return <section className="free-bots-page">
    <div className="free-bots-heading">
      <div>
        <span className="free-bots-eyebrow">TRADE ASSASSIN LIBRARY</span>
        <h2>Free Bots</h2>
        <p>Choose a manual template and build your own entry rules, or load a bot with built-in Blockly rules. No third-party signal feed or external signal service is used.</p>
      </div>
      <span className="free-bots-count">{BOTS.length} STRATEGIES</span>
    </div>

    <div className="free-bots-mode" role="group" aria-label="Bot type">
      <button type="button" className={mode === "manual" ? "is-active" : ""} aria-pressed={mode === "manual"} onClick={() => setMode("manual")}>
        <strong>MANUAL BOTS</strong><span>Blank entry logic — you set the conditions and purchase blocks.</span>
      </button>
      <button type="button" className={mode === "automated" ? "is-active" : ""} aria-pressed={mode === "automated"} onClick={() => setMode("automated")}>
        <strong>AUTOMATED BOTS</strong><span>Prebuilt Blockly conditions — you edit, review and start them yourself.</span>
      </button>
    </div>

    <div className="free-bots-safety">
      {mode === "manual"
        ? "MANUAL MODE · NO PRESET ENTRY SIGNALS · ADD YOUR OWN CONDITIONS · LOADING NEVER STARTS A BOT"
        : "AUTOMATED RULES MODE · NO EXTERNAL SIGNAL FEED · NATIVE DBOT BLOCKS · MANUAL START REQUIRED"}
      <span> DEMO TESTING RECOMMENDED · DEFAULT STAKE 1 USD · 5 TICKS · NO MARTINGALE · NO AUTO-RESTART</span>
    </div>

    <div className="free-bots-filters" aria-label="Filter strategies">
      {["All", "Rise / Fall", "Even / Odd", "Over / Under", "Matches / Differs"].map(item => (
        <button type="button" key={item} className={group === item ? "is-active" : ""} onClick={() => setGroup(item)}>{item}</button>
      ))}
    </div>

    <div className="free-bots-results">
      <span>{visibleBots.length} {mode === "manual" ? "manual templates" : "automated rule templates"}</span>
      <span>Scroll to view every strategy</span>
    </div>

    <div className="free-bots-grid">
      {visibleBots.map((bot, index) => <article className="free-bot-card" key={bot.id}>
        <div className="free-bot-card__top"><span>{String(BOTS.indexOf(bot) + 1).padStart(2, "0")}</span><small>{bot.group}</small></div>
        <h3>{bot.name}</h3>
        <p>{bot.description}</p>
        <div className="free-bot-card__meta"><span>{bot.risk} risk profile</span><span>{mode === "manual" ? "User-defined entry" : "Built-in rules"}</span></div>
        <button type="button" onClick={() => loadBot(bot)}>{mode === "manual" ? "CUSTOMIZE IN BOT BUILDER" : "LOAD RULES INTO BOT BUILDER"}</button>
      </article>)}
    </div>
  </section>;
}
