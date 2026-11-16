import type { ErrorCode } from "./errors";

/**
 * The single response envelope for the whole API.
 * Dates are ISO strings because these are wire (JSON) types, not domain types.
 */

export type PageMeta = {
  page: number;
  limit: number;
  total: number;
};

export type SuccessEnvelope<T> = {
  success: true;
  data: T;
  requestId: string;
};

export type PaginatedEnvelope<T> = {
  success: true;
  data: T;
  meta: PageMeta;
  requestId: string;
};

export type ErrorEnvelope = {
  success: false;
  error: {
    code: ErrorCode;
    message: string;
    details?: unknown;
  };
  requestId: string;
};

export type Envelope<T> = SuccessEnvelope<T> | PaginatedEnvelope<T> | ErrorEnvelope;
