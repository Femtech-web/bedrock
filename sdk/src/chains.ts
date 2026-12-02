import { defineChain, type Chain } from "viem";

/** QoreChain testnet (diana), EVM lane. */
export const diana: Chain = defineChain({
  id: 9800,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: ["https://evm-testnet.qore.host"] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: "https://explore.qore.network" } },
});

/** diana's eth_getLogs accepts at most this many blocks per request. */
export const DIANA_LOG_RANGE = 10_000n;
