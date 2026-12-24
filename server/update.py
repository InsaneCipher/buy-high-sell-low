"""Fetch your portfolio and save it to data/local.json.

    python update.py

This one file does everything, and yfinance is all it needs installed:
  1. reads your Trading 212 exports (CSV) from data/trading212/
  2. downloads prices from Yahoo Finance into data/portfolio.db
  3. writes data/local.json for the site

The data folder sits next to this file. It's safe to run every few minutes:
trades are never counted twice, and a failed download keeps the last prices.
"""
import csv
import json
import math
import os
import sqlite3
import sys
import time
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DB, LOCAL, EXPORTS = DATA / "portfolio.db", DATA / "local.json", DATA / "trading212"
# Optional corrections, e.g. {"IE00BFMXXD54": "VUAG.L"}
SYMBOLS = DATA / "symbols.json"
# Which stocks are in your pies, e.g. {"My pie": ["NVDA", "AAPL", "MSFT"]}
PIES = DATA / "pies.json"

SCHEMA = """
-- Everything the site needs. Times are UTC. The database stays on your machine.

CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- kind is 'holding' for things you own, 'fx' for exchange rates like GBPUSD=X.
-- An exchange rate's currency is the one a pound is being priced in.
CREATE TABLE IF NOT EXISTS instruments (
    symbol   TEXT PRIMARY KEY,          -- Yahoo symbol, e.g. NVDA or VUAG.L
    label    TEXT NOT NULL,             -- what the site shows, e.g. VUAG
    name     TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (currency IN ('GBP', 'USD', 'EUR')),
    kind     TEXT NOT NULL DEFAULT 'holding' CHECK (kind IN ('holding', 'fx'))
);

-- quantity is negative for a sale. gbp_amount is always positive:
-- the pounds you paid, or the pounds you got back, including fees.
CREATE TABLE IF NOT EXISTS trades (
    id         INTEGER PRIMARY KEY,
    symbol     TEXT NOT NULL REFERENCES instruments(symbol),
    ts         INTEGER NOT NULL,        -- unix seconds
    quantity   REAL NOT NULL CHECK (quantity <> 0),
    price      REAL NOT NULL CHECK (price > 0),   -- per share, in the instrument's currency
    gbp_amount REAL NOT NULL CHECK (gbp_amount >= 0),
    ref        TEXT UNIQUE              -- the broker's own ID, so nothing is imported twice
);

CREATE TABLE IF NOT EXISTS prices_1m (
    symbol TEXT NOT NULL REFERENCES instruments(symbol),
    ts     INTEGER NOT NULL,            -- unix seconds, start of the minute
    open REAL, high REAL, low REAL, close REAL NOT NULL, volume INTEGER,
    PRIMARY KEY (symbol, ts)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS prices_1d (
    symbol TEXT NOT NULL REFERENCES instruments(symbol),
    day    TEXT NOT NULL,               -- YYYY-MM-DD
    open REAL, high REAL, low REAL, close REAL NOT NULL, volume INTEGER,
    PRIMARY KEY (symbol, day)
) WITHOUT ROWID;
"""

# Rows that aren't trades. Anything else unknown is reported, never guessed.
IGNORED = ("deposit", "withdrawal", "dividend", "interest", "lending", "currency conversion",
           "spending", "card", "cashback", "new card", "transfer")
FX = {"USD": ("GBPUSD=X", "Pound to dollar"), "EUR": ("GBPEUR=X", "Pound to euro")}
EURO_SUFFIX = {"NL": ".AS", "DE": ".DE", "FR": ".PA", "ES": ".MC", "IT": ".MI", "BE": ".BR",
               "FI": ".HE", "PT": ".LS", "AT": ".VI", "IE": ".IR"}


# ---- 1. Trades ----

def yahoo_symbol(ticker, isin, currency, overrides):
    if isin in overrides:
        return overrides[isin]
    base = ticker.replace(".", "-").replace("/", "-")
    if currency == "USD":
        return base
    if currency in ("GBP", "GBX"):
        return base + ".L"
    if currency == "EUR" and isin[:2] in EURO_SUFFIX:
        return base + EURO_SUFFIX[isin[:2]]
    raise ValueError(f"I don't know which exchange {ticker} ({isin}, {currency}) is on. "
                     f'Add it to {SYMBOLS} like this: {{"{isin}": "YAHOO-SYMBOL"}}')


def number(row, column):
    text = (row.get(column) or "").strip().replace(",", "")
    if not text:
        raise ValueError(f"the '{column}' column is empty")
    return float(text)


def parse(row, overrides):
    """One CSV row as a trade, or None if it isn't one."""
    action = row["Action"].strip().lower()
    if action.endswith(" buy"):
        sign = 1
    elif action.endswith(" sell"):
        sign = -1
    elif action.startswith(IGNORED):
        return None
    else:
        raise ValueError(f"unknown action '{row['Action']}'")

    when = datetime.fromisoformat((row.get("Time (UTC)") or row.get("Time") or "").strip())
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    currency, price = row["Currency (Price / share)"].strip(), number(row, "Price / share")
    symbol = yahoo_symbol(row["Ticker"].strip(), row["ISIN"].strip(), currency, overrides)
    if currency == "GBX":
        currency, price = "GBP", price / 100
    if currency not in ("GBP", *FX):
        raise ValueError(f"prices in {currency} aren't supported yet")
    # Older files name the currency in the heading: Total (GBP).
    if row.get("Total (GBP)"):
        total = number(row, "Total (GBP)")
    elif row.get("Currency (Total)", "").strip() == "GBP":
        total = number(row, "Total")
    else:
        raise ValueError("the total isn't in pounds")
    return {
        "ref": row["ID"].strip(), "symbol": symbol, "label": row["Ticker"].strip(),
        "name": row["Name"].strip(), "currency": currency, "ts": int(when.timestamp()),
        "quantity": sign * number(row, "No. of shares"), "price": price, "gbp": abs(total),
    }


def read_exports():
    files = sorted(EXPORTS.glob("*.csv"))
    if not files:
        sys.exit(f"No CSV files found. Save your Trading 212 exports in {EXPORTS}")
    overrides = json.loads(SYMBOLS.read_text("utf-8")) if SYMBOLS.exists() else {}
    trades, problems = {}, []
    for path in files:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            for line, row in enumerate(csv.DictReader(handle), start=2):
                try:
                    trade = parse(row, overrides)
                except (KeyError, ValueError, AttributeError) as error:
                    problems.append(f"  {path.name}, line {line}: {error}")
                    continue
                if trade:
                    trades[trade["ref"] or f"{trade['ts']}-{trade['symbol']}-{trade['quantity']}"] = trade
    if problems:
        sys.exit("Nothing was imported, because these rows need a look:\n" + "\n".join(problems))
    return trades


def open_database():
    if DB.exists():
        with closing(sqlite3.connect(DB)) as db:
            row = db.execute("SELECT value FROM meta WHERE key='sample'").fetchone()
        if row and row[0] == "1":
            DB.replace(DB.with_name("portfolio-sample.db"))
            print("Moved the made-up data to data/portfolio-sample.db.")
    db = sqlite3.connect(DB)
    db.executescript(SCHEMA)
    db.execute("INSERT OR IGNORE INTO meta VALUES ('sample', '0')")
    return db


def import_trades():
    trades = read_exports()
    with closing(open_database()) as db, db:
        before = db.execute("SELECT COUNT(*) FROM trades").fetchone()[0]
        for ref, t in sorted(trades.items(), key=lambda item: item[1]["ts"]):
            db.execute("INSERT OR IGNORE INTO instruments VALUES (?,?,?,?,'holding')",
                       (t["symbol"], t["label"], t["name"], t["currency"]))
            if t["currency"] in FX:
                symbol, name = FX[t["currency"]]
                db.execute("INSERT OR IGNORE INTO instruments VALUES (?,?,?,?,'fx')",
                           (symbol, f"GBP/{t['currency']}", name, t["currency"]))
            db.execute("INSERT OR IGNORE INTO trades (symbol, ts, quantity, price, gbp_amount, ref) "
                       "VALUES (?,?,?,?,?,?)",
                       (t["symbol"], t["ts"], t["quantity"], t["price"], t["gbp"], ref))
        rows = db.execute("SELECT COUNT(*), COUNT(DISTINCT symbol), "
                          "SUM(CASE WHEN quantity > 0 THEN gbp_amount ELSE -gbp_amount END) FROM trades").fetchone()
        short = db.execute("SELECT symbol FROM trades GROUP BY symbol HAVING SUM(quantity) < -1e-6").fetchall()
    print(f"{rows[0] - before} new trades. In total: {rows[0]} trades in {rows[1]} stocks, £{rows[2]:,.2f} put in.")
    if short:
        print("You've sold more than the files show you buying, so an earlier export is missing for:",
              ", ".join(s for s, in short))


# ---- 2. Prices ----

def bars(yf, symbol, currency, period, interval):
    """Rows of (timestamp, open, high, low, close, volume), in pounds, dollars or euros."""
    # Report failures instead of returning an empty table. Older versions use an argument.
    strict = {}
    if hasattr(yf, "config"):
        yf.config.debug.hide_exceptions = False
    else:
        strict["raise_errors"] = True
    ticker = yf.Ticker(symbol)
    frame = ticker.history(period=period, interval=interval, prepost=False,
                           auto_adjust=False, actions=False, **strict)
    quoted = (ticker.history_metadata or {}).get("currency", currency)
    # Yahoo quotes some London shares in pence.
    scale = 0.01 if quoted in ("GBp", "GBX") else 1
    if (("GBP" if scale != 1 else quoted) != currency):
        raise ValueError(f"Yahoo lists it in {quoted}, but you bought it in {currency}. "
                         "Correct the symbol in data/symbols.json")
    rows = []
    for stamp, row in frame.iterrows():
        if not math.isfinite(row["Close"]):
            continue
        prices = [float(row[c]) * scale if math.isfinite(row[c]) else None for c in ("Open", "High", "Low", "Close")]
        volume = int(row["Volume"]) if math.isfinite(row["Volume"]) else 0
        rows.append((stamp, *prices, volume))
    return rows


def fill_missing_days(db, symbol):
    """Yahoo's daily prices sometimes skip recent days. Work those out from the minutes."""
    db.execute("""
        INSERT OR IGNORE INTO prices_1d
        SELECT m.symbol, m.day, a.open, m.high, m.low, b.close, m.volume
        FROM (SELECT symbol, date(ts, 'unixepoch') AS day, MIN(ts) AS first, MAX(ts) AS last,
                     MAX(COALESCE(high, close)) AS high, MIN(COALESCE(low, close)) AS low, SUM(volume) AS volume
              FROM prices_1m WHERE symbol = ? GROUP BY day) AS m
        JOIN prices_1m AS a ON a.symbol = m.symbol AND a.ts = m.first
        JOIN prices_1m AS b ON b.symbol = m.symbol AND b.ts = m.last""", (symbol,))


def update_prices(yf, db, symbol, currency):
    today = datetime.now(timezone.utc).date().isoformat()
    checked = db.execute("SELECT value FROM meta WHERE key=?", (f"daily:{symbol}",)).fetchone()
    first_today = not checked or checked[0] != today
    # The first run of a day refetches the week, so the end of the last day isn't lost.
    minutes = bars(yf, symbol, currency, "7d" if first_today else "1d", "1m")
    db.executemany("INSERT OR REPLACE INTO prices_1m VALUES (?,?,?,?,?,?,?)",
                   [(symbol, int(r[0].timestamp()), *r[1:]) for r in minutes])

    # Full daily history once, then one refresh a day to settle the closes.
    if first_today:
        daily = bars(yf, symbol, currency, "1mo" if checked else "2y", "1d")
        db.executemany("INSERT OR REPLACE INTO prices_1d VALUES (?,?,?,?,?,?,?)",
                       [(symbol, r[0].date().isoformat(), *r[1:]) for r in daily])
        if daily:
            db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (f"daily:{symbol}", today))
    fill_missing_days(db, symbol)
    # Keep the newest day in step with the minutes.
    if minutes:
        last = minutes[-1]
        same = [r for r in minutes if r[0].date() == last[0].date()]
        lows, highs = [r[3] or r[4] for r in same], [r[2] or r[4] for r in same]
        db.execute("INSERT OR REPLACE INTO prices_1d VALUES (?,?,?,?,?,?,?)",
                   (symbol, last[0].date().isoformat(), same[0][1], max(highs), min(lows), last[4],
                    sum(r[5] for r in same)))
    return len(minutes)


def check_against_trades(db):
    """A price far from what you paid usually means the wrong symbol."""
    for symbol, day, paid in db.execute(
            "SELECT symbol, date(ts, 'unixepoch'), price FROM trades").fetchall():
        row = db.execute("SELECT low, high FROM prices_1d WHERE symbol=? AND day=?", (symbol, day)).fetchone()
        if row and None not in row and not row[0] * 0.97 <= paid <= row[1] * 1.03:
            print(f"  Check {symbol}: you paid {paid:g} on {day}, but Yahoo's range that day was "
                  f"{row[0]:g} to {row[1]:g}. It may be the wrong symbol, or the stock may have split.")


def fetch_prices():
    import yfinance as yf  # only this step needs it

    with closing(sqlite3.connect(DB)) as db:
        failed = []
        instruments = db.execute("SELECT symbol, currency FROM instruments ORDER BY kind, symbol").fetchall()
        for symbol, currency in instruments:
            try:
                with db:
                    count = update_prices(yf, db, symbol, currency)
                print(f"  {symbol}: {count} minutes")
            except Exception as error:  # one bad symbol shouldn't stop the rest
                failed.append(symbol)
                print(f"  {symbol}: failed, keeping the last prices. {error}")
            time.sleep(0.3)
        check_against_trades(db)
        with db:
            db.execute("INSERT OR REPLACE INTO meta SELECT 'updated', MAX(ts) + 60 FROM prices_1m "
                       "JOIN instruments USING (symbol) WHERE kind='holding' HAVING MAX(ts) IS NOT NULL")
    print(f"Fetched {len(instruments) - len(failed)} of {len(instruments)}.")
    if len(failed) == len(instruments):
        sys.exit("Yahoo didn't return anything. It may be limiting requests, so try again in a while.")


# ---- 3. JSON ----

def tag_pies(trades, labels):
    """Mark the trades a pie made. Trading 212's export doesn't say, but a pie
    trades several of its stocks on the same day, which one-off purchases don't."""
    if not PIES.exists():
        return
    try:
        pies = json.loads(PIES.read_text("utf-8-sig"))
        pies = {str(name): {str(s).upper() for s in stocks} for name, stocks in pies.items()}
    except (ValueError, AttributeError, TypeError) as error:
        print(f"Skipped your pies, because {PIES} isn't written correctly: {error}")
        return
    for name, stocks in pies.items():
        batches = {}
        for trade in trades:
            if labels[trade["symbol"]].upper() in stocks and "pie" not in trade:
                key = (trade["ts"] // 86400, trade["quantity"] > 0)
                batches.setdefault(key, {}).setdefault(trade["symbol"], []).append(trade)
        for batch in batches.values():
            if len(batch) < min(3, len(stocks)):
                continue
            times = sorted(t["ts"] for same in batch.values() for t in same)
            middle = times[len(times) // 2]
            for same in batch.values():
                # If you also bought one of these yourself that day, take the one made with the rest.
                min(same, key=lambda t: abs(t["ts"] - middle))["pie"] = name


def load(db):
    meta = dict(db.execute("SELECT key, value FROM meta"))
    instruments = []
    for symbol, label, name, currency, kind in db.execute(
            "SELECT symbol, label, name, currency, kind FROM instruments"):
        daily = db.execute("SELECT day, close FROM prices_1d WHERE symbol=? ORDER BY day", (symbol,)).fetchall()
        # This week of minutes, plus the week before to compare it with.
        minute = db.execute(
            "SELECT ts / 60, close FROM prices_1m WHERE symbol=? AND ts > "
            "(SELECT MAX(ts) FROM prices_1m) - 16 * 86400 ORDER BY ts", (symbol,)).fetchall()
        instruments.append({
            "symbol": symbol, "label": label, "name": name, "currency": currency, "kind": kind,
            "daily": {"d": [r[0] for r in daily], "c": [round(r[1], 4) for r in daily]},
            "minute": {"t": [r[0] for r in minute], "c": [round(r[1], 4) for r in minute]},
        })
    trades = [dict(zip(("symbol", "ts", "quantity", "price", "gbp"), row)) for row in
              db.execute("SELECT symbol, ts, quantity, price, gbp_amount FROM trades ORDER BY ts")]
    tag_pies(trades, {i["symbol"]: i["label"] for i in instruments})
    missing = [i["symbol"] for i in instruments if not i["daily"]["c"]]
    if missing or "updated" not in meta:
        sys.exit("There are no prices yet for: " + (", ".join(missing) or "anything")
                 + ". Try again in a few minutes.")
    return meta.get("sample") == "1", {
        "updated": int(meta["updated"]), "sample": meta.get("sample") == "1",
        "instruments": instruments, "trades": trades,
    }


def write_json():
    with closing(sqlite3.connect(DB)) as db:
        payload = load(db)[1]
    temp = LOCAL.with_suffix(".tmp")
    temp.write_text(json.dumps(payload, separators=(",", ":")), "utf-8")
    # Windows refuses the swap while something is reading the old file, so retry.
    for attempt in range(20):
        try:
            os.replace(temp, LOCAL)
            break
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.25)
    print(f"Wrote {LOCAL}, with prices up to {datetime.fromtimestamp(payload['updated']):%a %d %b, %H:%M}.")


def only_one_at_a_time():
    """Stop here if the last run is still going, so cron jobs don't pile up."""
    try:
        import fcntl
    except ImportError:
        return None  # Windows, where nothing runs this on a timer
    lock = (DATA / ".lock").open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("The last run hasn't finished yet, so this one stopped.")
    return lock


def main():
    os.umask(0o077)  # on Linux, only your user can read the files
    EXPORTS.mkdir(parents=True, exist_ok=True)
    lock = only_one_at_a_time()  # held until the script ends
    print(f"{datetime.now():%Y-%m-%d %H:%M:%S}")
    import_trades()
    fetch_prices()
    write_json()


if __name__ == "__main__":
    main()
