export const REPO = "https://github.com/Femtech-web/bedrock";
export const EXPLORER = "https://explore.qore.network";
export const RPC = "https://evm-testnet.qore.host";
export const CHAIN_ID = 9800;
export const COMMIT = process.env.BEDROCK_COMMIT ?? "";

export const source = (path: string) => `${REPO}/${path.endsWith("/") ? "tree" : "blob"}/main/${path.replace(/\/$/, "")}`;
export const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
