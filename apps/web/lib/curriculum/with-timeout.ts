/** Error used when an AI request exceeds the caller's bounded wait window. */
export class OperationTimeoutError extends Error {
  constructor() {
    super("timeout");
    this.name = "OperationTimeoutError";
  }
}

/** Bound both browser and server waits without cancelling the underlying promise. */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      onTimeout?.();
      reject(new OperationTimeoutError());
    }, timeoutMs);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        globalThis.clearTimeout(timer);
        reject(error);
      },
    );
  });
}
