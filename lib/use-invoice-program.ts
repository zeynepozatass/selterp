import { useMemo } from "react";
import { getProgramId } from "./escrow";

export function useInvoiceProgram() {
  return useMemo(() => {
    try {
      const program = getProgramId();
      return { program, configurationError: program ? "" : "Set NEXT_PUBLIC_SELTERP_PROGRAM_ID to a deployed Devnet program to use live invoices." };
    } catch {
      return { program: null, configurationError: "NEXT_PUBLIC_SELTERP_PROGRAM_ID must be a valid Solana program address." };
    }
  }, []);
}
