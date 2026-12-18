/**
 * Test helper: a stand-in gateway over real HTTP for unit tests that send
 * transactions. It answers what kwil-js asks before a broadcast (the health
 * check, the action list, the price and the account nonce) and keeps the
 * payload of each broadcast transaction, so a test reads the bytes a real
 * client puts on the wire after its own encoding and signing. Nothing leaves
 * the machine.
 */

import http from "http";
import type { AddressInfo } from "net";

/** An action as the gateway lists it in info.actions. */
export interface TestGatewayAction {
  name: string;
  parameterNames: string[];
}

export interface TestGateway {
  url: string;
  /** Payload bytes of each broadcast transaction, in order. */
  payloads: Uint8Array[];
  close: () => Promise<void>;
}

export async function startTestGateway(
  actions: TestGatewayAction[] = [],
): Promise<TestGateway> {
  const gateway: TestGateway = {
    url: "",
    payloads: [],
    close: async () => {},
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      const body = JSON.parse(raw);
      const params = body.params || {};
      const reply = (payload: object, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, ...payload }));
      };

      switch (body.method) {
        case "user.health":
          return reply({ result: { mode: "open" } });
        case "user.query":
          return reply({
            result: {
              column_names: ["name", "namespace", "access_modifiers", "parameter_names"],
              column_types: [],
              values: actions.map((a) => [a.name, "main", ["PUBLIC"], a.parameterNames]),
            },
          });
        case "user.estimate_price":
          return reply({ result: { price: "0" } });
        case "user.account":
          return reply({ result: { id: params.id, balance: "0", nonce: 0 } });
        case "user.broadcast":
          gateway.payloads.push(new Uint8Array(Buffer.from(params.tx.body.payload, "base64")));
          return reply({ result: { tx_hash: Buffer.alloc(32, 1).toString("base64") } });
        default:
          return reply({ error: { code: -32601, message: `no method ${body.method}` } }, 404);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  gateway.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  gateway.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return gateway;
}
