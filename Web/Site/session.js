// One instance owns one UE worker and its mounted Files. Terminating it also
// releases pthreads and the file URLs created in the worker.
export function createSession() {
  if (!globalThis.crossOriginIsolated) throw new Error('请通过配置了 COOP 和 COEP 的 HTTPS 或 localhost 站点打开。');
  const worker = new globalThis.Worker(new URL('./engine-worker.js', import.meta.url));
  const pending = new Map();
  let sequence = 0;
  let closed = false;
  function close(reason = '会话已关闭') {
    closed = true;
    worker.terminate();
    for (const call of pending.values()) call.reject(new Error(reason));
    pending.clear();
  }
  worker.onerror = (event) => close(event.message || '解析进程退出');
  worker.onmessage = ({ data }) => {
    const call = pending.get(data.id);
    if (!call) return;
    pending.delete(data.id);
    if (data.error) call.reject(new Error(data.error));
    else call.resolve(data.value);
  };
  function request(message) {
    if (closed) return Promise.reject(new Error('会话已关闭'));
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, request: message });
    });
  }
  return { request, close };
}
