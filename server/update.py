"""Fetch your portfolio and save it to data/local.json.

    python update.py           fetch everything, and update your server too if you've logged in
    python update.py login     let this computer update your server. You only do this once
    python update.py logout    stop it doing that

This one file does everything, and yfinance is all it needs installed:
  1. reads your Trading 212 exports (CSV) from data/trading212/
  2. downloads prices from Yahoo Finance into data/portfolio.db
  3. once a day, downloads results dates, dividends and what your funds hold
  4. writes data/local.json for the site
  5. on your own computer, sends your exports and pies to your server

The data folder sits next to this file. It's safe to run every few minutes:
trades are never counted twice, and a failed download keeps the last prices.
"""
import csv
import getpass
import json
import math
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
DB, LOCAL, EXPORTS = DATA / "portfolio.db", DATA / "local.json", DATA / "trading212"
# Optional corrections, e.g. {"IE00BFMXXD54": "VUAG.L"}
SYMBOLS = DATA / "symbols.json"
# Which stocks are in your pies, e.g. {"My pie": ["NVDA", "AAPL", "MSFT"]}
PIES = DATA / "pies.json"
# Your server, and the login that lets this computer send it files
SERVER, UPLOAD_TOKEN = "https://stocks.hyperionserver.uk", DATA / "upload-token"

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

-- What Yahoo says about each thing you own. Days are YYYY-MM-DD, or empty if unknown.
CREATE TABLE IF NOT EXISTS details (
    symbol       TEXT PRIMARY KEY REFERENCES instruments(symbol),
    is_fund      INTEGER NOT NULL DEFAULT 0,
    sector       TEXT,                  -- a company's sector, e.g. Technology
    results_from TEXT,                  -- the next results are due between these days,
    results_to   TEXT,                  -- which are the same day once it's settled
    results_estimated INTEGER,          -- 1 if Yahoo is guessing the date, empty if it doesn't say
    ex_day       TEXT,                  -- own the shares before this day to get the dividend
    pay_day      TEXT,
    country      TEXT                   -- where a company is based, or a fund invests
);

-- Every dividend a company has announced per share, whether or not you were paid it.
CREATE TABLE IF NOT EXISTS dividends (
    symbol TEXT NOT NULL REFERENCES instruments(symbol),
    ex_day TEXT NOT NULL,
    amount REAL NOT NULL,               -- per share, in the instrument's currency
    PRIMARY KEY (symbol, ex_day)
) WITHOUT ROWID;

-- The dividends you were really paid, from your Trading 212 exports.
CREATE TABLE IF NOT EXISTS payouts (
    ref        TEXT PRIMARY KEY,
    symbol     TEXT NOT NULL REFERENCES instruments(symbol),
    ts         INTEGER NOT NULL,        -- unix seconds
    gbp_amount REAL NOT NULL            -- after tax, and negative for a correction
);

-- What's inside your funds. kind is 'company' (Yahoo gives the biggest ten) or 'sector'.
CREATE TABLE IF NOT EXISTS fund_parts (
    fund   TEXT NOT NULL REFERENCES instruments(symbol),
    kind   TEXT NOT NULL CHECK (kind IN ('company', 'sector')),
    code   TEXT NOT NULL,               -- a Yahoo symbol, or a sector's name
    name   TEXT NOT NULL,
    weight REAL NOT NULL,               -- 0.08 means 8% of the fund
    PRIMARY KEY (fund, kind, code)
) WITHOUT ROWID;
"""

# Rows that aren't trades. Anything else unknown is reported, never guessed.
IGNORED = ("deposit", "withdrawal", "dividend", "interest", "lending", "currency conversion",
           "spending", "card", "cashback", "new card", "transfer")
FX = {"USD": ("GBPUSD=X", "Pound to dollar"), "EUR": ("GBPEUR=X", "Pound to euro")}
EURO_SUFFIX = {"NL": ".AS", "DE": ".DE", "FR": ".PA", "ES": ".MC", "IT": ".MI", "BE": ".BR",
               "FI": ".HE", "PT": ".LS", "AT": ".VI", "IE": ".IR"}
# Yahoo gives a country for companies but not for funds.
FUND_COUNTRY = {"VUAG.L": "United States", "VUSA.L": "United States", "VUKG.L": "United Kingdom",
                "VFEG.L": "Emerging markets", "VALL.L": "Worldwide", "VAGS.L": "Worldwide", "SGLN.L": "Worldwide"}
# Funds that hold something other than companies, so there are none to look up.
NOT_SHARES = {"SGLN.L": "Gold", "VAGS.L": "Bonds"}
# If Yahoo doesn't know what's in a fund, ask about one that holds the same shares.
# VUSA is VUAG with its dividends paid out, and VOO follows the same index.
# The same goes for VUKG and VUKE, VFEG and VFEM, and VALL and VT.
SAME_SHARES = {"VUAG.L": ("VUSA.L", "VOO"), "VUSA.L": ("VUAG.L", "VOO"), "VUKG.L": ("VUKE.L",),
               "VFEG.L": ("VFEM.L",), "VALL.L": ("VT",)}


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


def moment(row):
    when = datetime.fromisoformat((row.get("Time (UTC)") or row.get("Time") or "").strip())
    return int((when if when.tzinfo else when.replace(tzinfo=timezone.utc)).timestamp())


def pounds(row):
    # Older files name the currency in the heading: Total (GBP).
    if row.get("Total (GBP)"):
        return number(row, "Total (GBP)")
    if (row.get("Currency (Total)") or "").strip() == "GBP":
        return number(row, "Total")
    raise ValueError("the total isn't in pounds")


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

    currency, price = row["Currency (Price / share)"].strip(), number(row, "Price / share")
    symbol = yahoo_symbol(row["Ticker"].strip(), row["ISIN"].strip(), currency, overrides)
    if currency == "GBX":
        currency, price = "GBP", price / 100
    if currency not in ("GBP", *FX):
        raise ValueError(f"prices in {currency} aren't supported yet")
    return {
        "ref": row["ID"].strip(), "symbol": symbol, "label": row["Ticker"].strip(),
        "name": row["Name"].strip(), "currency": currency, "ts": moment(row),
        "isin": row["ISIN"].strip(),
        "quantity": sign * number(row, "No. of shares"), "price": price, "gbp": abs(pounds(row)),
    }


def parse_dividend(row):
    """One CSV row as a dividend you were paid, or None if it isn't one."""
    if not row["Action"].strip().lower().startswith("dividend"):
        return None
    ts, gbp, isin = moment(row), pounds(row), row["ISIN"].strip()
    # Trading 212 leaves the ID empty on dividends, so make one that's the same every time.
    return {"ref": (row.get("ID") or "").strip() or f"dividend-{ts}-{isin}-{gbp:.2f}",
            "isin": isin, "label": row["Ticker"].strip(), "ts": ts, "gbp": gbp}


def read_exports():
    files = sorted(EXPORTS.glob("*.csv"))
    if not files:
        sys.exit(f"No CSV files found. Save your Trading 212 exports in {EXPORTS}")
    overrides = json.loads(SYMBOLS.read_text("utf-8")) if SYMBOLS.exists() else {}
    trades, dividends, problems = {}, {}, []
    for path in files:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            for line, row in enumerate(csv.DictReader(handle), start=2):
                try:
                    trade, dividend = parse(row, overrides), parse_dividend(row)
                except (KeyError, ValueError, AttributeError) as error:
                    problems.append(f"  {path.name}, line {line}: {error}")
                    continue
                if trade:
                    trades[trade["ref"] or f"{trade['ts']}-{trade['symbol']}-{trade['quantity']}"] = trade
                if dividend:
                    dividends[dividend["ref"]] = dividend
    if problems:
        sys.exit("Nothing was imported, because these rows need a look:\n" + "\n".join(problems))
    return trades, dividends


def open_database():
    if DB.exists():
        with closing(sqlite3.connect(DB)) as db:
            row = db.execute("SELECT value FROM meta WHERE key='sample'").fetchone()
        if row and row[0] == "1":
            DB.replace(DB.with_name("portfolio-sample.db"))
            print("Moved the made-up data to data/portfolio-sample.db.")
    db = sqlite3.connect(DB)
    db.executescript(SCHEMA)
    if "country" not in [row[1] for row in db.execute("PRAGMA table_info(details)")]:
        db.execute("ALTER TABLE details ADD COLUMN country TEXT")  # databases from before it was added
    db.execute("INSERT OR IGNORE INTO meta VALUES ('sample', '0')")
    return db


def import_trades():
    trades, dividends = read_exports()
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
        # Match dividends by ISIN, as some shares pay in a different currency from their price.
        symbols = dict(db.execute("SELECT label, symbol FROM instruments WHERE kind='holding'"))
        symbols.update({t["isin"]: t["symbol"] for t in trades.values()})
        unmatched = set()
        for d in dividends.values():
            symbol = symbols.get(d["isin"]) or symbols.get(d["label"])
            if symbol:
                db.execute("INSERT OR IGNORE INTO payouts VALUES (?,?,?,?)", (d["ref"], symbol, d["ts"], d["gbp"]))
            else:
                unmatched.add(d["label"])
        paid = db.execute("SELECT COUNT(*), SUM(gbp_amount) FROM payouts").fetchone()
        rows = db.execute("SELECT COUNT(*), COUNT(DISTINCT symbol), "
                          "SUM(CASE WHEN quantity > 0 THEN gbp_amount ELSE -gbp_amount END) FROM trades").fetchone()
        short = db.execute("SELECT symbol FROM trades GROUP BY symbol HAVING SUM(quantity) < -1e-6").fetchall()
    print(f"{rows[0] - before} new trades. In total: {rows[0]} trades in {rows[1]} stocks, £{rows[2]:,.2f} put in.")
    if paid[0]:
        print(f"Dividends paid to you: {paid[0]}, £{paid[1]:,.2f} in total.")
    if unmatched:
        print("Skipped dividends from stocks your files don't show you buying:", ", ".join(sorted(unmatched)))
    if short:
        print("You've sold more than the files show you buying, so an earlier export is missing for:",
              ", ".join(s for s, in short))


# ---- 2. Prices ----

def strict(yf):
    """Report failures instead of returning an empty table. Older versions use an argument."""
    if not hasattr(yf, "config"):
        return {"raise_errors": True}
    yf.config.debug.hide_exceptions = False
    return {}


def bars(yf, symbol, currency, period, interval):
    """Rows of (timestamp, open, high, low, close, volume), in pounds, dollars or euros."""
    ticker = yf.Ticker(symbol)
    frame = ticker.history(period=period, interval=interval, prepost=False,
                           auto_adjust=False, actions=False, **strict(yf))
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


# ---- 3. Results dates, dividends and funds ----

def company_details(ticker):
    """The next results and dividend, as Yahoo has them. Its dates can be missing or guesses."""
    calendar = ticker.calendar or {}
    results = sorted(d.isoformat() for d in calendar.get("Earnings Date") or [])
    guess = calendar.get("Is Earnings Date Estimate")
    days = [calendar.get(k) for k in ("Ex-Dividend Date", "Dividend Date")]
    return (results[0] if results else None, results[-1] if results else None,
            None if guess is None or not results else int(guess), *(d.isoformat() if d else None for d in days))


def fund_parts(yf, symbol):
    """(kind, code, name, weight) for a fund's biggest companies and all its sectors."""
    problem = None
    for source in (symbol, *SAME_SHARES.get(symbol, ())):
        try:
            fund = yf.Ticker(source).funds_data
            parts = [("company", str(code), str(row["Name"]), float(row["Holding Percent"]))
                     for code, row in fund.top_holdings.iterrows()]
            parts += [("sector", key, key.replace("_", " "), float(weight))
                      for key, weight in (fund.sector_weightings or {}).items()]
            parts = [p for p in parts if math.isfinite(p[3]) and p[3] > 0]
            if any(p[0] == "company" for p in parts):
                return parts, source
        except Exception as error:  # try the next one
            problem = error
    raise ValueError(f"Yahoo doesn't say what's in this fund. {problem or ''}".strip())


def announced_dividends(ticker, today):
    """(day, amount per share) for dividends with a date and amount but not yet due. An extra, so it can't fail."""
    try:
        actions = ticker.corporate_actions
        return [(stamp.date().isoformat(), float(row["Amount"])) for stamp, row in actions.iterrows()
                if "dividend" in str(row["Type"]).lower() and row["Amount"] > 0 and stamp.date().isoformat() > today]
    except Exception:  # older versions of yfinance don't have it, and Yahoo doesn't always
        return []


def note_known_funds():
    """Save what this file already knows about your funds, so it's there even when Yahoo isn't answering."""
    with closing(sqlite3.connect(DB)) as db, db:
        for symbol, country in FUND_COUNTRY.items():
            if db.execute("SELECT 1 FROM instruments WHERE symbol=?", (symbol,)).fetchone():
                db.execute("INSERT OR IGNORE INTO details (symbol) VALUES (?)", (symbol,))
                db.execute("UPDATE details SET is_fund=1, country=?, sector=COALESCE(?, sector) WHERE symbol=?",
                           (country, NOT_SHARES.get(symbol), symbol))


def update_details(yf, db, symbol):
    options, ticker = strict(yf), yf.Ticker(symbol)
    info = ticker.info or {}
    if not info.get("quoteType"):
        raise ValueError("Yahoo sent an empty answer")
    is_fund = info["quoteType"] in ("ETF", "MUTUALFUND") or symbol in NOT_SHARES

    history = ticker.history(period="2y", interval="1d", auto_adjust=False, actions=True, **options)
    scale = 0.01 if (ticker.history_metadata or {}).get("currency") in ("GBp", "GBX") else 1
    if "Dividends" in history:
        db.executemany("INSERT OR REPLACE INTO dividends VALUES (?,?,?)",
                       [(symbol, stamp.date().isoformat(), float(amount) * scale)
                        for stamp, amount in history["Dividends"].items() if amount > 0])

    if not is_fund:
        # Announced dates can change, so replace the ones still to come.
        today = datetime.now(timezone.utc).date().isoformat()
        db.execute("DELETE FROM dividends WHERE symbol=? AND ex_day > ?", (symbol, today))
        db.executemany("INSERT OR REPLACE INTO dividends VALUES (?,?,?)",
                       [(symbol, day, amount * scale) for day, amount in announced_dividends(ticker, today)])

    dates = (None,) * 5 if is_fund else company_details(ticker)
    db.execute("INSERT OR IGNORE INTO details (symbol) VALUES (?)", (symbol,))
    db.execute("UPDATE details SET is_fund=?, sector=COALESCE(?, sector), country=COALESCE(?, country) WHERE symbol=?",
               (int(is_fund), NOT_SHARES.get(symbol) or info.get("sector"), FUND_COUNTRY.get(symbol) if is_fund else info.get("country"), symbol))
    # Keep the last known dates when Yahoo leaves them out.
    if dates[0]:
        db.execute("UPDATE details SET results_from=?, results_to=?, results_estimated=? WHERE symbol=?",
                   (*dates[:3], symbol))
    if dates[3]:
        db.execute("UPDATE details SET ex_day=?, pay_day=? WHERE symbol=?", (*dates[3:], symbol))

    if not is_fund:
        return f"results {dates[0] or 'not announced'}"
    if symbol in NOT_SHARES:
        return NOT_SHARES[symbol].lower()
    parts, source = fund_parts(yf, symbol)
    db.execute("DELETE FROM fund_parts WHERE fund=?", (symbol,))
    db.executemany("INSERT OR REPLACE INTO fund_parts VALUES (?,?,?,?,?)", [(symbol, *p) for p in parts])
    companies = sum(p[0] == "company" for p in parts)
    return f"{companies} biggest companies" + ("" if source == symbol else f", from {source}")


def fetch_details():
    """Once a day for each stock, or an hour after a failure. True if anything is new."""
    import yfinance as yf

    # Change this name whenever update_details collects something new, so it's fetched straight away.
    due_key = "details3"
    now = datetime.now(timezone.utc)
    tomorrow = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    done = failures = 0
    with closing(sqlite3.connect(DB)) as db:
        later = {key: int(value) for key, value in db.execute(
            "SELECT key, value FROM meta WHERE key LIKE ?", (due_key + ":%",))}
        due = [symbol for symbol, in db.execute(
                   # Anything never fetched goes first, in case Yahoo stops answering part way.
                   "SELECT symbol FROM instruments LEFT JOIN details USING (symbol) WHERE kind='holding' ORDER BY "
                   "sector IS NOT NULL OR symbol IN (SELECT fund FROM fund_parts), symbol")
               if later.get(f"{due_key}:{symbol}", 0) <= now.timestamp()]
        if due:
            print("Fetching results dates, dividends and funds:")
        for symbol in due:
            again = now + timedelta(hours=1)
            if failures < 3:  # after that Yahoo is probably limiting requests, so leave it alone
                try:
                    with db:
                        summary = update_details(yf, db, symbol)
                    print(f"  {symbol}: {summary}")
                    again, done, failures = tomorrow, done + 1, 0
                except Exception as error:
                    failures += 1
                    print(f"  {symbol}: failed, trying again in an hour. {type(error).__name__}: {error}")
                    time.sleep(5)
                time.sleep(0.3)
            with db:
                db.execute("INSERT OR REPLACE INTO meta VALUES (?,?)", (f"{due_key}:{symbol}", str(int(again.timestamp()))))
    return done > 0


# ---- 4. JSON ----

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
    details = {row[0]: row[1:] for row in db.execute(
        "SELECT symbol, is_fund, sector, results_from, results_to, results_estimated, ex_day, pay_day, country FROM details")}
    instruments = []
    for symbol, label, name, currency, kind in db.execute(
            "SELECT symbol, label, name, currency, kind FROM instruments"):
        daily = db.execute("SELECT day, close FROM prices_1d WHERE symbol=? ORDER BY day", (symbol,)).fetchall()
        if not daily and kind == "holding":
            # Yahoo hasn't sent any yet, so use what you paid. One new stock shouldn't hold up the rest.
            daily = db.execute("SELECT date(ts, 'unixepoch') AS day, price FROM trades WHERE symbol=? "
                               "GROUP BY day ORDER BY day", (symbol,)).fetchall()
            print(f"  {symbol}: no prices yet, so it's shown at the price you paid.")
        # This week of minutes, plus the week before to compare it with.
        minute = db.execute(
            "SELECT ts / 60, close FROM prices_1m WHERE symbol=? AND ts > "
            "(SELECT MAX(ts) FROM prices_1m) - 16 * 86400 ORDER BY ts", (symbol,)).fetchall()
        instruments.append({
            "symbol": symbol, "label": label, "name": name, "currency": currency, "kind": kind,
            "daily": {"d": [r[0] for r in daily], "c": [round(r[1], 4) for r in daily]},
            "minute": {"t": [r[0] for r in minute], "c": [round(r[1], 4) for r in minute]},
        })
        if symbol in details:
            is_fund, sector, start, end, estimated, ex_day, pay_day, country = details[symbol]
            instruments[-1].update({
                "sector": sector,
                "country": country,
                "results": {"from": start, "to": end, "estimated": None if estimated is None else bool(estimated)} if start else None,
                "nextDividend": {"exDay": ex_day, "payDay": pay_day} if ex_day else None,
                "dividends": [{"exDay": day, "amount": round(amount, 6)} for day, amount in db.execute(
                    "SELECT ex_day, amount FROM dividends WHERE symbol=? ORDER BY ex_day", (symbol,))],
            })
            if is_fund:
                instruments[-1]["fund"] = [dict(zip(("kind", "code", "name", "weight"), row)) for row in db.execute(
                    "SELECT kind, code, name, weight FROM fund_parts WHERE fund=? ORDER BY kind, weight DESC", (symbol,))]
    trades = [dict(zip(("symbol", "ts", "quantity", "price", "gbp"), row)) for row in
              db.execute("SELECT symbol, ts, quantity, price, gbp_amount FROM trades ORDER BY ts")]
    payouts = [dict(zip(("symbol", "ts", "gbp"), row)) for row in
               db.execute("SELECT symbol, ts, gbp_amount FROM payouts ORDER BY ts")]
    tag_pies(trades, {i["symbol"]: i["label"] for i in instruments})
    missing = [i["symbol"] for i in instruments if not i["daily"]["c"]]
    if missing or "updated" not in meta:
        sys.exit("There are no prices yet for: " + (", ".join(missing) or "anything")
                 + ". Try again in a few minutes.")
    return meta.get("sample") == "1", {
        "updated": int(meta["updated"]), "sample": meta.get("sample") == "1",
        "instruments": instruments, "trades": trades, "payouts": payouts,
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


# ---- 5. Your server ----

class ServerProblem(Exception):
    def __init__(self, message, status=None):
        super().__init__(message)
        self.status = status


def ask_server(path, body=None, token=None):
    headers = {"User-Agent": "buy-high-sell-low", "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(SERVER + path, None if body is None else json.dumps(body).encode("utf-8"), headers)
    try:
        with urllib.request.urlopen(request, timeout=60) as reply:
            return json.loads(reply.read())
    except urllib.error.HTTPError as error:
        try:
            message = str(json.loads(error.read())["detail"])
        except (ValueError, KeyError, TypeError):
            message = f"it answered with error {error.code}"
        raise ServerProblem(message, error.code) from None
    except (OSError, ValueError) as error:
        raise ServerProblem(f"it didn't answer ({error})") from None


def log_in():
    if not sys.stdin.isatty():
        sys.exit("Run this in a terminal, so your password stays hidden. In PyCharm that's the Terminal tab, not Run.")
    password = getpass.getpass("Your site's password (nothing shows as you type): ")
    try:
        token = ask_server("/login", {"password": password, "upload": True})["token"]
        ask_server("/upload", token=token)  # an older api.py would hand out an ordinary login
    except ServerProblem as problem:
        sys.exit("Your server needs the new api.py first. Copy it over and restart it." if problem.status in (404, 405)
                 else f"That didn't work: {problem}")
    DATA.mkdir(exist_ok=True)
    UPLOAD_TOKEN.write_text(token, "utf-8")
    print("Done. From now on, running update.py here updates your server too.")


def send_to_server():
    """Send your exports and pies, then wait while the server fetches its own prices."""
    if not UPLOAD_TOKEN.exists():
        if not (DATA / "auth.db").exists():  # the server itself has nowhere to send them
            print("Your server wasn't updated. To do that from here too, run this once in a terminal: python update.py login")
        return
    token = UPLOAD_TOKEN.read_text("utf-8").strip()
    body = {"exports": {path.name: path.read_bytes().decode("utf-8-sig") for path in sorted(EXPORTS.glob("*.csv"))}}
    for key, path in (("pies", PIES), ("symbols", SYMBOLS)):
        if path.exists():
            try:
                body[key] = json.loads(path.read_text("utf-8-sig"))
            except ValueError as error:
                sys.exit(f"Your server wasn't updated, because {path} isn't written correctly: {error}")
    try:
        saved = ask_server("/upload", body, token)["saved"]
        print(f"Sent to your server: {', '.join(saved) or 'nothing new'}. It's fetching prices now...", flush=True)
        for _ in range(100):
            time.sleep(3)
            progress = ask_server("/upload", token=token)
            if not progress["running"]:
                break
        else:
            print("It's still going, so check the site in a few minutes.")
            return
        # Only repeat the lines worth reading.
        notable = [line for line in progress["log"] if "failed" in line or "Check " in line or "no prices yet" in line]
        if progress["ok"]:
            print("Your server is up to date.", *notable, sep="\n")
        else:
            print("Your server got the files, but its update didn't finish:", *progress["log"][-12:], sep="\n")
    except ServerProblem as problem:
        if problem.status == 401:
            sys.exit("Your server wants you to log in again. In a terminal, run: python update.py login")
        sys.exit(f"Your server wasn't updated: {problem}")


def only_one_at_a_time(wait=False):
    """Stop here if the last run is still going, so cron jobs don't pile up. An upload waits its turn instead."""
    try:
        import fcntl
    except ImportError:
        return None  # Windows, where nothing runs this on a timer
    lock = (DATA / ".lock").open("w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX if wait else fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        sys.exit("The last run hasn't finished yet, so this one stopped.")
    return lock


def main():
    os.umask(0o077)  # on Linux, only your user can read the files
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "login":
        return log_in()
    if command == "logout":
        UPLOAD_TOKEN.unlink(missing_ok=True)
        return print("Done. Running update.py here no longer updates your server.")
    if command not in ("", "wait"):
        sys.exit(__doc__)
    EXPORTS.mkdir(parents=True, exist_ok=True)
    lock = only_one_at_a_time(wait=command == "wait")  # held until the script ends
    print(f"{datetime.now():%Y-%m-%d %H:%M:%S}")
    import_trades()  # stops here if a file has a problem, so a bad one is never sent
    problem = None
    try:
        note_known_funds()
        fetch_prices()
        write_json()  # prices first, so the slower daily details never hold them up
        if fetch_details():
            write_json()
    except SystemExit as stopped:  # Yahoo not answering here shouldn't keep your server from its files
        problem = stopped
    send_to_server()
    if problem:
        raise problem


if __name__ == "__main__":
    main()
