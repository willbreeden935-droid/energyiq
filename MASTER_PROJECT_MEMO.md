# EnergyIQ — master's project memo (one page)

**Question.** Given a company's consumption, contracts, financial goals and climate commitments, what electricity purchasing decisions should it consider today, and why?

**Problem.** Midsized firms buy power with little market insight: they fix prices at bad times, stay exposed to spikes, and sign PPAs without understanding settlement risk. Tools that help are built for large buyers with trading desks.

**What was built.** A working prototype (website + Python engine): market data pipeline, explainable day-ahead forecasting, a company digital twin, a CVaR-aware procurement optimiser, VPPA analysis, Scope 2 accounting, an event monitor and a no-look-ahead historical backtest. An opt-in AI advisor explains results using only computed numbers.

**Evidence so far (AEMO Victoria, 2015–2020).**
- Forecasting: gradient boosting cut day-ahead MAE ~30% vs persistence (30.5 vs 43.3 AUD/MWh); calibrated 80% intervals hit 77.5% coverage; spike *detection* remains weak (recall 0.20).
- Procurement: an adaptive hedge reduced worst-quarter cost vs market index (582k vs 863k) but did **not** beat a simple 50/50 on total cost. Adding a hypothetical 30% solar VPPA cut simulated cost about 10% and quarterly volatility about 30% versus the adaptive hedge alone — a result tied to that high-price era.

**Takeaway.** The value of company-specific AI is chiefly **risk transparency and decision quality**, not guaranteed savings. Honest reporting of where the model fails is a differentiator.

**Limits.** One market, daily data ending 2020, proxy fixed prices, synthetic company. **Next:** live US/EU feeds, hourly modelling, tariffs, contract ingestion, customer interviews and a pilot.

**Commercial path.** Affordable subscription for midsized buyers and white-label for brokers; free market terminal as acquisition channel.
