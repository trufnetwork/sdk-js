import { Wallet } from "ethers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NodeTNClient } from "./nodeClient";

/** What the node answers for a transaction that is still in its mempool. */
const pending = { status: 200, data: { tx_hash: "aa", height: -1, tx_result: null } };

const mined = (log?: string) => ({
  status: 200,
  data: { tx_hash: "aa", height: 5, tx_result: { code: log ? 1 : 0, log } },
});

/** A client whose transaction queries get the given answers, one per poll. */
function makeClient(...answers: object[]) {
  const wallet = new Wallet("0x" + "11".repeat(32));
  const client = new NodeTNClient({
    endpoint: "http://127.0.0.1:1",
    signerInfo: { address: wallet.address, signer: wallet },
    chainId: "test-chain",
  });
  const txInfoClient = vi.fn(async (_hash: string) => answers.shift() ?? pending);
  vi.spyOn(client, "getKwilClient").mockReturnValue({ txInfoClient } as never);
  return client;
}

describe("waitForTx", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits while the transaction is in the mempool, then returns its receipt", async () => {
    const result = makeClient(pending, pending, mined()).waitForTx("aa");
    await vi.advanceTimersByTimeAsync(3000);

    expect(await result).toEqual(mined().data);
  });

  it("throws when a transaction it saw in the mempool fails in its block", async () => {
    const result = makeClient(pending, mined("ERROR: no such stream")).waitForTx("aa");
    const check = expect(result).rejects.toThrow("ERROR: no such stream");
    await vi.advanceTimersByTimeAsync(2000);

    await check;
  });

  it("times out when the transaction never leaves the mempool", async () => {
    const result = makeClient().waitForTx("aa", 5000);
    const check = expect(result).rejects.toThrow("Transaction failed: Timeout");
    await vi.advanceTimersByTimeAsync(5000);

    await check;
  });
});

describe("withdraw and transfer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("name the transaction in the error when the wait times out", async () => {
    const client = makeClient();
    const sent = async () => ({ status: 200, data: { tx_hash: "aa" } });
    vi.spyOn(client, "loadAction").mockReturnValue({ bridgeTokens: sent, transfer: sent } as never);

    const checks = [
      expect(client.withdraw("eth_truf", "1", "0x0")).rejects.toThrow(
        "Bridge tokens transaction failed: Transaction failed: Timeout (transaction aa)",
      ),
      expect(client.transfer("eth_truf", "0x0", "1")).rejects.toThrow(
        "Transfer transaction failed: Transaction failed: Timeout (transaction aa)",
      ),
    ];
    await vi.advanceTimersByTimeAsync(12000);

    await Promise.all(checks);
  });
});
