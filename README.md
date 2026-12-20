# Backtest Bench

A backtester for your own trading strategies on any asset. It runs in the browser and installs as an app on phone and computer.

- **Data library**: upload candle data once (CSV or ZIP, Binance monthly ZIPs as they are), add new months later.
- **Strategy library**: save strategies in JavaScript; settings marked with `// @param` can be changed before each run.
- **Trade management**: position size (% equity, fixed max loss, risk %, fixed quantity), stop loss, take profit, trailing rules and partial booking, all optional.
- **Sync**: your own free Supabase project keeps data and strategies the same on every device. Without it, everything stays on the device.

## Setup

1. Supabase: run `supabase/setup.sql` once in the SQL Editor.
2. App: open the site, go to **Sync & backup**, paste the project URL and the anon public key, then create an account and sign in.
3. Keep-alive: add repository secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY` so `.github/workflows/keep-alive.yml` stops the free project from pausing.
