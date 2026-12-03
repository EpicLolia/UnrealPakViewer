// Store only browser-granted handles. Opening a recent item can require a new user gesture.
const database = globalThis.indexedDB
  ? new Promise((resolve) => {
      const request = globalThis.indexedDB.open('UnrealPakViewer', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('recent');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    })
  : Promise.resolve(null);

export async function loadHistory() {
  const db = await database;
  if (!db) return [];
  return new Promise((resolve) => {
    const read = db.transaction('recent').objectStore('recent').get('handles');
    read.onsuccess = () => resolve(read.result || []);
    read.onerror = () => resolve([]);
  });
}

export async function saveHistory(entries) {
  const db = await database;
  if (!db) return;
  const entriesWithHandles = entries.filter((e) => e.handles).map(({ label, folder, handles, scan }) => ({ label, folder, handles, scan }));
  const tx = db.transaction('recent', 'readwrite');
  tx.objectStore('recent').put(entriesWithHandles, 'handles');
}

export async function readHandles(handles, scan) {
  const files = [];
  async function visit(handle, parent) {
    if (handle.kind === 'file') {
      if (scan && !/\.(pak|ucas|utoc)$/i.test(handle.name)) return;
      const file = await handle.getFile();
      if (parent) Object.defineProperty(file, 'webkitRelativePath', { value: parent + '/' + file.name });
      files.push(file);
    } else {
      const prefix = parent ? parent + '/' + handle.name : handle.name;
      for await (const child of handle.values()) await visit(child, prefix);
    }
  }
  for (const handle of handles) {
    if ((await handle.requestPermission({ mode: 'read' })) !== 'granted') throw Error('需要文件读取权限。');
    await visit(handle, '');
  }
  if (!files.length) throw Error('所选位置中未找到文件。');
  return files;
}
