import React, { useMemo, useState } from "react";
import "./free-bots.css";

type BotCategory = "DollarPrinter" | "Indicators" | "Digits" | "Rise / Fall" | "Candles" | "Volatility";
type FreeBot = { id: string; name: string; category: BotCategory; risk: "Moderate" | "High"; description: string; source: string };

const SOURCE = "https://github.com/alanvito1/ORSTAC";
const RAW_ROOT = "https://raw.githubusercontent.com/alanvito1/ORSTAC/master/";

const BOTS: FreeBot[] = [
  { id:"dp-01",name:"MrTradeAssassin DollarPrinter — Original",category:"DollarPrinter",risk:"High",description:"DollarPrinter-family community strategy XML. Imported as an editable DBot workspace.",source:"Bots_XML/D/$DollarprinterbotOrignal$.xml" },
  { id:"dp-02",name:"MrTradeAssassin DollarPrinter — Original V2",category:"DollarPrinter",risk:"High",description:"Alternate DollarPrinter-family strategy file.",source:"Bots_XML/D/$DollarprinterbotOrignal$ (1) (1).xml" },
  { id:"dp-03",name:"MrTradeAssassin DollarPrinter — Candle Mine",category:"DollarPrinter",risk:"Moderate",description:"Candle-oriented DollarPrinter-family strategy.",source:"Bots_XML/D/DOLLAR PRINTER CANDLE MINE 2.xml" },
  { id:"dp-04",name:"MrTradeAssassin DollarPrinter — KE",category:"DollarPrinter",risk:"High",description:"DollarPrinter community strategy variant.",source:"Bots_XML/D/Dollar printer ke .xml" },
  { id:"dp-05",name:"MrTradeAssassin DollarPrinter — Binary",category:"DollarPrinter",risk:"High",description:"Binary-contract DollarPrinter-family strategy.",source:"Bots_XML/D/Dollar printer 💸💹binary-bot.xml" },
  { id:"dp-06",name:"MrTradeAssassin DollarPrinter — FX Candle",category:"DollarPrinter",risk:"Moderate",description:"Candle-based DollarPrinter-family strategy.",source:"Bots_XML/D/dollar printer fx candle mine.xml" },
  { id:"dp-07",name:"MrTradeAssassin New Dollar Printer — VXY",category:"DollarPrinter",risk:"High",description:"VXY community strategy variant.",source:"Bots_XML/N/New Dollar Printer Bot.VXY(@$).xml" },
  { id:"dp-08",name:"MrTradeAssassin New Dollar Printer — Stake List",category:"DollarPrinter",risk:"High",description:"VXY stake-list strategy variant.",source:"Bots_XML/N/New Dollar Printer Bot.VXY(@$ Stake List.xml" },

  { id:"ind-01",name:"MrTradeAssassin RSI 10 / SMA 50",category:"Indicators",risk:"Moderate",description:"RSI and moving-average confirmation strategy.",source:"Bots_XML/0-9/1-CALL RSI10 SMA50 LESS-OK.xml" },
  { id:"ind-02",name:"MrTradeAssassin RSI Candle Signal",category:"Indicators",risk:"Moderate",description:"RSI-based candle confirmation strategy.",source:"Bots_XML/0-9/0_Danh tia_1_Bot_RSI_Call_tes_Suu tam_Nen Xanh_OK-Nghi Loss 60s.xml" },
  { id:"ind-03",name:"MrTradeAssassin RSI Smart Stop",category:"Indicators",risk:"Moderate",description:"RSI strategy with manual stop logic.",source:"Bots_XML/0-9/0_RSI_Tes_Call Nen xanh_Nên đỏ Stop_Smart_Manual Stop Loss_Name.xml" },
  { id:"ind-04",name:"MrTradeAssassin RSI Trend Entry",category:"Indicators",risk:"Moderate",description:"RSI trend-entry strategy.",source:"Bots_XML/0-9/0_RSI_Tes_Call Nen xanh_Vao lenh cham_OK_Name.xml" },
  { id:"ind-05",name:"MrTradeAssassin Bollinger V3",category:"Indicators",risk:"Moderate",description:"Bollinger-band entry logic.",source:"Bots_XML/0-9/2 -MyBot -BollingerV3_Cham Dang test(5).xml" },
  { id:"ind-06",name:"MrTradeAssassin Bollinger / SMA",category:"Indicators",risk:"Moderate",description:"Bollinger bands with SMA confirmation.",source:"Bots_XML/0-9/2-MyBot -Bollinger 20-2-2 -SMA9-18-D15s-V2.xml" },
  { id:"ind-07",name:"MrTradeAssassin Bollinger Multi-Timeframe",category:"Indicators",risk:"Moderate",description:"Multi-timeframe Bollinger strategy.",source:"Bots_XML/B/BOT BOLLINGER M1 M5 M15 FOX TRADER.xml" },
  { id:"ind-08",name:"MrTradeAssassin Bollinger Bands",category:"Indicators",risk:"Moderate",description:"Bollinger-band strategy.",source:"Bots_XML/B/Bandas de Bollinger (Versao 1.1).xml" },
  { id:"ind-09",name:"MrTradeAssassin Bollinger M1 / M5 / M15",category:"Indicators",risk:"Moderate",description:"Multi-timeframe Bollinger analysis.",source:"Bots_XML/B/Binary Bollinger Band Time frame M1 M5 M15.xml" },
  { id:"ind-10",name:"MrTradeAssassin SMA / EMA / BB",category:"Indicators",risk:"Moderate",description:"Combined moving-average and Bollinger confirmation.",source:"Bots_XML/0-9/0_0_30_7_18_CALL SMA EMA BB NEN CHOT 5$_Name_Use.xml" },
  { id:"ind-11",name:"MrTradeAssassin SMA / EMA Confirmation",category:"Indicators",risk:"Moderate",description:"SMA and EMA confirmation logic.",source:"Bots_XML/0-9/0_0_CALL SMA EMA BB NEN CHOT 5$_30_7_18_Name.xml" },
  { id:"ind-12",name:"MrTradeAssassin SMA Candle Trend",category:"Indicators",risk:"Moderate",description:"SMA with candle-trend confirmation.",source:"Bots_XML/0-9/0_0_CALL SMA SÉT NẾN 10_ MAX LOSS 2-.xml" },
  { id:"ind-13",name:"MrTradeAssassin EMA Cross",category:"Indicators",risk:"Moderate",description:"EMA crossover rise/fall strategy.",source:"Bots_XML/0-9/2. 400_ CROSSING EMA-RF-V100-SMARTIANGLE - BOM.xml" },
  { id:"ind-14",name:"MrTradeAssassin EMA 100 Trend",category:"Indicators",risk:"Moderate",description:"EMA trend filter.",source:"Bots_XML/B/BB+EMA 100  25 SG.xml" },
  { id:"ind-15",name:"MrTradeAssassin EMA / RSI Rise-Fall",category:"Indicators",risk:"Moderate",description:"EMA and RSI directional strategy.",source:"Bots_XML/B/binary-bot Rise Fall Powerfull RSI.xml" },

  { id:"dig-01",name:"MrTradeAssassin Digit Differ Pattern",category:"Digits",risk:"High",description:"Last-digit differs strategy.",source:"Bots_XML/0-9/0_DigitDiff - Chaser MOST 1-0.09-High rate win - Name.xml" },
  { id:"dig-02",name:"MrTradeAssassin Digit Differ Pattern Plus",category:"Digits",risk:"High",description:"Alternative last-digit differs strategy.",source:"Bots_XML/0-9/0_DigitDiff -Chaser Amazing-Bot_1_0.09_-High rate win - Name.xml" },
  { id:"dig-03",name:"MrTradeAssassin Even / Odd Binary",category:"Digits",risk:"High",description:"Even/odd digit contract strategy.",source:"Bots_XML/0-9/15_Binary_Bot_DIGIT_EVEN_ODD_senha.xml" },
  { id:"dig-04",name:"MrTradeAssassin Last-Digit Sequence",category:"Digits",risk:"High",description:"Last-digit sequence and list analysis.",source:"Bots_XML/D/DD-odd_even-last digit list acounting.xml" },
  { id:"dig-05",name:"MrTradeAssassin Even Digit Trader",category:"Digits",risk:"High",description:"Even-digit contract strategy.",source:"Bots_XML/E/EVEN DIGIT,BINRY TRADER MAMUN.XML" },
  { id:"dig-06",name:"MrTradeAssassin Even-Digit Tick Analyzer",category:"Digits",risk:"High",description:"Tick-based even-digit analysis.",source:"Bots_XML/E/EVEN-DIGITS TECHNIQUE TICK ANALYZER BOT 101.xml" },
  { id:"dig-07",name:"MrTradeAssassin Even / Odd Tag",category:"Digits",risk:"High",description:"Even/odd digit strategy template.",source:"Bots_XML/E/Even - Odd Digit Tag .xml" },

  { id:"rf-01",name:"MrTradeAssassin Rise-Fall Target",category:"Rise / Fall",risk:"Moderate",description:"Rise/fall contract with target and stop settings.",source:"Bots_XML/0-9/1_Call Put 0.35 - 0.31 - Bot Rise-fall target_Manual Stop_Name.xml" },
  { id:"rf-02",name:"MrTradeAssassin Rise-Fall Smart Target",category:"Rise / Fall",risk:"Moderate",description:"Rise/fall target strategy.",source:"Bots_XML/B/Bot Rise-fall+target_Name_Smart.xml" },
  { id:"rf-03",name:"MrTradeAssassin Rise-Fall 100",category:"Rise / Fall",risk:"Moderate",description:"Volatility 100 rise/fall strategy.",source:"Bots_XML/B/bot_rise_fall100.xml" },
  { id:"rf-04",name:"MrTradeAssassin Rise-Fall EMA / RSI",category:"Rise / Fall",risk:"Moderate",description:"EMA and RSI directional strategy.",source:"Bots_XML/B/binary-bot Rise Fall Powerfull With 3 EMA and RSI.xml" },

  { id:"can-01",name:"MrTradeAssassin Previous-Candle Follow",category:"Candles",risk:"Moderate",description:"Follows previous-candle direction.",source:"Bots_XML/0-9/1- RS_Fllow Previous Candle Result .xml" },
  { id:"can-02",name:"MrTradeAssassin Three-Candle Pattern",category:"Candles",risk:"Moderate",description:"Three-candle pattern strategy.",source:"Bots_XML/0-9/3candles.xml" },
  { id:"can-03",name:"MrTradeAssassin Three-Minute Candle",category:"Candles",risk:"Moderate",description:"Candle-sequence strategy.",source:"Bots_XML/0-9/3m candle binary.xml" },
  { id:"can-04",name:"MrTradeAssassin Candle Correction",category:"Candles",risk:"Moderate",description:"Candle-correction strategy.",source:"Bots_XML/B/BOT - Candle Correction.v2.xml" },
  { id:"can-05",name:"MrTradeAssassin New-Candle Rise-Fall",category:"Candles",risk:"Moderate",description:"New-candle rise/fall strategy.",source:"Bots_XML/B/BOT-RF-CANDLENEW-V1.3.xml" },
  { id:"can-06",name:"MrTradeAssassin Asian Trend",category:"Candles",risk:"Moderate",description:"Trend and candle confirmation strategy.",source:"Bots_XML/A/ASIAN-trend.xml" },

  { id:"vol-01",name:"MrTradeAssassin Volatility 10 Higher",category:"Volatility",risk:"High",description:"Volatility 10 higher-contract strategy.",source:"Bots_XML/B/BOT  CR TRADER CALL HIGHER LOWER 5 TICKETS VOLATILITY 10 OFFSET + 0.100.xml" },
  { id:"vol-02",name:"MrTradeAssassin Volatility 10 Lower",category:"Volatility",risk:"High",description:"Volatility 10 lower-contract strategy.",source:"Bots_XML/B/BOT  CR TRADER PUT HIGHER LOWER 5 TICKETS VOLATILITY 10 OFFSET - 0.100.xml" },
  { id:"vol-03",name:"MrTradeAssassin Volatility 100",category:"Volatility",risk:"High",description:"Volatility 100 contract strategy.",source:"Bots_XML/B/Binary Volatility 100.xml" },
  { id:"vol-04",name:"MrTradeAssassin Volatility 10 Barrier",category:"Volatility",risk:"High",description:"Volatility 10 barrier strategy.",source:"Bots_XML/B/bot barreira volatility 10 - 50 put.xml" }
];

const LICENSE_COMMENT = " MrTradeAssassin branded import. Source collection: ORSTAC (alanvito1/ORSTAC).\nCopyright (c) 2025 Alan Victor.\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the \"Software\"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED \"AS IS\", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.";

function encodeSourcePath(path: string) {
  return path.split("/").map(part => encodeURIComponent(part)).join("/");
}

function prepareBrandedOneTickXml(source: string, bot: FreeBot) {
  const document = new DOMParser().parseFromString(source, "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error("The source file is not valid XML.");
  const root = document.documentElement;
  root.insertBefore(document.createComment(LICENSE_COMMENT + " Strategy: " + bot.name), root.firstChild);

  Array.from(document.getElementsByTagName("field")).forEach((field: Element) => {
    if (field.getAttribute("name") === "DURATIONTYPE_LIST") field.textContent = "t";
    if (field.getAttribute("name") === "TEXT") {
      const value = field.textContent || "";
      if (/\bby\s+[A-Z][^<]{2,}|https?:\/\/|www\.|telegram|whatsapp|t\.me\//i.test(value)) field.textContent = "MrTradeAssassin";
    }
  });

  Array.from(document.getElementsByTagName("value")).forEach((value: Element) => {
    if (value.getAttribute("name") !== "DURATION") return;
    while (value.firstChild) value.removeChild(value.firstChild);
    const namespace = root.namespaceURI || "http://www.w3.org/1999/xhtml";
    const shadow = document.createElementNS(namespace, "shadow");
    shadow.setAttribute("type", "math_number");
    const number = document.createElementNS(namespace, "field");
    number.setAttribute("name", "NUM");
    number.textContent = "1";
    shadow.appendChild(number);
    value.appendChild(shadow);
  });
  return new XMLSerializer().serializeToString(document);
}

export default function FreeBots({ onOpenBuilder = () => {}, onOpenHybridBots = () => {} }) {
  const [category, setCategory] = useState("All");
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [status, setStatus] = useState("Choose a community strategy to import into the native DBot Builder. Importing never starts a trade.");
  const visibleBots = useMemo(() => category === "All" ? BOTS : BOTS.filter(bot => bot.category === category), [category]);

  const loadBot = async (bot: FreeBot) => {
    if (loadingId) return;
    setLoadingId(bot.id);
    setStatus("Fetching and validating " + bot.name + "…");
    try {
      const response = await fetch(RAW_ROOT + encodeSourcePath(bot.source), { cache: "force-cache" });
      if (!response.ok) throw new Error("Source download failed (HTTP " + response.status + ").");
      const xml = prepareBrandedOneTickXml(await response.text(), bot);
      window.dispatchEvent(new CustomEvent("trade-assassin:inspect-import", { detail: { source: xml, name: bot.name + " — MrTradeAssassin" } }));
      setStatus(bot.name + " is prepared and being loaded into DBot Builder. Review every block and risk setting before running.");
      onOpenBuilder();
    } catch (error: any) {
      setStatus("Could not load " + bot.name + ": " + (error?.message || "unknown import error"));
    } finally {
      setLoadingId(null);
    }
  };

  return <section className="free-bots-page">
    <div className="free-bots-heading">
      <div>
        <span className="free-bots-eyebrow">MRTRADEASSASSIN COMMUNITY LIBRARY</span>
        <h2>Trade Assassin Free Bots</h2>
        <p>44 editable Deriv DBot strategies adapted from the MIT-licensed ORSTAC community collection. Imported XML is branded for MrTradeAssassin and normalized to a 1-tick contract duration.</p>
      </div>
      <span className="free-bots-count">{BOTS.length} XML BOTS</span>
    </div>

    <div className="free-bots-mode">
      <strong>ONE AI SIGNAL AUTHORITY · HYBRID PREDICTION ENGINE</strong>
      <span>These are community strategy files, not approved Hybrid Engine signals. Loading imports XML only; it does not authorize or start automated purchases.</span>
      <button type="button" onClick={onOpenHybridBots}>OPEN ASSASSIN SUPER BOTS</button>
    </div>

    <div className="free-bots-safety">
      DEMO TESTING ONLY · DEFAULT CONTRACT DURATION: 1 TICK · REVIEW STAKE / STOP SETTINGS BEFORE RUNNING
      <span>Community XML may contain different risk-management logic. No bot is represented as profitable or guaranteed.</span>
    </div>

    <div className="free-bots-filters" aria-label="Filter strategies">
      {["All", "DollarPrinter", "Indicators", "Digits", "Rise / Fall", "Candles", "Volatility"].map(item => (
        <button type="button" key={item} className={category === item ? "is-active" : ""} onClick={() => setCategory(item)}>{item}</button>
      ))}
    </div>

    <div className="free-bots-results">
      <span>{visibleBots.length} community XML strategies</span>
      <span>Source: <a href={SOURCE} target="_blank" rel="noreferrer">ORSTAC GitHub · MIT licence</a></span>
    </div>
    <div className="free-bots-status" role="status">{status}</div>

    <div className="free-bots-grid">
      {visibleBots.map((bot, index) => <article className="free-bot-card" key={bot.id}>
        <div className="free-bot-card__top"><span>{String(BOTS.indexOf(bot) + 1).padStart(2, "0")}</span><small>{bot.category}</small></div>
        <h3>{bot.name}</h3>
        <p>{bot.description}</p>
        <div className="free-bot-card__meta"><span>{bot.risk} risk profile</span><span>Editable XML · 1 tick</span></div>
        <button type="button" disabled={!!loadingId} onClick={() => void loadBot(bot)}>{loadingId === bot.id ? "FETCHING XML…" : "LOAD INTO BOT BUILDER"}</button>
      </article>)}
    </div>
  </section>;
}
