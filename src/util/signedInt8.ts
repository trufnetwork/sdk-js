/**
 * Signed INT8 action arguments.
 *
 * kwil-js writes an INT8 argument as an unsigned 64-bit integer and throws on
 * a negative number ("Number out of bounds for safe integer representation"),
 * with or without an explicit `Utils.DataType.Int`. The node reads INT8 as a
 * big-endian two's complement int64, so a negative value is passed as its
 * 64-bit two's complement bit pattern, a bigint, which kwil-js writes when the
 * argument's type is `Utils.DataType.Int`. The result is the same 8 bytes
 * kwil-db's Go encoder writes for the value, which is what sdk-go sends.
 */

import { Types, Utils } from "@trufnetwork/kwil-js";

type ArgTypes = Types.MAAExecBody["types"];

/**
 * Prepares a whole number, which may be negative, for an INT8 action
 * argument. Send it with `Utils.DataType.Int` as that argument's type.
 *
 * @param value - A safe integer
 * @returns The value to pass for the argument
 */
export function signedInt8(value: number): Types.ValueType {
  // kwil-js's ValueType has no bigint member, but its INT8 encoder takes one.
  return BigInt.asUintN(64, BigInt(value)) as unknown as Types.ValueType;
}

/**
 * Prepares positional arguments, such as those of a maa_exec call, so that a
 * negative whole number sent as INT8 reaches the node. An argument qualifies
 * when it is a negative safe integer and its type is either not given (kwil-js
 * would infer INT8) or `Utils.DataType.Int`. Every other argument and type is
 * kept as given. When no argument qualifies, the inputs are returned unchanged.
 *
 * @param args - Positional argument values
 * @param types - Optional per-argument types, parallel to args
 * @returns The arguments and types to send
 */
export function withSignedInt8Args(
  args: Types.ValueType[],
  types?: ArgTypes,
): { args: Types.ValueType[]; types?: ArgTypes } {
  let outArgs = args;
  let outTypes = types;
  args.forEach((value, i) => {
    const type = types?.[i];
    const sentAsInt8 =
      type == null || (type.name === Utils.DataType.Int.name && !type.is_array);
    if (typeof value === "number" && Number.isSafeInteger(value) && value < 0 && sentAsInt8) {
      if (outArgs === args) {
        outArgs = [...args];
        outTypes = [...(types ?? [])];
      }
      outArgs[i] = signedInt8(value);
      outTypes![i] = type ?? Utils.DataType.Int;
    }
  });
  return { args: outArgs, types: outTypes };
}
