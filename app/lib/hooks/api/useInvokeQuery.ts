import {
  useQuery,
  UseQueryOptions,
  UseQueryResult,
} from "@tanstack/react-query";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { invoke } from "@tauri-apps/api/core";

/** Default query options applied to all invoke-based queries */
const DEFAULT_OPTIONS = {
  staleTime: 30_000,
  refetchOnWindowFocus: false,
  retry: false,
} as const;

/**
 * Options for configuring an invoke-based query hook.
 *
 * @template TResponse - Raw response type from invoke
 * @template TData - Transformed data type (after select)
 */
export interface InvokeQueryConfig<TResponse, TData = TResponse> {
  /** The Tauri command name to invoke */
  command: string;
  /**
   * TanStack Query key.
   * Can be a static array or a function receiving the resolved address
   * (useful when the address should be part of the cache key, which it
   * almost always should be, so switching accounts invalidates the cache).
   */
  queryKey: unknown[] | ((address: string | null) => unknown[]);
  /**
   * Build the invoke params object.
   * Receives the resolved address so you can include it (as accountId,
   * address, etc.). Return `null` to skip the invoke (query will be
   * disabled). If omitted, defaults to `{ accountId: address }`.
   */
  params?: (address: string) => Record<string, unknown> | null;
  /** Additional enabled conditions beyond a present address */
  enabled?: boolean;
  /** Override or extend default query options */
  options?: Omit<
    UseQueryOptions<TResponse, Error, TData>,
    "queryKey" | "queryFn"
  >;
}

/**
 * Factory hook for Tauri invoke-based queries.
 *
 * Handles the address guard, default options, and invoke call. The address
 * is the signed-in account's substrate address from `useWalletAuth`.
 */
export function useInvokeQuery<TResponse, TData = TResponse>(
  config: InvokeQueryConfig<TResponse, TData>
): UseQueryResult<TData, Error> {
  const { polkadotAddress: address } = useWalletAuth();

  const queryKey =
    typeof config.queryKey === "function"
      ? config.queryKey(address)
      : config.queryKey;

  // A provided `params` builder owns the result, INCLUDING a `null` return,
  // which the contract says disables the query. `?? { accountId }` would have
  // coalesced that null back to the default, silently re-enabling the query —
  // so distinguish "no builder" (use the default) from "builder returned null"
  // (disable).
  const invokeParams = address
    ? config.params
      ? config.params(address)
      : { accountId: address }
    : null;

  const enabled =
    !!address && invokeParams !== null && (config.enabled ?? true);

  return useQuery<TResponse, Error, TData>({
    ...DEFAULT_OPTIONS,
    queryKey,
    queryFn: async () => {
      if (!address) {
        throw new Error("No wallet address available");
      }
      return invoke<TResponse>(config.command, invokeParams!);
    },
    enabled,
    ...config.options,
  });
}
