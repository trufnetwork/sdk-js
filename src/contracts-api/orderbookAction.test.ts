import { KwilSigner, NodeKwil, Utils } from "@trufnetwork/kwil-js";
import { Wallet } from "ethers";
import { afterEach, describe, it, expect, vi } from "vitest";
import { NodeTNClient } from "../client/nodeClient";
import { OrderbookAction } from "./orderbookAction";
import { startTestGateway, type TestGateway } from "./testGateway";
import type { ConsolidatedLevel } from "../types/orderbook";
import { decodeMarketData, isMarketRefunded } from "../util/orderbookHelpers";

/**
 * Pure-unit tests for the address-parameterized portfolio getters (migration 051):
 * getPositionsByWallet / getCollateralByWallet. These read a wallet BY ADDRESS (not the signer's
 * @caller), so an owner — or a delegated market-maker bot — can monitor an agent wallet's (MAA)
 * inventory without holding its key. The kwil client is mocked; this layer only forwards the call
 * with the right action name + named params and maps the returned rows. The on-chain behaviour is
 * covered by the node integration tests (tests/streams/order_book/portfolio_by_wallet_test.go).
 */

const mockSigner = { signatureType: "secp256k1_ep" } as unknown as KwilSigner;

const ok = (result: unknown) => ({ status: 200, data: { result } });

function makeAction(call: ReturnType<typeof vi.fn>) {
  const mockKwil = { call } as unknown as NodeKwil;
  return new OrderbookAction(mockKwil, mockSigner);
}

const wallet = "0x" + "ab".repeat(20);
const bareWallet = "ab".repeat(20);

describe("OrderbookAction.getPositionsByWallet", () => {
  it("calls get_positions_by_wallet with the wallet as a named param and maps the rows", async () => {
    const call = vi.fn().mockResolvedValue(
      ok([
        { query_id: 7, outcome: true, price: -55, amount: 100, position_type: "buy_order" },
        { query_id: 9, outcome: false, price: 0, amount: 40, position_type: "holding" },
      ]),
    );
    const action = makeAction(call);

    const positions = await action.getPositionsByWallet(wallet);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      { namespace: "main", name: "get_positions_by_wallet", inputs: { $wallet_address: wallet } },
      mockSigner,
    );
    expect(positions).toEqual([
      { queryId: 7, outcome: true, price: -55, amount: 100, positionType: "buy_order" },
      { queryId: 9, outcome: false, price: 0, amount: 40, positionType: "holding" },
    ]);
  });

  it("accepts a bare-hex wallet (no 0x prefix)", async () => {
    const call = vi.fn().mockResolvedValue(ok([]));
    const action = makeAction(call);

    await action.getPositionsByWallet(bareWallet);

    expect(call.mock.calls[0][0].inputs).toEqual({ $wallet_address: bareWallet });
  });

  it("returns an empty array for a wallet that has never traded", async () => {
    const call = vi.fn().mockResolvedValue(ok([]));
    const action = makeAction(call);

    expect(await action.getPositionsByWallet(wallet)).toEqual([]);
  });

  it("rejects a malformed wallet address before calling", async () => {
    const call = vi.fn();
    const action = makeAction(call);

    await expect(action.getPositionsByWallet("0x1234")).rejects.toThrow(
      "wallet address must be 40 hex characters",
    );
    expect(call).not.toHaveBeenCalled();
  });

  it("throws on a non-200 status", async () => {
    const call = vi.fn().mockResolvedValue({ status: 500, data: {} });
    const action = makeAction(call);

    await expect(action.getPositionsByWallet(wallet)).rejects.toThrow(
      "Failed to get positions by wallet: 500",
    );
  });
});

describe("OrderbookAction.getCollateralByWallet", () => {
  it("calls get_collateral_by_wallet with wallet + bridge named params and maps the row", async () => {
    const call = vi.fn().mockResolvedValue(
      ok([
        {
          total_locked: "55000000000000000000",
          buy_orders_locked: "55000000000000000000",
          shares_value: "0",
        },
      ]),
    );
    const action = makeAction(call);

    const collateral = await action.getCollateralByWallet(wallet, "hoodi_tt2");

    expect(call).toHaveBeenCalledWith(
      {
        namespace: "main",
        name: "get_collateral_by_wallet",
        inputs: { $wallet_address: wallet, $bridge: "hoodi_tt2" },
      },
      mockSigner,
    );
    expect(collateral).toEqual({
      totalLocked: "55000000000000000000",
      buyOrdersLocked: "55000000000000000000",
      sharesValue: "0",
    });
  });

  it("returns zeros for a wallet that has never traded", async () => {
    const call = vi.fn().mockResolvedValue(ok([]));
    const action = makeAction(call);

    expect(await action.getCollateralByWallet(wallet, "hoodi_tt2")).toEqual({
      totalLocked: "0",
      buyOrdersLocked: "0",
      sharesValue: "0",
    });
  });

  it("rejects an invalid or empty order-book bridge before calling", async () => {
    const call = vi.fn();
    const action = makeAction(call);

    // hoodi_tt is the funding/fee bridge, not a valid order-book collateral bridge.
    await expect(action.getCollateralByWallet(wallet, "hoodi_tt")).rejects.toThrow("Invalid bridge");
    await expect(action.getCollateralByWallet(wallet, "")).rejects.toThrow("Invalid bridge");
    expect(call).not.toHaveBeenCalled();
  });

  it("rejects a malformed wallet address before calling", async () => {
    const call = vi.fn();
    const action = makeAction(call);

    await expect(action.getCollateralByWallet("nothex", "hoodi_tt2")).rejects.toThrow(
      "wallet address",
    );
    expect(call).not.toHaveBeenCalled();
  });

  it("throws on a non-200 status", async () => {
    const call = vi.fn().mockResolvedValue({ status: 503, data: {} });
    const action = makeAction(call);

    await expect(action.getCollateralByWallet(wallet, "hoodi_tt2")).rejects.toThrow(
      "Failed to get collateral by wallet: 503",
    );
  });
});

/**
 * Order prices on the wire. The node keeps a buy order at a negative price, so
 * cancel_order takes -10 for a 10 cent bid and change_bid takes two negative
 * prices. Each test sends the order through a real client to a stand-in
 * gateway (kwil-js builds, encodes and signs the transaction as it would for a
 * node), decodes the broadcast payload, and checks every price against the
 * bytes kwil-db's Go encoder writes for the same int64, which is what sdk-go
 * sends.
 */
describe("OrderbookAction order prices", () => {
  // kwil-db core/types EncodeValue(int64(v)).MarshalBinary(): an int8 type with
  // zero metadata, then the value as 8 big-endian two's complement bytes.
  const goInt8 = (valueHex: string) =>
    "00000f000000000000000004696e7438000000000001000900000001" + valueHex;

  const toHex = (bytes: Uint8Array) =>
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

  const wallet = Wallet.createRandom();
  let gateway: TestGateway | undefined;

  afterEach(async () => {
    await gateway?.close();
    gateway = undefined;
  });

  async function orderbook() {
    gateway = await startTestGateway([
      { name: "cancel_order", parameterNames: ["$query_id", "$outcome", "$price"] },
      {
        name: "change_bid",
        parameterNames: ["$query_id", "$outcome", "$old_price", "$new_price", "$new_amount"],
      },
    ]);
    const client = new NodeTNClient({
      endpoint: gateway.url,
      signerInfo: { address: wallet.address, signer: wallet },
      chainId: "test-chain",
    });
    return client.loadOrderbookAction();
  }

  /** The one broadcast transaction's action and its arguments as the node reads them. */
  function sent() {
    expect(gateway!.payloads).toHaveLength(1);
    const payload = Utils.decodeActionExecution(gateway!.payloads[0]);
    expect(payload.dbid).toBe("main");
    expect(payload.arguments).toHaveLength(1);
    const args = payload.arguments[0].map((ev) => ({
      type: ev.type.name,
      value: Utils.decodeValue(ev),
      hex: toHex(Utils.encodeEncodedValue(ev)),
    }));
    return { action: payload.action, args };
  }

  it("cancels a buy order at its negative price, sent as a signed int8", async () => {
    const action = await orderbook();
    await action.cancelOrder({ queryId: 7, outcome: true, price: -10 });

    const { action: name, args } = sent();
    expect(name).toBe("cancel_order");
    expect(args.map(({ type, value }) => ({ type, value }))).toEqual([
      { type: "int8", value: 7n },
      { type: "bool", value: true },
      { type: "int8", value: -10n },
    ]);
    expect(args[2].hex).toBe(goInt8("fffffffffffffff6"));
  });

  it("cancels a sell order at its positive price", async () => {
    const action = await orderbook();
    await action.cancelOrder({ queryId: 7, outcome: false, price: 44 });

    const { action: name, args } = sent();
    expect(name).toBe("cancel_order");
    expect(args.map(({ type, value }) => ({ type, value }))).toEqual([
      { type: "int8", value: 7n },
      { type: "bool", value: false },
      { type: "int8", value: 44n },
    ]);
    expect(args[2].hex).toBe(goInt8("000000000000002c"));
  });

  it("changes a bid with both negative prices sent as signed int8", async () => {
    const action = await orderbook();
    await action.changeBid({
      queryId: 7,
      outcome: true,
      oldPrice: -54,
      newPrice: -50,
      newAmount: 100,
    });

    const { action: name, args } = sent();
    expect(name).toBe("change_bid");
    expect(args.map(({ type, value }) => ({ type, value }))).toEqual([
      { type: "int8", value: 7n },
      { type: "bool", value: true },
      { type: "int8", value: -54n },
      { type: "int8", value: -50n },
      { type: "int8", value: 100n },
    ]);
    expect(args[2].hex).toBe(goInt8("ffffffffffffffca"));
    expect(args[3].hex).toBe(goInt8("ffffffffffffffce"));
  });

  it("refuses a price that is not a whole number before sending", async () => {
    const action = await orderbook();
    await expect(
      action.cancelOrder({ queryId: 7, outcome: true, price: -10.5 }),
    ).rejects.toThrow("cancelOrder: Price must be an integer");
    await expect(
      action.changeBid({ queryId: 7, outcome: true, oldPrice: -54, newPrice: -50.5, newAmount: 100 }),
    ).rejects.toThrow("changeBid: Price must be an integer");
    expect(gateway!.payloads).toHaveLength(0);
  });
});

/**
 * getConsolidatedOrderBook: the two outcome books folded into the one ladder a
 * trader can actually hit. The mapping is arithmetic on one get_full_market_depth
 * read, so it is fully testable against a mocked client. What matters is that the
 * SIDES swap (a NO ask is a YES bid, not a YES ask) and that each level keeps its
 * native/inverse split, since mint and burn only fire at the exact complement and
 * a caller quoting a fill needs to know which is which.
 *
 * The read is one call because both sides have to describe the same moment. Two
 * calls let an order land between them, and the stitched ladder can then read as
 * crossed when neither height was.
 */

/** One depth row as get_full_market_depth returns it, before its outcome tag. */
type DepthRow = { price: number; buy?: number; sell?: number };

function makeDepthAction(books: { yes: DepthRow[]; no: DepthRow[] }) {
  const call = vi.fn(async (body: { name: string; inputs: Record<string, unknown> }) => {
    if (body.name !== "get_full_market_depth") {
      throw new Error(`unexpected action ${body.name}`);
    }
    // YES levels first then NO, as the action orders them.
    const rows = [
      ...books.yes.map((row) => ({ ...row, outcome: true })),
      ...books.no.map((row) => ({ ...row, outcome: false })),
    ].map((row) => ({
      outcome: row.outcome,
      price: row.price,
      buy_volume: row.buy ?? 0,
      sell_volume: row.sell ?? 0,
    }));
    return ok(rows);
  });
  return { call, action: makeAction(call as unknown as ReturnType<typeof vi.fn>) };
}

describe("OrderbookAction.getFullMarketDepth", () => {
  it("reads the whole market in one call and keeps each level's outcome", async () => {
    const { call, action } = makeDepthAction({
      yes: [{ price: 55, buy: 150 }],
      no: [{ price: 40, sell: 100 }],
    });

    const depth = await action.getFullMarketDepth(419);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0].inputs).toEqual({ $query_id: 419 });
    expect(depth).toEqual([
      { outcome: true, price: 55, buyVolume: 150, sellVolume: 0 },
      { outcome: false, price: 40, buyVolume: 0, sellVolume: 100 },
    ]);
  });

  it("throws on a non-200 status", async () => {
    const call = vi.fn(async () => ({ status: 503, data: undefined }));
    const action = makeAction(call as unknown as ReturnType<typeof vi.fn>);

    await expect(action.getFullMarketDepth(419)).rejects.toThrow(
      "Failed to get full market depth: 503",
    );
  });
});

describe("OrderbookAction.getConsolidatedOrderBook", () => {
  it("reads the whole book in one call rather than one call per outcome", async () => {
    const { call, action } = makeDepthAction({ yes: [], no: [] });

    const book = await action.getConsolidatedOrderBook(419);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0]).toMatchObject({
      name: "get_full_market_depth",
      inputs: { $query_id: 419 },
    });
    expect(book).toEqual({
      queryId: 419,
      outcome: true,
      bids: [],
      asks: [],
      isCrossed: false,
    });
  });

  it("shows a NO ask at 93 as a YES bid at 7 of the same size", async () => {
    // The case from truflation/website#4385: an ask for 4 shares of NO at 93c
    // is economically a bid for 4 shares of YES at 7c, and the chain burns the
    // pair to fill it.
    const { action } = makeDepthAction({
      yes: [],
      no: [{ price: 93, sell: 4 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.bids).toEqual([{ price: 7, total: 4, native: 0, inverse: 4 }]);
    expect(book.asks).toEqual([]);
  });

  it("shows a NO bid at 41 as a YES ask at 59", async () => {
    const { action } = makeDepthAction({
      yes: [],
      no: [{ price: 41, buy: 200 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.asks).toEqual([{ price: 59, total: 200, native: 0, inverse: 200 }]);
    expect(book.bids).toEqual([]);
  });

  it("routes a level by its outcome tag, not by its price", async () => {
    // Both sells sit at 60 in their own book. The YES one is an ask at 60; the
    // NO one is a bid at 40. Read the tag wrong and they land on the same side.
    const { action } = makeDepthAction({
      yes: [{ price: 60, sell: 10 }],
      no: [{ price: 60, sell: 20 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.asks).toEqual([{ price: 60, total: 10, native: 10, inverse: 0 }]);
    expect(book.bids).toEqual([{ price: 40, total: 20, native: 0, inverse: 20 }]);
  });

  it("merges native and inverse volume at one price and keeps the split", async () => {
    const { action } = makeDepthAction({
      yes: [{ price: 59, sell: 100 }],
      no: [{ price: 41, buy: 200 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.asks).toEqual([{ price: 59, total: 300, native: 100, inverse: 200 }]);
  });

  it("sorts bids best-highest and asks best-lowest", async () => {
    const { action } = makeDepthAction({
      yes: [
        { price: 60, sell: 100 },
        { price: 30, buy: 10 },
      ],
      no: [
        { price: 41, buy: 200 },
        { price: 45, buy: 50 },
        { price: 55, sell: 25 },
      ],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.asks.map((l) => l.price)).toEqual([55, 59, 60]);
    expect(book.bids.map((l) => l.price)).toEqual([45, 30]);
  });

  it("returns the NO book as the YES book reflected", async () => {
    const books = {
      yes: [
        { price: 60, sell: 100 },
        { price: 30, buy: 10 },
      ],
      no: [
        { price: 41, buy: 200 },
        { price: 55, sell: 25 },
      ],
    };
    const yesBook = await makeDepthAction(books).action.getConsolidatedOrderBook(419, true);
    const noBook = await makeDepthAction(books).action.getConsolidatedOrderBook(419, false);

    expect(noBook.outcome).toBe(false);
    // Price q on one side is 100 - q on the other, bids become asks, and what
    // was native in the YES frame is inverse in the NO frame.
    const mirror = (l: ConsolidatedLevel): ConsolidatedLevel => ({
      price: 100 - l.price,
      total: l.total,
      native: l.inverse,
      inverse: l.native,
    });
    expect(noBook.asks).toEqual(yesBook.bids.map(mirror));
    expect(noBook.bids).toEqual(yesBook.asks.map(mirror));
  });

  it("reports a crossed book rather than hiding it", async () => {
    // A YES bid at 61 and a NO bid at 45 read as a bid at 61 over an ask at 55.
    // 61 + 45 is 106, so no mint fires and the crossing rests indefinitely.
    const { action } = makeDepthAction({
      yes: [{ price: 61, buy: 30 }],
      no: [{ price: 45, buy: 30 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.bids[0].price).toBe(61);
    expect(book.asks[0].price).toBe(55);
    expect(book.isCrossed).toBe(true);
  });

  it("drops empty price levels and never reports an uncrossed book as crossed", async () => {
    const { action } = makeDepthAction({
      yes: [
        { price: 40, buy: 0, sell: 0 },
        { price: 45, buy: 10 },
      ],
      no: [{ price: 44, buy: 20 }],
    });

    const book = await action.getConsolidatedOrderBook(419, true);

    expect(book.bids).toEqual([{ price: 45, total: 10, native: 10, inverse: 0 }]);
    expect(book.asks).toEqual([{ price: 56, total: 20, native: 0, inverse: 20 }]);
    expect(book.isCrossed).toBe(false);
  });
});

/**
 * getMarketActivity: one market's filled volume and traders over a time window,
 * read from the node action get_market_activity (node migration 058). The client
 * is mocked; this layer checks the arguments before calling, forwards them as
 * named params, and maps the one row. The definition of volume is the node's and
 * is tested there (tests/streams/order_book/market_activity_test.go).
 */

/** The row get_market_activity returned for market 1835 on mainnet. */
const activityRow = {
  bridge: "eth_usdc",
  volume_cents: "1145",
  direct_cents: "545",
  mint_burn_cents: "600",
  unique_traders: "2",
  fill_count: "6",
  direct_fill_count: "4",
  shares_traded: "20",
  first_event_ts: "1791407913",
  last_event_ts: "1791476117",
  coverage_from_block: "2692744",
  coverage_complete: true,
};

describe("OrderbookAction.getMarketActivity", () => {
  it("calls get_market_activity once with the window as named params", async () => {
    const call = vi.fn().mockResolvedValue(ok([activityRow]));
    const action = makeAction(call);

    await action.getMarketActivity(1835, 1788891555, 1791483555);

    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(
      {
        namespace: "main",
        name: "get_market_activity",
        inputs: { $query_id: 1835, $from_ts: 1788891555, $to_ts: 1791483555 },
      },
      mockSigner,
    );
  });

  it("maps the row, with integer columns arriving as strings as the client returns them", async () => {
    const call = vi.fn().mockResolvedValue(ok([activityRow]));
    const action = makeAction(call);

    const activity = await action.getMarketActivity(
      1835,
      1788891555,
      1791483555,
    );

    expect(activity).toEqual({
      bridge: "eth_usdc",
      volumeCents: "1145",
      directCents: "545",
      mintBurnCents: "600",
      uniqueTraders: 2,
      fillCount: 6,
      directFillCount: 4,
      sharesTraded: 20,
      firstEventTs: 1791407913,
      lastEventTs: 1791476117,
      coverageFromBlock: 2692744,
      coverageComplete: true,
    });
  });

  it("maps integer columns that arrive as numbers", async () => {
    const call = vi.fn().mockResolvedValue(
      ok([
        {
          ...activityRow,
          unique_traders: 3,
          fill_count: 7,
          direct_fill_count: 5,
          shares_traded: 21,
          first_event_ts: 1791407914,
          last_event_ts: 1791476118,
          coverage_from_block: 2692745,
        },
      ]),
    );
    const action = makeAction(call);

    expect(await action.getMarketActivity(1835, 0, 1791483555)).toMatchObject({
      uniqueTraders: 3,
      fillCount: 7,
      directFillCount: 5,
      sharesTraded: 21,
      firstEventTs: 1791407914,
      lastEventTs: 1791476118,
      coverageFromBlock: 2692745,
    });
  });

  it("keeps the cents columns as exact strings past Number.MAX_SAFE_INTEGER", async () => {
    // 2^53 + 1. Through a Number it would come back as ...992.
    const call = vi.fn().mockResolvedValue(
      ok([
        {
          ...activityRow,
          volume_cents: "9007199254740993",
          direct_cents: "9007199254740393",
          mint_burn_cents: "600",
        },
      ]),
    );
    const action = makeAction(call);

    const activity = await action.getMarketActivity(1835, 0, 1791483555);

    expect(activity.volumeCents).toBe("9007199254740993");
    expect(activity.directCents).toBe("9007199254740393");
    expect(activity.mintBurnCents).toBe("600");
  });

  it("keeps null timestamps and a false coverage when nothing traded", async () => {
    // What a node holding no order events returns for a market that exists.
    const call = vi.fn().mockResolvedValue(
      ok([
        {
          bridge: "hoodi_tt2",
          volume_cents: "0",
          direct_cents: "0",
          mint_burn_cents: "0",
          unique_traders: "0",
          fill_count: "0",
          direct_fill_count: "0",
          shares_traded: "0",
          first_event_ts: null,
          last_event_ts: null,
          coverage_from_block: "0",
          coverage_complete: false,
        },
      ]),
    );
    const action = makeAction(call);

    expect(await action.getMarketActivity(7, 0, 1791957600)).toEqual({
      bridge: "hoodi_tt2",
      volumeCents: "0",
      directCents: "0",
      mintBurnCents: "0",
      uniqueTraders: 0,
      fillCount: 0,
      directFillCount: 0,
      sharesTraded: 0,
      firstEventTs: null,
      lastEventTs: null,
      coverageFromBlock: 0,
      coverageComplete: false,
    });
  });

  it("reads a one-second window, since both ends are inclusive", async () => {
    const call = vi.fn().mockResolvedValue(ok([activityRow]));
    const action = makeAction(call);

    await action.getMarketActivity(1835, 1791407913, 1791407913);

    expect(call.mock.calls[0][0].inputs).toEqual({
      $query_id: 1835,
      $from_ts: 1791407913,
      $to_ts: 1791407913,
    });
  });

  it("throws naming the market when it does not exist", async () => {
    const call = vi.fn().mockResolvedValue(ok([]));
    const action = makeAction(call);

    await expect(action.getMarketActivity(99, 0, 1)).rejects.toThrow(
      "Market not found: 99",
    );
  });

  it("throws when the node returns more than one row", async () => {
    const call = vi.fn().mockResolvedValue(ok([activityRow, activityRow]));
    const action = makeAction(call);

    await expect(action.getMarketActivity(1835, 0, 1)).rejects.toThrow(
      "Expected one row for market 1835, got 2",
    );
  });

  it("throws on a non-200 status", async () => {
    const call = vi.fn().mockResolvedValue({ status: 503, data: undefined });
    const action = makeAction(call);

    await expect(action.getMarketActivity(1835, 0, 1)).rejects.toThrow(
      "Failed to get market activity: 503",
    );
  });

  it("passes an error from the client through with its message", async () => {
    // For example a node without migration 058.
    const call = vi
      .fn()
      .mockRejectedValue(new Error("action get_market_activity not found"));
    const action = makeAction(call);

    await expect(action.getMarketActivity(1835, 0, 1)).rejects.toThrow(
      "action get_market_activity not found",
    );
  });

  it("rejects a window that ends before it starts, before calling", async () => {
    const call = vi.fn();
    const action = makeAction(call);

    await expect(action.getMarketActivity(1835, 200, 100)).rejects.toThrow(
      "getMarketActivity: toTs (100) must not be before fromTs (200)",
    );
    expect(call).not.toHaveBeenCalled();
  });

  it.each([
    [0, 0, 1, "queryId must be a positive integer, got 0"],
    [-3, 0, 1, "queryId must be a positive integer, got -3"],
    [1.5, 0, 1, "queryId must be a positive integer, got 1.5"],
    [Number.NaN, 0, 1, "queryId must be a positive integer, got NaN"],
    [1, -1, 1, "fromTs must be a non-negative integer, got -1"],
    [1, 0.5, 1, "fromTs must be a non-negative integer, got 0.5"],
    [1, 0, -1, "toTs must be a non-negative integer, got -1"],
    [1, 0, 1.5, "toTs must be a non-negative integer, got 1.5"],
    [1, 0, Infinity, "toTs must be a non-negative integer, got Infinity"],
  ])(
    "rejects getMarketActivity(%s, %s, %s) before calling",
    async (queryId, fromTs, toTs, message) => {
      const call = vi.fn();
      const action = makeAction(call);

      await expect(
        action.getMarketActivity(queryId, fromTs, toTs),
      ).rejects.toThrow(`getMarketActivity: ${message}`);
      expect(call).not.toHaveBeenCalled();
    },
  );
});

describe("OrderbookAction v2 outcome markets", () => {
  const dataProvider = "0x4710A8D8F0D845da110086812a32De6d90d7ff5C";
  const streamId = "stcpi0000000000000000000000000us";
  const market = {
    dataProvider,
    streamId,
    timestamp: 1767225600,
    window: 259200,
    tolerance: 86400,
    bridge: "eth_usdc" as const,
    settleTime: Math.floor(Date.now() / 1000) + 86400,
    maxSpread: 10,
    minOrderSize: 1000000,
  };

  function makeExecAction() {
    const execute = vi.fn().mockResolvedValue({ status: 200, data: { tx_hash: "0x01" } });
    const mockKwil = { execute } as unknown as NodeKwil;
    return { action: new OrderbookAction(mockKwil, mockSigner), execute };
  }

  /** The create_market call's decoded query components. */
  function created(execute: ReturnType<typeof vi.fn>) {
    expect(execute).toHaveBeenCalledTimes(1);
    const [payload, signer] = execute.mock.calls[0];
    expect(signer).toBe(mockSigner);
    expect(payload.name).toBe("create_market");
    const inputs = payload.inputs[0];
    expect(inputs.$bridge).toBe("eth_usdc");
    expect(inputs.$settle_time).toBe(market.settleTime);
    return decodeMarketData(inputs.$query_components);
  }

  it("creates a price_above_threshold_v2 market", async () => {
    const { action, execute } = makeExecAction();
    await action.createPriceAboveThresholdV2Market({ ...market, threshold: "4.92" });
    expect(created(execute)).toMatchObject({
      dataProvider: dataProvider.toLowerCase(),
      actionId: "price_above_threshold_v2",
      type: "above",
      thresholds: ["4.920000000000000000"],
      timestamp: 1767225600,
      window: 259200,
      tolerance: 86400,
      frozenAt: null,
    });
  });

  it("creates a price_below_threshold_v2 market", async () => {
    const { action, execute } = makeExecAction();
    await action.createPriceBelowThresholdV2Market({ ...market, threshold: "4.04" });
    expect(created(execute)).toMatchObject({
      actionId: "price_below_threshold_v2",
      type: "below",
      thresholds: ["4.040000000000000000"],
    });
  });

  it("creates a value_in_range_v2 market with an open tail", async () => {
    const { action, execute } = makeExecAction();
    await action.createValueInRangeV2Market({ ...market, minValue: "4.92" });
    expect(created(execute)).toMatchObject({
      actionId: "value_in_range_v2",
      type: "range",
      thresholds: ["4.920000000000000000", ""],
    });
  });

  it("creates an index_change_in_range_v2 market", async () => {
    const { action, execute } = makeExecAction();
    await action.createIndexChangeInRangeV2Market({
      ...market,
      window: 7776000,
      tolerance: 172800,
      timeInterval: 31536000,
      minChange: "2",
      maxChange: "3",
    });
    expect(created(execute)).toMatchObject({
      actionId: "index_change_in_range_v2",
      type: "change_between",
      thresholds: ["2.000000000000000000", "3.000000000000000000"],
      timeInterval: 31536000,
      baseTime: null,
      window: 7776000,
      tolerance: 172800,
    });
  });

  it("refuses bounds the node refuses before sending anything", async () => {
    const { action, execute } = makeExecAction();
    await expect(
      action.createValueInRangeV2Market({ ...market, window: 3600, tolerance: 86400, minValue: "1" }),
    ).rejects.toThrow("window (3600) must not be less than tolerance (86400)");
    await expect(action.createValueInRangeV2Market({ ...market })).rejects.toThrow(
      "at least one of min_value or max_value is required",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("reads a settled market with no winning outcome as refunded", async () => {
    const info = {
      hash: "0x" + "11".repeat(32),
      query_components: "0x",
      bridge: "eth_usdc",
      settle_time: 1767484800,
      settled: true,
      winning_outcome: null,
      settled_at: 1767484900,
      max_spread: 10,
      min_order_size: "1000000",
      created_at: 1767000000,
      creator: "0x" + "ab".repeat(20),
    };
    const call = vi
      .fn()
      .mockResolvedValueOnce(ok([info]))
      .mockResolvedValueOnce(
        ok([
          { ...info, id: 1110 },
          { ...info, id: 1111, winning_outcome: false },
          { ...info, id: 1112, settled: false },
        ]),
      );
    const action = makeAction(call);

    const marketInfo = await action.getMarketInfo(1110);
    expect(marketInfo.settled).toBe(true);
    expect(marketInfo.winningOutcome).toBeNull();
    expect(isMarketRefunded(marketInfo)).toBe(true);

    const summaries = await action.listMarkets({ settledFilter: true });
    expect(summaries.map(isMarketRefunded)).toEqual([true, false, false]);
  });
});
