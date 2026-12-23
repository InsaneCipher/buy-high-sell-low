# buy-high-sell-low

A portfolio tracker that draws your investments as a rollercoaster. The website
is on GitHub Pages. Your data stays on your own server, behind a password.

| Path | What it is |
|---|---|
| `docs/` | The website, served by GitHub Pages |
| `docs/vault.js` | Logging in, and the address of your API |
| `docs/portfolio.js`, `ride.js`, `map.js` | The sums, the rollercoaster and the stock map |
| `server/` | Everything that runs on the server |
| `server/update.py` | Imports trades, fetches prices and writes `data/local.json` |
| `server/api.py` | Checks the password and returns `data/local.json` |
| `server/data/` | Your trades, prices and logins. Git ignores it |

## The server

`~/code/stocks` on the server is a copy of `server/`. To set it up from scratch,
put your Trading 212 exports (CSV) in `data/trading212/`, then:

    cd ~/code/stocks
    python3 -m venv venv
    venv/bin/pip install -r requirements.txt
    venv/bin/python update.py
    venv/bin/python api.py setup
    venv/bin/python api.py service | sudo tee /etc/systemd/system/stocks-api.service
    sudo systemctl daemon-reload
    sudo systemctl enable --now stocks-api

The API listens on 127.0.0.1:8020, and the Cloudflare Tunnel sends
`stocks.hyperionserver.uk` to it. Prices are fetched by this line in `crontab -e`:

    */5 7-21 * * 1-5 cd /home/server/code/stocks && venv/bin/python update.py > last-run.log 2>&1

- **After changing `api.py`:** copy it over, then `sudo systemctl restart stocks-api`.
- **After changing `update.py`:** just copy it over.
- **After new trades:** add a fresh export to `data/trading212/` on the server.
  Files can overlap: nothing is counted twice.
- **To change the password:** `venv/bin/python api.py setup`, then restart the
  API. Every device is logged out.
- **If a stock is matched to the wrong exchange:** put the right Yahoo symbol in
  `data/symbols.json`, by ISIN: `{"IE00BFMXXD54": "VUAG.L"}`.

## On your computer

Open `docs/index.html` from PyCharm with a browser icon. It shows the local copy
in `server/data/` with no password. To refresh that copy:

    pip install yfinance
    python server/update.py

Add `?live` to the address (or `&live` if it already has a `?`) to log in to the
real server instead.
