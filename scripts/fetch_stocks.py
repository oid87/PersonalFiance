"""Fetch daily OHLCV for tracked tickers and merge into data/<TICKER>.json.

First run backfills from each ticker's start date; subsequent runs fetch the
last ~14 days and merge by date to stay idempotent.
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import pandas as pd
import yfinance as yf

from _common import load_rows

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)

GLOBAL_START = "2000-01-01"

# Tickers that backfill from their own listing_start, bypassing the GLOBAL_START
# floor (used where a long history matters, e.g. the S&P 500 index in 散戶情緒 tab).
FULL_HISTORY = {"^GSPC"}

# ticker -> (filename stem, listing start date)
TICKERS: dict[str, tuple[str, str]] = {
    "^GSPC":   ("SP500",   "1987-01-01"),  # S&P 500 index — longer history than SPY ETF (1993); 散戶情緒 tab
    "0050.TW": ("0050.TW", "2003-06-30"),
    "VOO":     ("VOO",     "2010-09-09"),
    "QQQ":     ("QQQ",     "1999-03-10"),
    "XLG":     ("XLG",     "2005-05-04"),  # Invesco S&P 500 Top 50 ETF — breadth tab overlay
    "RSP":     ("RSP",     "2003-04-30"),  # Invesco S&P 500 Equal Weight ETF — breadth tab overlay
    "SPY":     ("SPY",     "1993-01-29"),
    "^VIX":    ("VIX",     "1990-01-02"),
    "^VXN":    ("VXN",     "2001-01-02"),  # CBOE NASDAQ-100 Volatility Index — QQQ 對應
    "GLD":     ("GLD",     "2004-11-18"),
    "GC=F":    ("GCF",     "2000-01-01"),  # Gold Futures (continuous) — 3資產模式用，比GLD早
    "BTC-USD": ("BTC",     "2014-09-17"),
    "TLT":     ("TLT",     "2002-07-30"),  # iShares 20+ Year Treasury Bond ETF
    # Credit spread proxy — used in 情緒 tab
    "HYG":     ("HYG",     "2007-04-11"),  # iShares HY Corporate Bond ETF
    "LQD":     ("LQD",     "2002-07-30"),  # iShares IG Corporate Bond ETF
    # US Sector ETFs (SPDR) — used in 產業輪動 tab
    "XLK":     ("XLK",     "1998-12-22"),  # Technology
    "XLF":     ("XLF",     "1998-12-22"),  # Financials
    "XLV":     ("XLV",     "1998-12-22"),  # Health Care
    "XLE":     ("XLE",     "1998-12-22"),  # Energy
    "XLI":     ("XLI",     "1998-12-22"),  # Industrials
    "XLY":     ("XLY",     "1998-12-22"),  # Consumer Discretionary
    "XLP":     ("XLP",     "1998-12-22"),  # Consumer Staples
    "XLU":     ("XLU",     "1998-12-22"),  # Utilities
    "XLRE":    ("XLRE",    "2015-10-09"),  # Real Estate
    "XLB":     ("XLB",     "1998-12-22"),  # Materials
    "XLC":     ("XLC",     "2018-06-18"),  # Communication Services
    # Semiconductor ETF — used in 五線譜 tab
    "SOXX":    ("SOXX",    "2001-07-10"),  # iShares PHLX Semiconductor ETF
    # Magnificent Seven ETF + individual stocks
    "MAGS":    ("MAGS",    "2023-04-11"),  # Roundhill Magnificent Seven ETF
    "NVDA":    ("NVDA",    "1999-01-22"),
    "AAPL":    ("AAPL",    "1980-12-12"),
    "MSFT":    ("MSFT",    "1986-03-13"),
    "GOOGL":   ("GOOGL",   "2004-08-19"),
    "AMZN":    ("AMZN",    "1997-05-15"),
    "META":    ("META",    "2012-05-18"),
    "TSLA":    ("TSLA",    "2010-06-29"),
    "^VVIX":   ("VVIX",    "2007-01-01"),  # VIX of VIX (volatility uncertainty) — vvixregime tab
    "DX-Y.NYB": ("DXY",     "2000-01-03"),  # ICE US Dollar Index — 相關係數頁 CORR_EXTRA 的 DXY 序列；2026-06-20 起曾無 producer
    # Taiwan weighted index — used in 估值/位階/台股壓力
    "^TWII":   ("TWII",    "1997-07-02"),
    # ^TWOII 已由 fetch_twoii.py（FinMind TPEx）接手；yfinance 2026-07 起無資料
    "^N225":     ("N225",     "1965-01-05"),  # Nikkei 225 — 日本融資餘額儀表板用
    "^KS11":     ("KS11",     "1996-12-11"),  # KOSPI — 韓國融資餘額儀表板用
    "000001.SS": ("SSE",      "1997-07-02"),  # 上證指數 — 中國融資餘額儀表板用
    "399001.SZ": ("SZSE",     "1997-08-22"),  # 深證成指 — 中國融資餘額儀表板用
    # 極端狀態儀表板（nonnormal tab）：費半指數本體、原油、恆生、歐股
    "^SOX":      ("SOX",      "1994-05-04"),  # PHLX Semiconductor Index（SOXX 2021 起改追 ICE 半導體指數，不等於費半）
    "BZ=F":      ("BRENT",    "2007-07-30"),  # Brent 原油期貨連續月；不用 WTI(CL=F)：2020-04-20 負價會讓漲跌幅失真
    "^HSI":      ("HSI",      "1987-01-02"),  # 恆生指數
    "^STOXX50E": ("STOXX50E", "2007-03-30"),  # Euro Stoxx 50
}

# Known yfinance vendor data artifacts: the price feed splices two
# differently-adjusted sources at a date boundary, leaving the EARLIER segment
# on an un-split-adjusted basis while the LATER segment (and all future
# incremental fetches) is correctly split-adjusted. 0050.TW does a ~4:1 split's
# worth of adjustment at 2014-01-02 (pre-2014 close ~58, post-2014 ~14.6) even
# though yfinance reports no split. We ratio-splice the earlier segment DOWN
# onto the later (current) basis so the series is continuous and stays
# consistent with future incremental rows. Map: ticker -> [boundary dates].
SPLICE_FIXES: dict[str, list[str]] = {
    "0050.TW": ["2014-01-02"],
}

# A boundary close-to-close gap beyond this fraction is treated as an artificial
# adjustment stitch, not a real market move — a broad ETF never gaps this far
# overnight from price action alone.
SPLICE_TRIGGER = 0.40

# 波動率指數沒有股票分割，而且單日跳 40% 以上是真實行情（2026-11-05 VIX 16.6 → 28.2）。
# 對它們套用上面的「價格基準」檢查會把真實行情當成資料錯誤、整檔拒寫，
# 所以這幾檔直接合併，不做基準檢查。
NO_BASIS_CHECK = {"^VIX", "^VXN", "^VVIX"}

# 已人工核對的真實單日大漲跌（非價格基準混用），檢查時略過。
# NVDA 2000-03-07：0.1219 → 0.1736（+42%），微軟 Xbox 晶片合約消息，Yahoo 原始資料即如此。
KNOWN_REAL_JUMPS = {("NVDA", "2000-03-07")}


def load_existing(path: Path) -> list[dict]:
    return load_rows(path)


def fetch_range(ticker: str, start: str) -> pd.DataFrame:
    df = yf.download(
        ticker,
        start=start,
        end=(date.today() + timedelta(days=1)).isoformat(),
        auto_adjust=False,
        progress=False,
        threads=False,
    )
    if df.empty:
        return df
    if isinstance(df.columns, pd.MultiIndex):
        df.columns = df.columns.get_level_values(0)
    df = df.rename(columns=str.lower).reset_index()
    df["date"] = df["Date"].dt.strftime("%Y-%m-%d")
    return df[["date", "open", "high", "low", "close", "volume"]]


def to_rows(df: pd.DataFrame) -> list[dict]:
    rows: list[dict] = []
    for _, r in df.iterrows():
        if pd.isna(r["close"]):
            continue
        rows.append({
            "date":   r["date"],
            "open":   round(float(r["open"]),   4),
            "high":   round(float(r["high"]),   4),
            "low":    round(float(r["low"]),    4),
            "close":  round(float(r["close"]),  4),
            "volume": int(r["volume"]) if not pd.isna(r["volume"]) else 0,
        })
    return rows


def merge(existing: list[dict], new: list[dict]) -> list[dict]:
    by_date = {row["date"]: row for row in existing}
    for row in new:
        by_date[row["date"]] = row  # new overrides old
    return sorted(by_date.values(), key=lambda r: r["date"])


def apply_splice_fixes(ticker: str, rows: list[dict]) -> list[dict]:
    """Ratio-splice a known un-adjusted historical segment onto the later basis.

    For each registered boundary, if the close-to-close gap across it exceeds
    SPLICE_TRIGGER, multiply every earlier row's OHLC by (first_post/last_pre)
    so the boundary becomes a normal trading day. Volume is divided by the same
    factor (a 1:N split multiplies share count). Idempotent: once corrected the
    gap is ~0, the trigger is no longer met, and rows pass through unchanged —
    so it is safe to run on every fetch, including incremental updates.
    """
    boundaries = SPLICE_FIXES.get(ticker)
    if not boundaries or not rows:
        return rows
    for boundary in boundaries:
        pre = [r for r in rows if r["date"] < boundary]
        post = [r for r in rows if r["date"] >= boundary]
        if not pre or not post:
            continue
        last_pre, first_post = pre[-1]["close"], post[0]["close"]
        if last_pre <= 0 or first_post <= 0:
            continue
        if abs(first_post / last_pre - 1.0) < SPLICE_TRIGGER:
            continue  # already continuous — nothing to fix
        factor = first_post / last_pre
        for r in pre:
            for k in ("open", "high", "low", "close"):
                r[k] = round(r[k] * factor, 4)
            r["volume"] = int(round(r["volume"] / factor))
        print(f"  [{ticker}] spliced {len(pre)} rows before {boundary} "
              f"(x{factor:.5f}) onto post-boundary basis")
    return rows


# Overlapping dates whose close moved more than this between the stored file and
# a fresh download mean Yahoo re-based the history (a split): the stored rows are
# on the old basis, so the whole history is re-downloaded instead of merged.
BASIS_TOLERANCE = 0.05


def basis_mismatch(existing: list[dict], new: list[dict]) -> list[str]:
    """Dates present in both lists whose closes disagree beyond BASIS_TOLERANCE."""
    old = {r["date"]: r["close"] for r in existing}
    return [r["date"] for r in new
            if r["date"] in old and old[r["date"]] > 0
            and abs(r["close"] / old[r["date"]] - 1.0) > BASIS_TOLERANCE]


def basis_jumps(rows: list[dict], since: str) -> list[str]:
    """Dates on/after `since` whose close jumps more than SPLICE_TRIGGER from the
    previous row — two price bases mixed in one file (e.g. 500 → 170 → 453)."""
    out = []
    for prev, cur in zip(rows, rows[1:]):
        if cur["date"] >= since and prev["close"] > 0 \
                and abs(cur["close"] / prev["close"] - 1.0) >= SPLICE_TRIGGER:
            out.append(cur["date"])
    return out


def update_ticker(ticker: str, stem: str, listing_start: str) -> None:
    out = DATA_DIR / f"{stem}.json"
    existing = load_existing(out)

    if existing:
        last = existing[-1]["date"]
        start = (datetime.fromisoformat(last) - timedelta(days=14)).date().isoformat()
        print(f"  [{ticker}] incremental from {start} ({len(existing)} existing rows)")
    else:
        start = listing_start if ticker in FULL_HISTORY else max(GLOBAL_START, listing_start)
        print(f"  [{ticker}] backfill from {start}")

    df = fetch_range(ticker, start)
    if df.empty:
        print(f"  [{ticker}] no rows returned, skipping")
        return

    new_rows = to_rows(df)
    full_start = listing_start if ticker in FULL_HISTORY else max(GLOBAL_START, listing_start)
    check = ticker not in NO_BASIS_CHECK
    if check and existing and basis_mismatch(existing, new_rows):
        print(f"  [{ticker}] stored closes disagree with Yahoo on "
              f"{len(basis_mismatch(existing, new_rows))} dates (split?) -> full re-download from {full_start}")
        start = full_start
        df = fetch_range(ticker, full_start)
        if df.empty:
            print(f"  [{ticker}] re-download returned no rows, keeping file unchanged")
            return
        existing, new_rows = [], to_rows(df)
    merged = merge(existing, new_rows)
    merged = apply_splice_fixes(ticker, merged)
    jumps = [d for d in (basis_jumps(merged, start) if check else [])
             if (ticker, d) not in KNOWN_REAL_JUMPS]
    if jumps:
        raise ValueError(f"mixed price basis around {', '.join(jumps[:5])}; file not written")

    payload = {
        "symbol":  stem,
        "updated": date.today().isoformat(),
        "data":    merged,
    }
    out.write_text(json.dumps(payload, ensure_ascii=False) + "\n")
    print(f"  [{ticker}] wrote {len(merged)} rows -> {out.name}")


def main() -> None:
    print(f"Fetching {len(TICKERS)} tickers ...")
    for ticker, (stem, listing_start) in TICKERS.items():
        try:
            update_ticker(ticker, stem, listing_start)
        except Exception as exc:
            print(f"  [{ticker}] FAILED: {exc}")
            continue


if __name__ == "__main__":
    main()
