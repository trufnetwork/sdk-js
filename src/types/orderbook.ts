/**
 * Order Book Types for TRUF.NETWORK Prediction Markets
 *
 * Binary prediction markets where outcomes are YES (true) or NO (false).
 * Prices are in cents (1-99), representing probability.
 */

// ============================================
// Bridge Types
// ============================================

/**
 * Valid bridge identifiers for collateral.
 *
 * `eth_usdc` (USDC) and `eth_truf` (TRUF) are the production mainnet bridges.
 * The others are testnet / legacy aliases retained for local-node
 * and integration test use. `ethereum_bridge` was the legacy mainnet TRUF bridge.
 */
export type BridgeIdentifier =
  | "eth_usdc"
  | "eth_truf"
  | "hoodi_tt2"
  | "sepolia_bridge"
  | "ethereum_bridge";

// ============================================
// Market Types
// ============================================

/** Full market information */
export interface MarketInfo {
  /** Unique market identifier */
  id: number;
  /** SHA256 hash of query components (32 bytes) */
  hash: Uint8Array;
  /** ABI-encoded query tuple */
  queryComponents: Uint8Array;
  /** Bridge used for collateral */
  bridge: BridgeIdentifier;
  /** Unix timestamp when market settles */
  settleTime: number;
  /** Whether market has been settled */
  settled: boolean;
  /**
   * Winning outcome: true YES, false NO. Null while the market is unsettled,
   * and also once it settled with no result (refunded: every share paid 50c,
   * bids returned). Use `isMarketRefunded` to tell the two apart.
   */
  winningOutcome: boolean | null;
  /** Unix timestamp when settled (null if not settled) */
  settledAt: number | null;
  /** Maximum bid-ask spread allowed (1-50 cents) */
  maxSpread: number;
  /** Minimum order size, stored with the market; the node does not enforce it on orders (string for large values) */
  minOrderSize: string;
  /** Unix timestamp when market was created */
  createdAt: number;
  /** Creator's wallet address (20 bytes) */
  creator: Uint8Array;
}

/** Lighter market summary for listings */
export interface MarketSummary {
  /** Unique market identifier */
  id: number;
  /** SHA256 hash of query components (32 bytes) */
  hash: Uint8Array;
  /** Unix timestamp when market settles */
  settleTime: number;
  /** Whether market has been settled */
  settled: boolean;
  /**
   * Winning outcome: true YES, false NO. Null while the market is unsettled,
   * and also once it settled with no result (refunded: every share paid 50c,
   * bids returned). Use `isMarketRefunded` to tell the two apart.
   */
  winningOutcome: boolean | null;
  /** Maximum bid-ask spread allowed (1-50 cents) */
  maxSpread: number;
  /** Minimum order size, stored with the market; the node does not enforce it on orders (string for large values) */
  minOrderSize: string;
  /** Unix timestamp when market was created */
  createdAt: number;
}

/** Market collateral validation result */
export interface MarketValidation {
  /** Whether YES/NO token counts match */
  validTokenBinaries: boolean;
  /** Whether vault balance matches expected collateral */
  validCollateral: boolean;
  /** Total YES shares (NUMERIC as string) */
  totalTrue: string;
  /** Total NO shares (NUMERIC as string) */
  totalFalse: string;
  /** Vault balance (NUMERIC as string) */
  vaultBalance: string;
  /** Expected collateral (NUMERIC as string) */
  expectedCollateral: string;
  /** Value locked in open buy orders (NUMERIC as string) */
  openBuysValue: string;
}

// ============================================
// Order Types
// ============================================

/** Single order book entry */
export interface OrderBookEntry {
  /** Wallet address of order owner (20 bytes) */
  walletAddress: Uint8Array;
  /**
   * Price in cents:
   * - Negative (-99 to -1): Buy order at |price| cents
   * - Zero (0): Holding (shares owned, not listed)
   * - Positive (1 to 99): Sell order at price cents
   */
  price: number;
  /** Number of shares */
  amount: number;
  /** Unix timestamp of last update (used for FIFO ordering) */
  lastUpdated: number;
}

/** User's position in a market */
export interface UserPosition {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /**
   * Price in cents:
   * - Negative: Buy order
   * - Zero: Holding
   * - Positive: Sell order
   */
  price: number;
  /** Number of shares */
  amount: number;
  /** Unix timestamp of last update */
  lastUpdated: number;
}

/**
 * A wallet's position in a market, read BY ADDRESS via get_positions_by_wallet (migration 051).
 *
 * Unlike UserPosition (the @caller-scoped get_user_positions), this carries a position_type
 * ('holding' | 'buy_order' | 'sell_order') instead of a last-updated timestamp — it mirrors the
 * columns the node's get_positions_by_wallet action returns.
 */
export interface WalletPosition {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /**
   * Price in cents:
   * - Negative: Buy order
   * - Zero: Holding
   * - Positive: Sell order
   */
  price: number;
  /** Number of shares */
  amount: number;
  /** Kind of position: 'holding' | 'buy_order' | 'sell_order' */
  positionType: "holding" | "buy_order" | "sell_order";
}

/** Aggregated depth at a price level */
export interface DepthLevel {
  /** Price level in cents */
  price: number;
  /** Total shares in buy orders at this price */
  buyVolume: number;
  /** Total shares in sell orders at this price */
  sellVolume: number;
}

/**
 * Aggregated depth at one outcome's price level, as `get_full_market_depth`
 * returns it.
 *
 * The outcome tag is what a `DepthLevel` leaves implicit, because the call it
 * comes from asked for one outcome.
 */
export interface FullDepthLevel {
  /** The outcome this level rests on: true=YES, false=NO */
  outcome: boolean;
  /** Price level in cents */
  price: number;
  /** Total shares in buy orders at this outcome and price */
  buyVolume: number;
  /** Total shares in sell orders at this outcome and price */
  sellVolume: number;
}

/** Best bid/ask prices for a market outcome */
export interface BestPrices {
  /** Best bid price (null if no bids) */
  bestBid: number | null;
  /** Best ask price (null if no asks) */
  bestAsk: number | null;
  /** Spread between best ask and bid (null if either missing) */
  spread: number | null;
}

/**
 * One price level of a consolidated order book, in the requested outcome's
 * frame.
 *
 * `native` rests in this outcome's own book and fills as a direct match.
 * `inverse` rests in the opposite outcome's book at `100 - price`, and fills by
 * minting a share pair on the ask side or burning one on the bid side.
 */
export interface ConsolidatedLevel {
  /** Price level in cents, 1-99 */
  price: number;
  /** Shares available here, native + inverse */
  total: number;
  /** Shares resting in this outcome's own book */
  native: number;
  /** Shares resting in the opposite outcome's book at 100 - price */
  inverse: number;
}

/** One outcome's order book with the opposite outcome's quotes folded in */
export interface ConsolidatedOrderBook {
  /** Market identifier */
  queryId: number;
  /** The outcome the prices are framed in: true=YES, false=NO */
  outcome: boolean;
  /** Executable bids, best (highest) first */
  bids: ConsolidatedLevel[];
  /** Executable asks, best (lowest) first */
  asks: ConsolidatedLevel[];
  /**
   * Whether the best bid sits at or above the best ask.
   *
   * A consolidated book can be crossed and stay that way. A YES bid at 61 and a
   * NO bid at 45 read as a bid at 61 over an ask at 55, and the engine will
   * never match them because 61 + 45 is not 100. Render it rather than treating
   * it as bad data.
   */
  isCrossed: boolean;
}

/**
 * One market's filled volume and participation over a time window, as
 * `get_market_activity` returns it.
 *
 * Volume is in cents of `bridge`'s collateral and is never summable across
 * bridges. A zero with `coverageComplete` false is truncation, not inactivity.
 */
export interface MarketActivity {
  /** Collateral token the figures are in, e.g. "eth_usdc" */
  bridge: string;
  /** Filled volume in cents (NUMERIC(78,0) as string) */
  volumeCents: string;
  /** The part of volumeCents from counterparty matches (NUMERIC(78,0) as string) */
  directCents: string;
  /** The part of volumeCents from mint and burn matches (NUMERIC(78,0) as string) */
  mintBurnCents: string;
  /** Distinct participants on either side of a fill */
  uniqueTraders: number;
  /** Fills, one per trade */
  fillCount: number;
  /** The part of fillCount that were counterparty matches */
  directFillCount: number;
  /** Shares across those fills */
  sharesTraded: number;
  /** First fill inside the window, unix seconds; null when nothing traded */
  firstEventTs: number | null;
  /** Last fill inside the window, unix seconds; null when nothing traded */
  lastEventTs: number | null;
  /** Earliest block whose order events the node still holds; 0 when it holds none */
  coverageFromBlock: number;
  /**
   * False when the market was created before coverageFromBlock, so fills may be
   * missing. Also false on a node that holds no order events at all.
   */
  coverageComplete: boolean;
}

/** User's locked collateral across all markets */
export interface UserCollateral {
  /** Total locked collateral in wei (NUMERIC(78,0) as string) */
  totalLocked: string;
  /** Collateral locked in buy orders (NUMERIC as string) */
  buyOrdersLocked: string;
  /** Value of owned shares (NUMERIC as string) */
  sharesValue: string;
}

// ============================================
// Settlement & Rewards Types
// ============================================

/** Fee distribution summary for a market */
export interface DistributionSummary {
  /** Unique distribution identifier */
  distributionId: number;
  /** Market identifier */
  queryId: number;
  /** Total fees distributed (NUMERIC as string) */
  totalFees: string;
  /** Unix timestamp when distributed */
  distributedAt: number;
}

/** Per-LP reward detail */
export interface LPRewardDetail {
  /** LP's wallet address (20 bytes) */
  walletAddress: Uint8Array;
  /** Reward amount (NUMERIC as string) */
  rewardAmount: string;
  /** Share percentage of total rewards (0-100) */
  sharePercentage: number;
}

/** Reward history for a participant */
export interface RewardHistory {
  /** Distribution identifier */
  distributionId: number;
  /** Market identifier */
  queryId: number;
  /** Reward amount (NUMERIC as string) */
  rewardAmount: string;
  /** Share percentage of total rewards */
  totalRewardPercent: number;
  /** Unix timestamp when distributed */
  distributedAt: number;
}

// ============================================
// Input Types for Write Operations
// ============================================

/** Input for creating a new market */
export interface CreateMarketInput {
  /** Bridge identifier for collateral */
  bridge: BridgeIdentifier;
  /** ABI-encoded query components */
  queryComponents: Uint8Array;
  /** Unix timestamp for market settlement */
  settleTime: number;
  /** Maximum bid-ask spread (1-50 cents) */
  maxSpread: number;
  /** Minimum order size, stored with the market; the node does not enforce it on orders (use string for large values to avoid JS safe integer limits) */
  minOrderSize: number | string;
}

/** Input for placing buy or sell orders */
export interface PlaceOrderInput {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /** Price in cents (1-99) */
  price: number;
  /** Number of shares */
  amount: number;
}

/** Input for split limit orders (market making) */
export interface PlaceSplitLimitOrderInput {
  /** Market identifier */
  queryId: number;
  /** YES price in cents (1-99). NO price will be 100 - truePrice */
  truePrice: number;
  /** Number of share pairs to create */
  amount: number;
}

/** Input for canceling an order */
export interface CancelOrderInput {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /** Price of order to cancel: negative for a buy order, positive for a sell order (cannot be 0) */
  price: number;
}

/** Input for modifying a buy order */
export interface ChangeBidInput {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /** Current price (must be negative) */
  oldPrice: number;
  /** New price (must be negative) */
  newPrice: number;
  /** New amount */
  newAmount: number;
}

/** Input for modifying a sell order */
export interface ChangeAskInput {
  /** Market identifier */
  queryId: number;
  /** Outcome: true=YES, false=NO */
  outcome: boolean;
  /** Current price (must be non-negative) */
  oldPrice: number;
  /** New price (must be non-negative) */
  newPrice: number;
  /** New amount */
  newAmount: number;
}

/** Input for listing markets */
export interface ListMarketsInput {
  /**
   * Filter by settlement status:
   * - null/undefined: All markets
   * - true: Settled markets only
   * - false: Active (unsettled) markets only
   *
   * The value passes straight through to `list_markets`, which filters on
   * `WHERE settled = $settled_filter`.
   */
  settledFilter?: boolean | null;
  /** Maximum number of markets to return */
  limit?: number;
  /** Offset for pagination */
  offset?: number;
}

// ============================================
// Binary Market Helper Input Types
// ============================================

/** Base input for binary market creation helpers */
export interface BaseBinaryMarketInput {
  /** Data provider's Ethereum address */
  dataProvider: string;
  /** Stream ID (32 characters) */
  streamId: string;
  /** Unix timestamp for price/value check */
  timestamp: number;
  /** Block height for data snapshot */
  frozenAt: number;
  /** Bridge identifier for collateral */
  bridge: BridgeIdentifier;
  /** Unix timestamp for market settlement */
  settleTime: number;
  /** Maximum bid-ask spread (1-50 cents) */
  maxSpread: number;
  /** Minimum order size, stored with the market; the node does not enforce it on orders (use string for large values to avoid JS safe integer limits) */
  minOrderSize: number | string;
}

/** Input for price above/below threshold markets */
export interface CreatePriceThresholdMarketInput extends BaseBinaryMarketInput {
  /** Price threshold (as decimal string, e.g., "50000.00") */
  threshold: string;
}

/** Input for value in range markets */
export interface CreateValueInRangeMarketInput extends BaseBinaryMarketInput {
  /** Minimum value of range (as decimal string) */
  minValue: string;
  /** Maximum value of range (as decimal string) */
  maxValue: string;
}

/** Input for value equals markets */
export interface CreateValueEqualsMarketInput extends BaseBinaryMarketInput {
  /** Target value (as decimal string) */
  targetValue: string;
  /** Acceptable tolerance (as decimal string) */
  tolerance: string;
}

/**
 * Input for index-change markets: "will this index's rate of change land in
 * [min, max)?"
 *
 * The bounds are in percent, measured against the stream's own value one
 * `timeInterval` earlier, and are half-open — a change landing exactly on a
 * boundary belongs to the bucket above it, so a set of buckets tiles the number
 * line without two of them settling TRUE.
 *
 * Either bound may be omitted, which strikes an open tail; the outer two buckets
 * of a set are always struck that way. Omitting both is rejected.
 *
 * `timestamp`, `timeInterval` and `baseTime` all go into the market hash and
 * cannot be changed once the market exists.
 */
export interface CreateIndexChangeInRangeMarketInput extends BaseBinaryMarketInput {
  /**
   * Seconds to look back for the comparison value, e.g. 31536000 for
   * year-over-year. Must be positive.
   */
  timeInterval: number;
  /**
   * Index base date, passed through to `get_index`. Omit (or pass null) for the
   * stream's own default.
   *
   * Note this differs from the inherited `frozenAt`, where 0 is the sentinel for
   * "latest": 0 here is the epoch, not an absent base date.
   */
  baseTime?: number | null;
  /** Lower bound in percent, inclusive (as decimal string); omit for an open tail */
  minChange?: string | null;
  /** Upper bound in percent, exclusive (as decimal string); omit for an open tail */
  maxChange?: string | null;
}

// ============================================
// Outcome (v2) Market Input Types
// ============================================

/**
 * The query fields every outcome action (ids 13-16, node v2.6.8) takes.
 *
 * The node reads the stream at `timestamp` within `tolerance` seconds. A
 * capture taken at or after `timestamp + window` that finds no record answers
 * INVALID, and the market is refunded instead of waiting forever. A record
 * written after that deadline but before the first capture still decides the
 * market. All three go into the market hash.
 *
 * The node accepts `0 <= timestamp`, `0 < window <= 315360000`,
 * `0 <= tolerance <= 3888000` and `window >= tolerance`.
 */
export interface OutcomeQueryInput {
  /** Data provider's Ethereum address (lowercased in the args) */
  dataProvider: string;
  /** Stream ID (32 characters); must be a primitive stream */
  streamId: string;
  /** Unix seconds the market asks about */
  timestamp: number;
  /**
   * Seconds after `timestamp` a capture waits for a record; from then on, a
   * capture that finds none answers INVALID
   */
  window: number;
  /**
   * Seconds from `timestamp` a record may sit and still count: before it for
   * the price and range actions, after it for index_change_in_range_v2
   */
  tolerance: number;
}

/**
 * Query for price_above_threshold_v2 (YES when value > threshold) or
 * price_below_threshold_v2 (YES when value < threshold). Reads the latest record
 * in [timestamp - tolerance, timestamp].
 */
export interface PriceThresholdV2Input extends OutcomeQueryInput {
  /** Threshold (as decimal string, e.g. "50000.00"); required */
  threshold: string;
}

/**
 * Query for value_in_range_v2: YES when minValue <= value < maxValue. Reads the
 * latest record in [timestamp - tolerance, timestamp]. Either bound may be
 * omitted for an open tail, not both.
 */
export interface ValueInRangeV2Input extends OutcomeQueryInput {
  /** Lower bound, inclusive (as decimal string); omit or null for an open tail */
  minValue?: string | null;
  /** Upper bound, exclusive (as decimal string); omit or null for an open tail */
  maxValue?: string | null;
}

/**
 * Query for index_change_in_range_v2: YES when the percent change from the
 * record nearest `current - timeInterval` lands in [minChange, maxChange). The
 * current record is the first in [timestamp, timestamp + tolerance]. Either
 * bound may be omitted for an open tail, not both.
 *
 * The node also requires `0 < timeInterval <= 315360000` and
 * `2 * tolerance < timeInterval`.
 */
export interface IndexChangeInRangeV2Input extends OutcomeQueryInput {
  /** Seconds back to the comparison record, e.g. 31536000 for year over year */
  timeInterval: number;
  /** Lower bound in percent, inclusive (as decimal string); omit or null for an open tail */
  minChange?: string | null;
  /** Upper bound in percent, exclusive (as decimal string); omit or null for an open tail */
  maxChange?: string | null;
}

/** Market fields shared by the outcome (v2) market helpers. No frozenAt: v2 has none. */
export interface BaseOutcomeMarketInput extends OutcomeQueryInput {
  /** Bridge identifier for collateral */
  bridge: BridgeIdentifier;
  /** Unix timestamp for market settlement */
  settleTime: number;
  /** Maximum bid-ask spread (1-50 cents) */
  maxSpread: number;
  /** Minimum order size, stored with the market; the node does not enforce it on orders (use string for large values to avoid JS safe integer limits) */
  minOrderSize: number | string;
}

/** Input for price_above_threshold_v2 and price_below_threshold_v2 markets */
export interface CreatePriceThresholdV2MarketInput
  extends BaseOutcomeMarketInput,
    PriceThresholdV2Input {}

/** Input for value_in_range_v2 markets */
export interface CreateValueInRangeV2MarketInput
  extends BaseOutcomeMarketInput,
    ValueInRangeV2Input {}

/** Input for index_change_in_range_v2 markets */
export interface CreateIndexChangeInRangeV2MarketInput
  extends BaseOutcomeMarketInput,
    IndexChangeInRangeV2Input {}

// ============================================
// Raw Database Response Types (Internal)
// ============================================

/** @internal Raw market info from database */
export interface RawMarketInfo {
  id: number;
  hash: string;
  query_components: string;
  bridge: string;
  settle_time: number;
  settled: boolean;
  winning_outcome: boolean | null;
  settled_at: number | null;
  max_spread: number;
  min_order_size: string | number;
  created_at: number;
  creator: string;
}

/** @internal Raw market summary from database */
export interface RawMarketSummary {
  id: number;
  hash: string;
  settle_time: number;
  settled: boolean;
  winning_outcome: boolean | null;
  max_spread: number;
  min_order_size: string | number;
  created_at: number;
}

/** @internal Raw order book entry from database */
export interface RawOrderBookEntry {
  wallet_address: string;
  price: number;
  amount: number;
  last_updated: number;
}

/** @internal Raw user position from database */
export interface RawUserPosition {
  query_id: number;
  outcome: boolean;
  price: number;
  amount: number;
  last_updated: number;
}

/** @internal Raw wallet position from get_positions_by_wallet (migration 051) */
export interface RawWalletPosition {
  query_id: number;
  outcome: boolean;
  price: number;
  amount: number;
  position_type: string;
}

/** @internal Raw depth level from database */
export interface RawDepthLevel {
  price: number | string;
  buy_volume: number | string;
  sell_volume: number | string;
}

/** @internal Raw full depth level from database */
export interface RawFullDepthLevel {
  outcome: boolean;
  price: number | string;
  buy_volume: number | string;
  sell_volume: number | string;
}

/** @internal Raw best prices from database */
export interface RawBestPrices {
  best_bid: number | null;
  best_ask: number | null;
  spread: number | null;
}

/** @internal Raw market activity row from get_market_activity */
export interface RawMarketActivity {
  bridge: string;
  volume_cents: string;
  direct_cents: string;
  mint_burn_cents: string;
  unique_traders: number | string;
  fill_count: number | string;
  direct_fill_count: number | string;
  shares_traded: number | string;
  first_event_ts: number | string | null;
  last_event_ts: number | string | null;
  coverage_from_block: number | string;
  coverage_complete: boolean;
}

/** @internal Raw user collateral from database */
export interface RawUserCollateral {
  total_locked: string;
  buy_orders_locked: string;
  shares_value: string;
}

/** @internal Raw market validation from database */
export interface RawMarketValidation {
  valid_token_binaries: boolean;
  valid_collateral: boolean;
  total_true: string;
  total_false: string;
  vault_balance: string;
  expected_collateral: string;
  open_buys_value: string;
}

/** @internal Raw distribution summary from database */
export interface RawDistributionSummary {
  distribution_id: number;
  query_id: number;
  total_fees: string;
  distributed_at: number;
}

/** @internal Raw LP reward detail from database */
export interface RawLPRewardDetail {
  wallet_address: string;
  reward_amount: string;
  share_percentage: number;
}

/** @internal Raw reward history from database */
export interface RawRewardHistory {
  distribution_id: number;
  query_id: number;
  reward_amount: string;
  total_reward_percent: number;
  distributed_at: number;
}
