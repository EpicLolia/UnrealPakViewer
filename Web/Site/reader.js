let runtime;

async function GetRuntime() {
  if (!globalThis.crossOriginIsolated) {
    throw new Error('此站点需要 HTTPS 或 localhost，并配置 COOP 和 COEP 响应头。');
  }
  runtime ??= globalThis
    .createUEModule({ locateFile: (name, prefix) => prefix + (name.endsWith('.wasm') ? 'PakViewerWeb.wasm' : name), noInitialRun: true })
    .catch((error) => {
      runtime = undefined;
      throw error;
    });
  return runtime;
}

function ReadResult(module, pointer) {
  const result = JSON.parse(module.UTF8ToString(Number(pointer)));
  if (result.error) throw new Error(result.error);
  return result;
}

// Reads only the UE header and the requested rows of the two chunk tables.
export async function openToc(file) {
  const module = await GetRuntime();
  const headerSize = module._HeaderBytes();
  if (file.size < headerSize) throw new Error('文件过短，无法读取 IoStore 包头。');
  const header = await file.slice(0, headerSize).arrayBuffer();
  module.HEAPU8.set(new Uint8Array(header), Number(module._HeaderBuffer()));
  const summary = ReadResult(module, module._ReadHeader(file.size));
  const { chunkCount, idBytes, rangeBytes, pageSize } = summary;
  const rangeStart = headerSize + chunkCount * idBytes;

  async function readPage(first = 0) {
    if (!Number.isSafeInteger(first) || first < 0 || first > chunkCount) {
      throw new RangeError('起始块超出索引范围。');
    }
    const count = Math.min(pageSize, chunkCount - first);
    const [ids, ranges] = await Promise.all([
      file.slice(headerSize + first * idBytes, headerSize + (first + count) * idBytes).arrayBuffer(),
      file.slice(rangeStart + first * rangeBytes, rangeStart + (first + count) * rangeBytes).arrayBuffer(),
    ]);
    module.HEAPU8.set(new Uint8Array(ids), Number(module._IdBuffer()));
    module.HEAPU8.set(new Uint8Array(ranges), Number(module._RangeBuffer()));
    return Array.from({ length: count }, (_, slot) => ReadResult(module, module._ReadChunk(slot)));
  }
  return { version: summary.version, chunkCount, pageSize, readPage };
}
