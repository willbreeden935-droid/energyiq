# Competitive analysis — EnergyIQ (updated 2026-12-13)

Desk research only; pricing from public pages, unverified where marked. No customer interviews yet.

## Target customer
Mid-sized commercial and industrial buyers in ERCOT's competitive retail areas: roughly 2–100 GWh/yr (multi-site
retailers, cold storage, light manufacturing, hospitals, school districts, mid-size data/telecom sites). They usually
have a facilities or finance lead but no energy trading desk.

## Their workflow today
1. A broker runs an RFP with several retail electric providers (REPs) every 1–3 years.
2. The buyer compares headline fixed rates. Pass-through terms (TDU charges, ancillary services, capacity-related
   or regulatory line items) often differ between offers, which makes them hard to compare.
3. Timing of the contract signature is driven by renewal dates, not market conditions.
4. Renewable goals are met with unbundled RECs; PPAs are seen as too complex below ~50 GWh/yr.
5. Bill shocks (Winter Storm Uri 2021, summer scarcity pricing) drive interest in risk management and demand response.
Practitioner write-ups from Texas buyer events in 2026 highlight these themes: asking suppliers to split energy from
pass-throughs, regulatory-change clauses (e.g. SB6, possible 4CP changes), and checking demand-response terms.

## Competitor map
| Product | What it does | Customer | Public pricing | Gap for our customer |
|---|---|---|---|---|
| **Grid Status** | ISO market data: web app, open-source Python library (BSD-3), hosted API | Analysts, traders, developers | Library free; hosted API free tier ≈500k rows/month (third-party listing); paid tiers not public on the page we read | Data, not company-specific contract exposure or procurement decisions |
| **Yes Energy** (PowerSignals, QuickSurf, etc.) | Deep nodal market data and analytics | Traders, asset managers, developers, utilities | Enterprise contracts (not public) | Built for trading desks; priced and designed for experts |
| **LevelTen Energy** | PPA marketplace, quarterly PPA Price Index, transaction support | Large corporate buyers, developers | Index summaries public; platform by contract | Strong for PPA deal-making; not focused on retail-contract risk of mid-size buyers |
| **Energy brokers and procurement platforms** (e.g. national brokers and REP-comparison platforms) | Run tenders, compare REP offers | SMB to mid-market | Usually paid by supplier commission | Incentive tied to signing; limited transparent risk analytics |
| **Enverus, Aurora, S&P Global** | Fundamentals, long-term price forecasts | Utilities, investors, large buyers | Enterprise | Expensive; not a self-serve buyer tool |
| **Sustainability / Scope 2 platforms** | Emissions accounting, REC tracking | ESG teams | Varies | Report the past; don't link to price risk or contracts |

## What competitors already do well (not unprecedented)
Price data, PPA analytics, price forecasting, Scope 2 accounting and procurement advisory all exist. EnergyIQ does not
claim novelty for any single capability.

## Potential differentiation (hypotheses to test, not verified)
1. **Contract-aware exposure**: a buyer's actual hourly load × actual contract terms × real ERCOT prices, showing
   which part of a price move reaches *their* bill.
2. **Transparent, testable forecasts**: published backtests vs simple baselines, including where ML loses.
3. **One place for fixed vs index vs VPPA vs battery/DR**, with CVaR and plain-language explanations.
4. **Price point for the mid-market** (self-serve, broker-independent).

## Data needs
| Need | Public? |
|---|---|
| ERCOT hub/zone prices, load, fuel mix | Public (ERCOT MIS; gridstatus library) |
| Weather forecasts | Public (Open-Meteo, NOAA); Open-Meteo free tier is non-commercial → commercial use needs its paid API |
| Retail offers, TDU charges | Partly public (PUCT tariffs); real offers come from the buyer or broker |
| PPA prices | Proprietary (LevelTen etc.); use user-entered quotes or labelled scenarios |
| Forward curves | Proprietary (ICE/CME data licences) → not used |

## Commercial barriers
Brokers control many customer relationships; buyers distrust new vendors with bill data; forward-curve and PPA data
are licensed; regulatory complexity (TDU charges, 4CP) needs maintenance; Open-Meteo commercial licence needed.

## Willingness-to-pay hypotheses
- H1: A buyer spending US$1–10 m/yr on power will pay US$5–20 k/yr if EnergyIQ shows a credible reduction in
  bad-year (CVaR) cost or catches a mispriced pass-through.
- H2: Brokers will pay per-client seats (white label) to show transparent risk analysis.
- H3: Demand-response/battery screening is a lead-in product (free) that converts to paid procurement analytics.

## Interview questions (first 15 interviews)
1. When did your current contract start and end, and who chose the timing?
2. What share of your bill is energy vs delivery vs pass-throughs?
3. Were you hit by Uri (2021) or a summer scarcity event? What did it cost?
4. Have you considered index or block-and-index products? Why or why not?
5. What would make you trust a recommendation enough to act on it?
6. Who signs off on renewable purchases, and what would a PPA need to show?
7. Could you share 12 months of interval data? Under what conditions?
