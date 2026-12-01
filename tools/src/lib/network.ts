import { defineChain } from "viem";

/** qorechain-diana, the only network Bedrock's tooling talks to. */
export const DIANA = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  evmRpc: process.env.QORE_EVM_RPC?.trim() || "https://evm-testnet.qore.host",
  rest: process.env.QORE_REST_URL?.trim() || "https://api-testnet.qore.host",
  rpc: process.env.QORE_RPC_URL?.trim() || "https://rpc-testnet.qore.host",
  explorer: "https://explore.qore.network",
} as const;

export const diana = defineChain({
  id: DIANA.evmChainId,
  name: "QoreChain Testnet (diana)",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [DIANA.evmRpc] } },
});
