import { KwilSigner, NodeKwil, Utils } from "@trufnetwork/kwil-js";
import { Wallet } from "ethers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BulkInsertError, NodeTNClient, PrimitiveAction } from "../index.node";
import { EthereumAddress } from "../util/EthereumAddress";
import { StreamId } from "../util/StreamId";
import { decodeTransactionPayload } from "../util/TransactionPayload";
import type { InsertRecordInput } from "./primitiveAction";
import { startTestGateway, type TestGateway } from "./testGateway";

/**
 * Unit tests for the bodies the insert methods hand to the kwil client. The
 * node charges its write fee once per insert_records call, so the number of
 * entries in `inputs` is the number of fees the caller pays.
 */

const { DataType } = Utils;

const provider = "0x" + "ab".repeat(20);
const streamA = "st" + "a".repeat(30);
const streamB = "st" + "b".repeat(30);

const mockSigner = { identifier: new Uint8Array(20).fill(1) } as unknown as KwilSigner;

/** Records that alternate between two streams, newest first, so a reorder shows. */
function makeRecords(count: number): InsertRecordInput[] {
  return Array.from({ length: count }, (_, i) => ({
    stream: {
      streamId: StreamId.fromString(i % 2 === 0 ? streamA : streamB).throw(),
      dataProvider: EthereumAddress.fromString(provider).throw(),
    },
    eventTime: 1_700_000_000 - i,
    value: `${i}.5`,
  }));
}

/** The body expected for records `from` (inclusive) to `to` (exclusive). */
function expectedBody(from: number, to: number) {
  const positions = Array.from({ length: to - from }, (_, i) => from + i);
  return {
    namespace: "main",
    name: "insert_records",
    inputs: [
      {
        $data_provider: positions.map(() => provider),
        $stream_id: positions.map((i) => (i % 2 === 0 ? streamA : streamB)),
        $event_time: positions.map((i) => 1_700_000_000 - i),
        $value: positions.map((i) => `${i}.5`),
      },
    ],
    types: {
      $data_provider: DataType.TextArray,
      $stream_id: DataType.TextArray,
      $event_time: DataType.IntArray,
      $value: DataType.NumericArray(36, 18),
    },
  };
}

const receipt = (n: number) => ({ status: 200, data: { tx_hash: `hash-${n}` } });

/** A client whose account is at nonce 7 and whose sends resolve in order. */
function makeAction() {
  let sent = 0;
  const execute = vi.fn(async (..._args: unknown[]) => receipt(++sent));
  const getAccount = vi.fn(async (_id: unknown) => ({
    status: 200,
    data: { balance: "0", nonce: 7 },
  }));
  const kwil = { execute, getAccount } as unknown as NodeKwil;
  return { action: new PrimitiveAction(kwil, mockSigner), execute, getAccount };
}

describe("PrimitiveAction.insertRecord", () => {
  it("sends one insert_record call with scalar values", async () => {
    const { action, execute } = makeAction();
    const [record] = makeRecords(1);

    expect(await action.insertRecord(record)).toEqual(receipt(1));

    expect(execute.mock.calls).toEqual([
      [
        {
          namespace: "main",
          name: "insert_record",
          inputs: [
            {
              $data_provider: provider,
              $stream_id: streamA,
              $event_time: 1_700_000_000,
              $value: "0.5",
            },
          ],
          types: {
            $data_provider: DataType.Text,
            $stream_id: DataType.Text,
            $event_time: DataType.Int,
            $value: DataType.Numeric(36, 18),
          },
        },
        mockSigner,
        false,
      ],
    ]);
  });
});

describe("PrimitiveAction.insertRecords", () => {
  it.each([1, 10])("sends %i record(s) as one call with four arrays", async (count) => {
    const { action, execute, getAccount } = makeAction();

    expect(await action.insertRecords(makeRecords(count))).toEqual(receipt(1));

    expect(execute.mock.calls).toEqual([[expectedBody(0, count), mockSigner, false]]);
    expect(getAccount).not.toHaveBeenCalled();
  });

  it("passes synchronous on", async () => {
    const { action, execute } = makeAction();

    await action.insertRecords(makeRecords(2), true);

    expect(execute.mock.calls).toEqual([[expectedBody(0, 2), mockSigner, true]]);
  });

  it("rejects 11 records before sending, naming the limit and insertAll", async () => {
    const { action, execute } = makeAction();

    await expect(action.insertRecords(makeRecords(11))).rejects.toThrow(
      "insertRecords accepts at most 10 records, got 11. " +
        "Use insertAll to send one transaction per 10 records.",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects an empty list before sending", async () => {
    const { action, execute } = makeAction();

    await expect(action.insertRecords([])).rejects.toThrow(
      "insertRecords needs at least one record",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("PrimitiveAction.insertAll", () => {
  it("sends 25 records as three transactions with consecutive nonces", async () => {
    const { action, execute, getAccount } = makeAction();

    expect(await action.insertAll(makeRecords(25))).toEqual([receipt(1), receipt(2), receipt(3)]);

    expect(execute.mock.calls).toEqual([
      [{ ...expectedBody(0, 10), nonce: 8 }, mockSigner, false],
      [{ ...expectedBody(10, 20), nonce: 9 }, mockSigner, false],
      [{ ...expectedBody(20, 25), nonce: 10 }, mockSigner, false],
    ]);
    expect(getAccount.mock.calls).toEqual([[mockSigner.identifier]]);
  });

  it.each([
    [1, 1],
    [10, 1],
    [11, 2],
    [20, 2],
  ])("sends %i record(s) in %i transaction(s)", async (count, transactions) => {
    const { action, execute } = makeAction();

    expect(await action.insertAll(makeRecords(count))).toHaveLength(transactions);
    expect(execute).toHaveBeenCalledTimes(transactions);
  });

  it("sends nothing for an empty list", async () => {
    const { action, execute, getAccount } = makeAction();

    expect(await action.insertAll([])).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
    expect(getAccount).not.toHaveBeenCalled();
  });

  it("waits for each send to finish before the next one, and passes synchronous on", async () => {
    const { action, execute } = makeAction();
    let inFlight = 0;
    let mostInFlight = 0;
    execute.mockImplementation(async () => {
      mostInFlight = Math.max(mostInFlight, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return receipt(0);
    });

    await action.insertAll(makeRecords(25), true);

    expect(mostInFlight).toBe(1);
    expect(execute.mock.calls.map((call) => call[2])).toEqual([true, true, true]);
  });

  it("stops at the third of five transactions and keeps the first two receipts", async () => {
    const { action, execute } = makeAction();
    const failure = new Error("mempool full");
    execute
      .mockResolvedValueOnce(receipt(1))
      .mockResolvedValueOnce(receipt(2))
      .mockRejectedValueOnce(failure);

    const error = await action.insertAll(makeRecords(50)).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BulkInsertError);
    expect(error).toMatchObject({
      name: "BulkInsertError",
      message: "bulk insert failed at chunk 2: mempool full",
      receipts: [receipt(1), receipt(2)],
      failedChunkIndex: 2,
      cause: failure,
    });
    expect(execute).toHaveBeenCalledTimes(3);
  });
});

describe("insert_records on the wire", () => {
  let gateway: TestGateway | undefined;

  afterEach(async () => {
    await gateway?.close();
    gateway = undefined;
  });

  it("carries one call whose four arguments are arrays", async () => {
    gateway = await startTestGateway([
      {
        name: "insert_records",
        parameterNames: ["$data_provider", "$stream_id", "$event_time", "$value"],
      },
    ]);
    const wallet = new Wallet("0x" + "11".repeat(32));
    const client = new NodeTNClient({
      endpoint: gateway.url,
      signerInfo: { address: wallet.address, signer: wallet },
      chainId: "test-chain",
    });

    await client.loadPrimitiveAction().insertRecords(makeRecords(3));

    expect(gateway.payloads).toHaveLength(1);
    expect(decodeTransactionPayload(gateway.payloads[0])).toEqual({
      namespace: "main",
      action: "insert_records",
      arguments: [
        [
          [provider, provider, provider],
          [streamA, streamB, streamA],
          [1_700_000_000n, 1_699_999_999n, 1_699_999_998n],
          ["0.5", "1.5", "2.5"],
        ],
      ],
    });
  });
});
