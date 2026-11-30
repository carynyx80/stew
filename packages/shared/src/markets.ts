export type MarketCategory = "stocks" | "commodities" | "indexes" | "crypto";

export interface MarketDef {
  /** Display symbol, unique id inside STEWRA */
  symbol: string;
  /** Hyperliquid coin id as used by the info API / websocket */
  hlId: string;
  /** HIP-3 dex name ("" for the main Hyperliquid perps dex) */
  dex: string;
  name: string;
  category: MarketCategory;
  /** Max leverage allowed in STEWRA challenges (<= Hyperliquid max) */
  maxLeverage: number;
  /** Price tick size as a decimal string */
  tickSize: string;
  /** Minimum order size (base units) as a decimal string */
  minSize: string;
  /** Size step (base units) as a decimal string */
  sizeStep: string;
}

export const MARKETS: MarketDef[] = [
  // Stocks (HIP-3 xyz dex)
  { symbol: "NVDA", hlId: "xyz:NVDA", dex: "xyz", name: "NVIDIA", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "TSLA", hlId: "xyz:TSLA", dex: "xyz", name: "Tesla", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "AAPL", hlId: "xyz:AAPL", dex: "xyz", name: "Apple", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "META", hlId: "xyz:META", dex: "xyz", name: "Meta", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "MSFT", hlId: "xyz:MSFT", dex: "xyz", name: "Microsoft", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "GOOGL", hlId: "xyz:GOOGL", dex: "xyz", name: "Alphabet", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "AMZN", hlId: "xyz:AMZN", dex: "xyz", name: "Amazon", category: "stocks", maxLeverage: 10, tickSize: "0.01", minSize: "0.01", sizeStep: "0.001" },
  // Commodities
  { symbol: "GOLD", hlId: "xyz:GOLD", dex: "xyz", name: "Gold", category: "commodities", maxLeverage: 20, tickSize: "0.1", minSize: "0.001", sizeStep: "0.0001" },
  { symbol: "SILVER", hlId: "xyz:SILVER", dex: "xyz", name: "Silver", category: "commodities", maxLeverage: 20, tickSize: "0.001", minSize: "0.1", sizeStep: "0.01" },
  { symbol: "PLATINUM", hlId: "xyz:PLATINUM", dex: "xyz", name: "Platinum", category: "commodities", maxLeverage: 10, tickSize: "0.1", minSize: "0.01", sizeStep: "0.001" },
  { symbol: "CL", hlId: "xyz:CL", dex: "xyz", name: "WTI Crude Oil", category: "commodities", maxLeverage: 10, tickSize: "0.001", minSize: "0.1", sizeStep: "0.01" },
  // Indexes
  { symbol: "SP500", hlId: "xyz:SP500", dex: "xyz", name: "S&P 500", category: "indexes", maxLeverage: 20, tickSize: "0.1", minSize: "0.001", sizeStep: "0.001" },
  { symbol: "XYZ100", hlId: "xyz:XYZ100", dex: "xyz", name: "Nasdaq-100 (XYZ100)", category: "indexes", maxLeverage: 20, tickSize: "1", minSize: "0.001", sizeStep: "0.0001" },
  { symbol: "JP225", hlId: "xyz:JP225", dex: "xyz", name: "Nikkei 225", category: "indexes", maxLeverage: 10, tickSize: "1", minSize: "0.0001", sizeStep: "0.00001" },
  // Crypto (main dex)
  { symbol: "BTC", hlId: "BTC", dex: "", name: "Bitcoin", category: "crypto", maxLeverage: 20, tickSize: "1", minSize: "0.0001", sizeStep: "0.00001" },
  { symbol: "ETH", hlId: "ETH", dex: "", name: "Ethereum", category: "crypto", maxLeverage: 20, tickSize: "0.1", minSize: "0.001", sizeStep: "0.0001" },
  { symbol: "HYPE", hlId: "HYPE", dex: "", name: "Hyperliquid", category: "crypto", maxLeverage: 10, tickSize: "0.001", minSize: "0.1", sizeStep: "0.01" },
];

export const MARKET_BY_SYMBOL: Record<string, MarketDef> = Object.fromEntries(MARKETS.map((m) => [m.symbol, m]));
export const MARKET_BY_HLID: Record<string, MarketDef> = Object.fromEntries(MARKETS.map((m) => [m.hlId, m]));
export const MARKET_DEXES: string[] = Array.from(new Set(MARKETS.map((m) => m.dex)));

export const CATEGORY_LABELS: Record<MarketCategory, string> = {
  stocks: "Stocks",
  commodities: "Gold & Commodities",
  indexes: "Indexes",
  crypto: "Crypto",
};

/** Feed considered stale after this many ms without a tick */
export const STALE_FEED_MS = 10_000;
