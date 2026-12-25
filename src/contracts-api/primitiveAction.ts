import {KwilSigner, NodeKwil, Utils, WebKwil, Types} from "@trufnetwork/kwil-js";
import {StreamType} from "./contractValues";
import {Action} from "./action";
import {StreamLocator} from "../types/stream";

// Use kwil-js DataType directly
const DataType = Utils.DataType;

const ErrorStreamNotPrimitive = "stream is not a primitive stream";

/** The most records the node accepts in one insert transaction. */
export const MAX_RECORDS_PER_TX = 10;

/**
 * Thrown by {@link PrimitiveAction.insertAll} when one of its transactions
 * cannot be sent or, with `synchronous`, fails in its block. The chunks before
 * it were sent and their receipts are in `receipts`. The chunks after it were
 * not sent. If `cause` is a timeout or a lost connection, the failed chunk
 * itself may still have reached the network.
 */
export class BulkInsertError extends Error {
  /** The error the failed transaction ended with. */
  declare readonly cause: unknown;
  /** Receipts of the transactions sent before the failure, in order. */
  readonly receipts: Types.GenericResponse<Types.TxReceipt>[];
  /**
   * Position of the chunk that failed, counted from 0. Its first record is
   * `inputs[failedChunkIndex * MAX_RECORDS_PER_TX]`.
   */
  readonly failedChunkIndex: number;

  constructor(receipts: Types.GenericResponse<Types.TxReceipt>[], cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(`bulk insert failed at chunk ${receipts.length}: ${reason}`, { cause });
    this.name = "BulkInsertError";
    this.receipts = receipts;
    this.failedChunkIndex = receipts.length;
  }
}

export class PrimitiveAction extends Action {
  constructor(
    kwilClient: WebKwil | NodeKwil,
    kwilSigner: KwilSigner,
  ) {
    super(kwilClient, kwilSigner);
  }

  /**
   * Insert a record into the stream
   * @param input of a single record to insert
   * @returns Transaction receipt
   */
  public async insertRecord(
      input: InsertRecordInput,
  ): Promise<Types.GenericResponse<Types.TxReceipt>> {
    return await this.executeWithActionBody({
          namespace: 'main',
          name: 'insert_record',
          inputs: [{
            $data_provider: input.stream.dataProvider.getAddress(),
            $stream_id: input.stream.streamId.getId(),
            $event_time: input.eventTime,
            $value: input.value
          }],
          types: {
            $data_provider: DataType.Text,
            $stream_id: DataType.Text,
            $event_time: DataType.Int,
            $value: DataType.Numeric(36, 18)
          }
    })
  }

  /**
   * Inserts 1 to 10 records in one transaction, for one 1 TRUF write fee.
   * The records can belong to different streams.
   * @param inputs Array of records to insert. More than 10 is an error: use {@link insertAll}
   * @param synchronous If true, waits until the transaction is in a block
   * @returns Transaction receipt
   */
  public async insertRecords(
      inputs: InsertRecordInput[],
      synchronous?: boolean,
  ): Promise<Types.GenericResponse<Types.TxReceipt>> {
    if (inputs.length === 0) {
      throw new Error("insertRecords needs at least one record");
    }
    if (inputs.length > MAX_RECORDS_PER_TX) {
      throw new Error(
        `insertRecords accepts at most ${MAX_RECORDS_PER_TX} records, got ${inputs.length}. ` +
        `Use insertAll to send one transaction per ${MAX_RECORDS_PER_TX} records.`,
      );
    }
    return await this.executeWithActionBody(insertRecordsBody(inputs), synchronous);
  }

  /**
   * Inserts any number of records, in order, in chunks of 10. Each chunk is one
   * transaction and costs 1 TRUF, so 25 records cost 3 TRUF.
   *
   * Do not send other transactions from the same wallet until the last one is in a block.
   * @param inputs Array of records to insert. An empty array sends nothing
   * @param synchronous If true, waits until each transaction is in a block before sending the next.
   * If not, a transaction can still fail in its block later: check each receipt with `client.waitForTx`
   * @returns The receipt of each transaction, in the order of the records
   * @throws BulkInsertError if a transaction cannot be sent or, with `synchronous`, fails in its block.
   * It has the receipts of the ones sent before
   */
  public async insertAll(
      inputs: InsertRecordInput[],
      synchronous?: boolean,
  ): Promise<Types.GenericResponse<Types.TxReceipt>[]> {
    const receipts: Types.GenericResponse<Types.TxReceipt>[] = [];
    if (inputs.length === 0) {
      return receipts;
    }

    // Left alone, kwil-js signs each transaction with the last confirmed nonce
    // plus one. Two transactions sent before the next block would share a
    // nonce and the node would refuse the second, so count up from one read.
    const account = await this.kwilClient.getAccount(this.kwilSigner.identifier);
    let nonce = account.data!.nonce + 1;

    for (let start = 0; start < inputs.length; start += MAX_RECORDS_PER_TX) {
      const chunk = inputs.slice(start, start + MAX_RECORDS_PER_TX);
      try {
        receipts.push(
          await this.executeWithActionBody(
            { ...insertRecordsBody(chunk), nonce: nonce++ },
            synchronous,
          ),
        );
      } catch (error) {
        throw new BulkInsertError(receipts, error);
      }
    }
    return receipts;
  }

  /**
   * Creates a PrimitiveStream from a base Stream
   * @param stream The base stream to convert
   * @returns A Promise that resolves to a PrimitiveStream instance
   */
  public static fromStream(stream: Action): PrimitiveAction {
    return new PrimitiveAction(
        stream["kwilClient"],
        stream["kwilSigner"],
    );
  }
}

/** One insert_records call: the node charges its write fee once per call. */
function insertRecordsBody(inputs: InsertRecordInput[]): Types.ActionBody {
  return {
    namespace: 'main',
    name: 'insert_records',
    inputs: [{
      $data_provider: inputs.map((input) => input.stream.dataProvider.getAddress()),
      $stream_id: inputs.map((input) => input.stream.streamId.getId()),
      $event_time: inputs.map((input) => input.eventTime),
      $value: inputs.map((input) => input.value),
    }],
    types: {
      $data_provider: DataType.TextArray,
      $stream_id: DataType.TextArray,
      $event_time: DataType.IntArray,
      $value: DataType.NumericArray(36, 18)
    }
  };
}

export interface InsertRecordInput {
  stream: StreamLocator;
  eventTime: number;
  // value is a string to support arbitrary precision
  value: string;
}
