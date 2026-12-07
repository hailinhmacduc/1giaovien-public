export interface TextbookResourceAdmission {
  run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T>;
  abortActive(reason: Error): void;
}

/** One memory-heavy textbook PDF/OCR job may run in this worker process. */
export function createTextbookResourceAdmission(): TextbookResourceAdmission {
  let tail: Promise<void> = Promise.resolve();
  const activeControllers = new Set<AbortController>();

  return {
    async run<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const predecessor = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => { release = resolve; });
      await predecessor;
      const controller = new AbortController();
      activeControllers.add(controller);
      try {
        return await work(controller.signal);
      } finally {
        activeControllers.delete(controller);
        release();
      }
    },
    abortActive(reason: Error): void {
      for (const controller of activeControllers) controller.abort(reason);
    },
  };
}

export const textbookResourceAdmission = createTextbookResourceAdmission();
