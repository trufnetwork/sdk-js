# Complex Stream Example

## Overview

This example demonstrates the complete lifecycle of stream management in the TRUF.NETWORK SDK, including:
- Creating primitive streams
- Creating a composed stream
- Setting up stream taxonomy
- Inserting records into streams
- Reading stream data
- Removing streams

## Prerequisites

- Node.js 18+
- pnpm (recommended)
- Local TRUF.NETWORK node, or testnet or mainnet access with a funded key

## Setup

```bash
# Install dependencies (if you haven't already)
pnpm add @trufnetwork/sdk-js@latest
pnpm install

# Execute the script against a local node
pnpm start

# Or against testnet, with your own funded key
ENDPOINT=https://gateway.testnet.truf.network PRIVATE_KEY=<your key> pnpm start
```

The script exits with code 1 if any step fails.

## What This Example Does

The script performs the following steps:

1. Initialize a TRUF.NETWORK client with `PRIVATE_KEY`, or a demonstration private key if it is not set
2. Generate unique stream IDs for:
   - Two primitive streams
   - One composed stream
3. Deploy primitive streams
4. Deploy a composed stream
5. Insert records into primitive streams
6. Set up stream taxonomy for the composed stream
7. Read and display stream data:
   - Retrieve records from primitive streams
   - Describe the composed stream's taxonomy
8. Clean up by destroying all created streams

## Key Concepts Demonstrated

- Stream generation
- Stream deployment
- Record insertion
- Taxonomy creation
- Transaction waiting and confirmation
- Stream lifecycle management

## Important Notes

- **WARNING**: Without `PRIVATE_KEY`, this example uses a hardcoded private key for demonstration purposes.
- **NEVER** use hardcoded private keys in production environments.
- Always keep your private keys secure and use environment variables or secure key management in real applications.
- The example uses a local node (`http://localhost:8484`) unless `ENDPOINT` is set.
- Creating streams needs no role. Each run pays fees in TRUF: 100 TRUF per stream created (three streams), 1 TRUF per insert transaction (two inserts) and 10 TRUF per taxonomy child (two children), 322 TRUF in all. Destroying streams has no fee.

## Customization

To adapt this example to your use case:
- Set `PRIVATE_KEY` to your own private key
- Modify stream generation, record insertion, and taxonomy setup as needed
- Set `ENDPOINT` to your preferred TRUF.NETWORK node

## Troubleshooting

- Ensure you have a stable internet connection
- Verify you have sufficient funds for transaction fees (322 TRUF per run)
- Check network connectivity to the TRUF.NETWORK gateway
- Confirm local node is running if using `localhost`

## Transaction Handling

The example uses `waitForTx()` to ensure each transaction is confirmed before proceeding, demonstrating robust transaction management.

## License

Apache 2.0 