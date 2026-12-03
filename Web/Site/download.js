export function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = globalThis.document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  globalThis.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function csv(rows) {
  if (!rows.length) return '';
  const fields = [
    'Id',
    'Name',
    'Path',
    'Offset',
    'Class',
    'Size',
    'Compressed Size',
    'Compressed Block Count',
    'Compressed Block Size',
    'SHA1',
    'IsEncrypted',
    'Dependency Count',
    'Dependent Count',
    'OwnerPak',
  ];
  const quote = (value) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
  return [fields, ...rows.map((r, i) => fields.map((f) => (f === 'Id' ? i + 1 : r[f])))]
    .map((row) => row.map(quote).join(','))
    .join('\r\n');
}

// Store the already decompressed output in a ZIP with UTF-8 filenames.
export function zip(files) {
  const parts = [],
    directory = [],
    encoder = new TextEncoder();
  let offset = 0,
    centralSize = 0;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let b = 0; b < 8; b++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
    return n >>> 0;
  });
  function record(length, fields) {
    const bytes = new Uint8Array(length),
      view = new DataView(bytes.buffer);
    for (const [pos, width, value] of fields) view[width === 4 ? 'setUint32' : 'setUint16'](pos, value, true);
    return bytes;
  }
  if (files.length > 65535) throw Error('请分批导出，ZIP 条目超过 65535。');
  for (const { path, bytes } of files) {
    const name = encoder.encode(path),
      data = new Uint8Array(bytes);
    if (name.length > 65535 || offset + data.length + 30 + name.length > 0xffffffff) throw Error('ZIP 超过 4 GiB，请分批提取。');
    let crc = 0xffffffff;
    for (const v of data) crc = (crc >>> 8) ^ crcTable[(crc ^ v) & 255];
    crc = (crc ^ 0xffffffff) >>> 0;
    parts.push(
      record(30, [
        [0, 4, 0x04034b50],
        [4, 2, 20],
        [6, 2, 2048],
        [14, 4, crc],
        [18, 4, data.length],
        [22, 4, data.length],
        [26, 2, name.length],
      ]),
      name,
      data,
    );
    directory.push(
      record(46, [
        [0, 4, 0x02014b50],
        [4, 2, 20],
        [6, 2, 20],
        [8, 2, 2048],
        [16, 4, crc],
        [20, 4, data.length],
        [24, 4, data.length],
        [28, 2, name.length],
        [42, 4, offset],
      ]),
      name,
    );
    offset += 30 + name.length + data.length;
    centralSize += 46 + name.length;
  }
  if (offset + centralSize > 0xffffffff) throw Error('ZIP 超过 4 GiB，请分批提取。');
  return new Blob(
    [
      ...parts,
      ...directory,
      record(22, [
        [0, 4, 0x06054b50],
        [8, 2, files.length],
        [10, 2, files.length],
        [12, 4, centralSize],
        [16, 4, offset],
      ]),
    ],
    { type: 'application/zip' },
  );
}
