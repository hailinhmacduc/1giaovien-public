export type StoreErrorCode =
  | "STORE_INVALID_QUERY"
  | "STORE_INVALID_INPUT"
  | "STORE_INVALID_PUBLIC_OBJECT"
  | "STORE_UNAUTHORIZED"
  | "STORE_FORBIDDEN"
  | "STORE_ITEM_NOT_FOUND"
  | "STORE_PRO_REQUIRED"
  | "STORE_PURCHASE_REQUIRED"
  | "STORE_CONTACT_UNAVAILABLE"
  | "STORE_DOWNLOAD_NOT_SUPPORTED"
  | "STORE_DOWNLOAD_UNAVAILABLE"
  | "STORE_VERSION_NOT_AVAILABLE"
  | "STORE_UPLOAD_NOT_FOUND"
  | "STORE_UPLOAD_INVALID"
  | "STORE_PUBLISH_BLOCKED"
  | "STORE_ZIP_UNSAFE_PATH"
  | "STORE_ZIP_EXECUTABLE"
  | "STORE_ZIP_ENTRYPOINT_MISSING"
  | "STORE_INTERNAL_ERROR";

const STATUS_BY_CODE: Record<StoreErrorCode, number> = {
  STORE_INVALID_QUERY: 400,
  STORE_INVALID_INPUT: 400,
  STORE_INVALID_PUBLIC_OBJECT: 400,
  STORE_UNAUTHORIZED: 401,
  STORE_FORBIDDEN: 403,
  STORE_PRO_REQUIRED: 403,
  STORE_PURCHASE_REQUIRED: 402,
  STORE_ITEM_NOT_FOUND: 404,
  STORE_UPLOAD_NOT_FOUND: 404,
  STORE_VERSION_NOT_AVAILABLE: 404,
  STORE_DOWNLOAD_NOT_SUPPORTED: 409,
  STORE_DOWNLOAD_UNAVAILABLE: 409,
  STORE_CONTACT_UNAVAILABLE: 503,
  STORE_UPLOAD_INVALID: 422,
  STORE_PUBLISH_BLOCKED: 422,
  STORE_ZIP_UNSAFE_PATH: 422,
  STORE_ZIP_EXECUTABLE: 422,
  STORE_ZIP_ENTRYPOINT_MISSING: 422,
  STORE_INTERNAL_ERROR: 500,
};

export const STORE_UNKNOWN_ERROR_MESSAGE = "Đã xảy ra lỗi. Vui lòng thử lại sau.";

export class StoreError extends Error {
  readonly status: number;

  constructor(readonly code: StoreErrorCode, message: string = code, readonly details?: unknown) {
    super(message);
    this.name = "StoreError";
    this.status = STATUS_BY_CODE[code];
  }
}

export function toStoreError(error: unknown, fallback: StoreErrorCode = "STORE_INTERNAL_ERROR"): StoreError {
  if (error instanceof StoreError) return error;
  return new StoreError(fallback, STORE_UNKNOWN_ERROR_MESSAGE);
}

export function storeErrorResponse(error: unknown): { error: { code: StoreErrorCode; message: string } } {
  const resolved = toStoreError(error);
  return {
    error: {
      code: resolved.code,
      message: resolved.message,
    },
  };
}
