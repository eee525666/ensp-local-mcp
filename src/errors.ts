export type ErrorCode =
  | "CONFIG_INVALID"
  | "LAB_NOT_FOUND"
  | "TOPOLOGY_NOT_FOUND"
  | "TOPOLOGY_INVALID"
  | "TOPOLOGY_TOO_LARGE"
  | "TOPOLOGY_CHANGED"
  | "TOPOLOGY_COPY_STALE"
  | "TOPOLOGY_UNSUPPORTED_ENCODING"
  | "DEVICE_NOT_FOUND"
  | "DEVICE_AMBIGUOUS"
  | "DEVICE_BUSY"
  | "DEVICE_IDENTITY_MISMATCH"
  | "PATH_OUTSIDE_LAB"
  | "CONSOLE_AUTH_REQUIRED"
  | "CONSOLE_NOT_READY"
  | "CONFIGURATION_NOT_SAFE"
  | "CONFIGURATION_SNAPSHOT_FAILED"
  | "CONFIGURATION_JOURNAL_FAILED"
  | "CONFIGURATION_SAVE_FAILED"
  | "CONFIGURATION_SAVE_VERIFY_FAILED"
  | "CHANGE_PLAN_NOT_FOUND"
  | "CHANGE_PLAN_EXPIRED"
  | "CHANGE_PLAN_CONFLICT"
  | "CHANGE_PRECONDITION_FAILED"
  | "CHANGE_ROLLBACK_FAILED"
  | "CLI_COMMAND_REJECTED"
  | "HELPER_BUSY"
  | "HELPER_UNAVAILABLE"
  | "HELPER_UNAUTHORIZED"
  | "LIFECYCLE_NOT_SAFE"
  | "ENDPOINT_DEVICE_UNSUPPORTED"
  | "ENDPOINT_WINDOW_NOT_FOUND"
  | "ENDPOINT_WINDOW_OPEN_FAILED"
  | "ENDPOINT_CONSOLE_UNSUPPORTED"
  | "ENDPOINT_GUI_UNSUPPORTED"
  | "ENDPOINT_INSPECT_FAILED"
  | "ENDPOINT_PING_FAILED"
  | "ENDPOINT_PING_TIMEOUT"
  | "ENDPOINT_IPV4_FAILED"
  | "ENDPOINT_WLAN_UNSUPPORTED"
  | "ENDPOINT_WLAN_FAILED"
  | "ENDPOINT_SERVICE_FAILED"
  | "ENDPOINT_REQUEST_FAILED"
  | "ENDPOINT_LOG_FAILED"
  | "NETWORK_ERROR"
  | "OPERATION_NOT_FOUND"
  | "VIEW_UNSUPPORTED"
  | "INVALID_ARGUMENT"
  | "INTERNAL_ERROR";

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    details: Record<string, unknown> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "AppError";
    this.code = code;
    this.details = details;
  }
}

export function asAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  const message = error instanceof Error ? error.message : String(error);
  return new AppError("INTERNAL_ERROR", message, {}, { cause: error });
}
