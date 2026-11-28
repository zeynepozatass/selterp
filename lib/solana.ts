import { clusterApiUrl, type Connection } from "@solana/web3.js";

const configuredRpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim();
function validEndpoint(endpoint: string) {
  try { return ["http:", "https:"].includes(new URL(endpoint).protocol); }
  catch { return false; }
}
const invalidRpc = !!configuredRpc && !validEndpoint(configuredRpc);
export const RPC_URL = configuredRpc && !invalidRpc ? configuredRpc : clusterApiUrl("devnet");
const DEVNET_GENESIS = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";

export class DevnetMismatchError extends Error {
  constructor(message = "The configured RPC is not Solana devnet.") {
    super(message);
    this.name = "DevnetMismatchError";
  }
}

export async function assertDevnet(connection: Pick<Connection, "getGenesisHash">) {
  if (invalidRpc) throw new DevnetMismatchError("Set NEXT_PUBLIC_SOLANA_RPC_URL to a valid Devnet HTTP or HTTPS URL.");
  if ((await connection.getGenesisHash()) !== DEVNET_GENESIS) throw new DevnetMismatchError();
}
