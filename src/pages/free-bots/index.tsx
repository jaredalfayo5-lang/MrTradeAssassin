// @ts-nocheck
import React from "react";
import "./free-bots.css";

function createBotXml(bot) {
  const id = "ta-free-" + bot.id;
  const isDigitBot = bot.kind === "digit";
  const tradeTypeCategory = isDigitBot ? "digits" : "callput";
  const tradeType = bot.tradeType || "risefall";
  const predictionRequired = ["overunder", "matchesdiffers"].includes(tradeType);
  const predictionInput = predictionRequired
    ? '<value name="PREDICTION"><shadow type="math_number_positive" id="' + id + '-prediction"><field name="NUM">' + bot.prediction + '</field></shadow></value>'
    : "";

  let beforePurchase;
  if (isDigitBot) {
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
  } else {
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
    { id: "sma-" + period + "-rise", name: "SMA " + period + " Trend Rise", group: "Rise / Fall", risk: "Moderate", description: "One fixed-stake Rise contract when the latest tick is above the " + period + "-candle SMA.", kind: "sma", tradeType: "callput", period, direction: "CALL", operator: "GT" },
    { id: "sma-" + period + "-fall", name: "SMA " + period + " Trend Fall", group: "Rise / Fall", risk: "Moderate", description: "One fixed-stake Fall contract when the latest tick is below the " + period + "-candle SMA.", kind: "sma", tradeType: "risefall", period, direction: "PUT", operator: "LT" }
  ]),
  { id: "digit-even", name: "Last Digit Even", group: "Even / Odd", risk: "Moderate", description: "One fixed-stake Even contract when the latest tick's last digit is even.", kind: "digit", tradeType: "evenodd", direction: "DIGITEVEN", property: "EVEN" },
  { id: "digit-odd", name: "Last Digit Odd", group: "Even / Odd", risk: "Moderate", description: "One fixed-stake Odd contract when the latest tick's last digit is odd.", kind: "digit", tradeType: "evenodd", direction: "DIGITODD", property: "ODD" },
  { id: "over-4", name: "Last Digit Over 4", group: "Over / Under", risk: "Moderate", description: "One fixed-stake Over 4 contract when the latest last digit is greater than 4.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 4 },
  { id: "under-5", name: "Last Digit Under 5", group: "Over / Under", risk: "Moderate", description: "One fixed-stake Under 5 contract when the latest last digit is below 5.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 5 },
  { id: "over-6", name: "Last Digit Over 6", group: "Over / Under", risk: "Moderate", description: "One fixed-stake Over 6 contract when the latest last digit is greater than 6.", kind: "digit", tradeType: "overunder", direction: "DIGITOVER", operator: "GT", prediction: 6 },
  { id: "under-3", name: "Last Digit Under 3", group: "Over / Under", risk: "Moderate", description: "One fixed-stake Under 3 contract when the latest last digit is below 3.", kind: "digit", tradeType: "overunder", direction: "DIGITUNDER", operator: "LT", prediction: 3 },
  { id: "matches-0", name: "Last Digit Matches 0", group: "Matches / Differs", risk: "Moderate", description: "One fixed-stake Matches 0 contract when the latest last digit equals 0.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 0 },
  { id: "differs-0", name: "Last Digit Differs 0", group: "Matches / Differs", risk: "Moderate", description: "One fixed-stake Differs 0 contract when the latest last digit is not 0.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 0 },
  { id: "matches-7", name: "Last Digit Matches 7", group: "Matches / Differs", risk: "Moderate", description: "One fixed-stake Matches 7 contract when the latest last digit equals 7.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITMATCH", operator: "EQ", prediction: 7 },
  { id: "differs-7", name: "Last Digit Differs 7", group: "Matches / Differs", risk: "Moderate", description: "One fixed-stake Differs 7 contract when the latest last digit is not 7.", kind: "digit", tradeType: "matchesdiffers", direction: "DIGITDIFF", operator: "NEQ", prediction: 7 }
].map(bot => ({ ...bot, xml: createBotXml(bot) }));

export default function FreeBots({ onOpenBuilder = () => {} }) {
  const loadBot = bot => {
    window.dispatchEvent(new CustomEvent("trade-assassin:inspect-import", {
      detail: { source: bot.xml, name: bot.name }
    }));
    onOpenBuilder();
  };

  return <section className="free-bots-page">
    <div className="free-bots-heading">
      <div>
        <span className="free-bots-eyebrow">TRADE ASSASSIN LIBRARY</span>
        <h2>Free XML Bots</h2>
        <p>20 ready-made DBot XML strategies across Rise/Fall, Even/Odd, Over/Under and Matches/Differs. Each loads stopped, uses a fixed stake and requires manual review and demo start.</p>
      </div>
      <span className="free-bots-count">20 STRATEGIES</span>
    </div>
    <div className="free-bots-safety">DEMO-ONLY · FIXED STAKE 1 USD · 5 TICKS · NO MARTINGALE · NO AUTO-RESTART · LOADING NEVER STARTS A BOT</div>
    <div className="free-bots-grid">
      {BOTS.map((bot, index) => <article className="free-bot-card" key={bot.id}>
        <div className="free-bot-card__top"><span>{String(index + 1).padStart(2, "0")}</span><small>{bot.group}</small></div>
        <h3>{bot.name}</h3>
        <p>{bot.description}</p>
        <div className="free-bot-card__meta"><span>Risk profile: {bot.risk}</span><span>Fixed stake · 5 ticks</span></div>
        <button type="button" onClick={() => loadBot(bot)}>LOAD INTO BOT BUILDER</button>
      </article>)}
    </div>
  </section>;
}
