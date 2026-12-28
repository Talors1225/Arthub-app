export function throwIfAborted(signal) {
  if (signal.aborted) {
    const reason = signal.reason;
    throw reason === undefined ? new DOMException('操作已取消', 'AbortError') : reason;
  }
}
