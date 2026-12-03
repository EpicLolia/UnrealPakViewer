import { loadHistory, saveHistory, readHandles } from './history.js';
import { openToc } from './reader.js';
import { createSession } from './session.js';
import { csv, download, zip } from './download.js';

const doc = globalThis.document,
  $ = (id) => doc.getElementById(id);
const columns = {
  path: '路径',
  owner: '容器',
  class: '资源类型',
  size: '原始字节',
  compressed: '压缩字节',
  offset: '偏移',
  method: '压缩方法',
  name: '文件名',
  hash: '哈希',
  blockCount: '压缩块数',
  blockSize: '块大小',
  encrypted: '加密',
  dependencies: '依赖数',
  referencers: '被依赖数',
};
const visible = new Set(['path', 'owner', 'class', 'size', 'compressed', 'offset', 'method']),
  selected = new Set();
let session,
  toc,
  catalog,
  sourceFiles = [],
  folderMode = false,
  page = 0,
  directory = '',
  sort = 'path',
  ascending = true;
let rows = [],
  focus = null,
  loading = 0,
  inspecting = 0,
  extracting = false,
  cancelled = false;
const limit = 100;
function element(tag, text) {
  const e = doc.createElement(tag);
  if (text !== undefined) e.textContent = text;
  return e;
}
function action(text, fn) {
  const b = element('button', text);
  b.onclick = () => guard(fn);
  return b;
}
async function guard(fn) {
  try {
    await fn();
  } catch (e) {
    $('status').textContent = e.message || String(e);
  }
}
function status(text) {
  $('status').textContent = text;
}
function options(id, items, all) {
  const control = $(id),
    old = control.value;
  control.replaceChildren(new globalThis.Option(all, ''));
  for (const [value, label] of items) control.add(new globalThis.Option(label, value));
  if ([...control.options].some((o) => o.value === old)) control.value = old;
}
function value(row, k) {
  return k === 'owner' ? catalog.containers[row.owner]?.name : row[k];
}
function paths(row) {
  return row.path.split('/').filter(Boolean);
}
function percent(n, d) {
  return d ? ((n * 100) / d).toFixed(1) + '%' : '0%';
}
function size(list) {
  return list.reduce((sum, r) => sum + r.compressed, 0);
}
function accepts(id, value) {
  const selected = [...$(id).selectedOptions].map((o) => o.value);
  return !selected.length || selected.includes('') || selected.includes(String(value));
}
function matches(r) {
  return accepts('owner', r.owner) && accepts('class', r.class) && r.path.toLowerCase().includes($('search').value.toLowerCase());
}
function saveCatalog(data) {
  catalog = data;
  data.entries.forEach((r, i) => {
    r.id = i;
  });
  options(
    'owner',
    data.containers.map((r, i) => [i, r.name]),
    '全部容器',
  );
  options(
    'class',
    [...new Set(data.entries.map((r) => r.class))].sort().map((c) => [c, c]),
    '全部类型',
  );
  $('summary').replaceChildren(dataTable(data.containers));
  data.containers.forEach((c, i) => {
    if (!c.hasKey) return;
    const key = element('code');
    $('summary').append(
      action(c.name + ' · 显示或隐藏密钥', async () => {
        key.textContent = key.textContent ? '' : (await session.request({ op: 'key', owner: i })).key;
      }),
      key,
    );
  });
  $('tools').hidden = false;
  $('registryLabel').hidden = false;
  $('results').hidden = false;
  render();
}
function dataTable(list) {
  if (!list?.length) return element('p', '无记录');
  const records = list.map((x) => (typeof x === 'object' ? x : { name: x }));
  const fields = [...new Set(records.flatMap(Object.keys))],
    table = element('table'),
    head = table.createTHead().insertRow(),
    body = table.createTBody();
  let key,
    asc = true;
  function fill() {
    body.replaceChildren();
    for (const record of records) {
      const row = body.insertRow();
      for (const f of fields) {
        const v = record[f],
          cell = row.insertCell();
        if (Array.isArray(v) && v.length) {
          const d = element('details');
          d.append(element('summary', String(v.length)), dataTable(v));
          cell.append(d);
        } else cell.textContent = Array.isArray(v) ? '0' : (v ?? '');
      }
    }
  }
  for (const f of fields)
    head.insertCell().append(
      action(f, () => {
        asc = key === f ? !asc : true;
        key = f;
        records.sort((a, b) => compare(a[f], b[f]) * (asc ? 1 : -1));
        fill();
      }),
    );
  fill();
  return table;
}
function compare(a, b) {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''));
}
function drawTree(filtered) {
  const sub = filtered.filter((r) => r.path.startsWith(directory)),
    dirs = new Set();
  for (const r of sub) {
    const rest = r.path.slice(directory.length);
    if (rest.includes('/')) dirs.add(rest.split('/')[0]);
  }
  $('location').textContent = directory || '/';
  $('up').disabled = !directory;
  $('folders').replaceChildren(
    ...[...dirs].sort().map((name) =>
      action(name + '/', () => {
        directory += name + '/';
        page = 0;
        render();
      }),
    ),
  );
  const all = catalog.entries.filter((r) => accepts('owner', r.owner));
  const entire = all.filter((r) => r.path.startsWith(directory)),
    total = size(entire),
    parent = directory.split('/').filter(Boolean).slice(0, -1).join('/');
  const groups = new Map();
  for (const r of entire) {
    const g = groups.get(r.class) || { 类型: r.class, 文件数: 0, 原始字节: 0, 压缩字节: 0 };
    g.文件数++;
    g.原始字节 += r.size;
    g.压缩字节 += r.compressed;
    groups.set(r.class, g);
  }
  $('usage').replaceChildren(
    element(
      'p',
      entire.length +
        ' 个文件 · 原始 ' +
        entire.reduce((n, r) => n + r.size, 0) +
        ' B · 压缩 ' +
        total +
        ' B · 占容器 ' +
        percent(total, size(all)) +
        ' · 占父目录 ' +
        percent(total, size(all.filter((r) => !parent || r.path.startsWith(parent + '/')))),
    ),
    dataTable([...groups.values()].map((g) => ({ ...g, 目录占比: percent(g.压缩字节, total) }))),
  );
  return sub.filter((r) => !r.path.slice(directory.length).includes('/'));
}
function updateSelected() {
  $('selected').textContent = selected.size + ' 项已选';
}
function render() {
  if (!catalog) return;
  const tree = $('mode').value === 'tree';
  $('treebar').hidden = !tree;
  const filtered = catalog.entries.filter(matches);
  rows = (tree ? drawTree(filtered) : filtered).sort(
    (a, b) => compare(value(a, sort), value(b, sort)) * (ascending ? 1 : -1) || a.id - b.id,
  );
  page = Math.min(page, Math.max(0, Math.floor((rows.length - 1) / limit)));
  const fields = [...visible],
    table = $('files'),
    head = table.tHead;
  head.replaceChildren();
  const tr = head.insertRow();
  tr.append(element('th', '选择'));
  for (const k of fields)
    tr.insertCell().append(
      action(columns[k] + (sort === k ? (ascending ? ' ↑' : ' ↓') : ''), () => {
        ascending = sort === k ? !ascending : true;
        sort = k;
        page = 0;
        render();
      }),
    );
  const body = table.tBodies[0];
  body.replaceChildren();
  for (const r of rows.slice(page * limit, (page + 1) * limit)) {
    const row = body.insertRow(),
      box = element('input');
    box.type = 'checkbox';
    box.checked = selected.has(r.id);
    box.setAttribute('aria-label', r.path);
    box.onchange = () => {
      if (box.checked) selected.add(r.id);
      else selected.delete(r.id);
      updateSelected();
    };
    row.insertCell().append(box);
    for (const k of fields) {
      const cell = row.insertCell();
      if (k === 'path') {
        const b = action(tree ? paths(r).at(-1) : r.path, () => inspect(r));
        b.className = 'link';
        cell.append(b);
      } else cell.textContent = value(r, k);
    }
    row.ondblclick = () => guard(() => inspect(r));
  }
  updateRange(rows.length, page * limit);
  updateSelected();
}
function updateRange(total, start) {
  $('range').textContent = total ? start + 1 + '–' + Math.min(start + limit, total) + ' / ' + total : '0 / 0';
  $('prev').disabled = start === 0;
  $('next').disabled = start + limit >= total;
}
async function showChunks() {
  const current = toc,
    start = page * limit,
    chunkRows = await current.readPage(start);
  if (toc !== current || page * limit !== start) return;
  const t = $('files');
  t.tHead.replaceChildren();
  const head = t.tHead.insertRow();
  for (const n of ['块 ID', '类型编号', '逻辑偏移（字节）', '逻辑大小（字节）']) head.append(element('th', n));
  const body = t.tBodies[0];
  body.replaceChildren();
  for (const chunk of chunkRows) {
    const row = body.insertRow();
    for (const k of ['id', 'type', 'offset', 'size']) row.insertCell().textContent = chunk[k];
  }
  updateRange(current.chunkCount, start);
  $('results').hidden = false;
}
async function inspect(r) {
  const seq = ++inspecting,
    detail = await session.request({ op: 'detail', id: r.id });
  if (seq !== inspecting) return;
  focus = r;
  $('detail').hidden = false;
  $('detailTitle').textContent = r.path;
  $('locate').textContent = $('mode').value === 'list' ? '在目录树定位' : '在列表定位';
  const base = {},
    sections = [];
  for (const [k, v] of Object.entries(detail)) {
    if (typeof v === 'object') sections.push([k, Array.isArray(v) ? v : [v]]);
    else base[k] = v;
  }
  const ownerSize = size(catalog.entries.filter((e) => e.owner === r.owner));
  base['占容器'] = percent(r.compressed, ownerSize);
  const parent = r.path.slice(0, r.path.lastIndexOf('/') + 1);
  base['占父目录'] = percent(r.compressed, size(catalog.entries.filter((e) => e.owner === r.owner && e.path.startsWith(parent))));
  const body = $('detailBody');
  body.replaceChildren(dataTable([base]));
  for (const [name, list] of sections) {
    const d = element('details');
    d.append(element('summary', name + ' (' + list.length + ')'));
    d.ontoggle = () => {
      if (d.open && d.children.length === 1) d.append(dataTable(list));
    };
    body.append(d);
  }
}
function askKey(name) {
  $('keyMessage').textContent = name + ' 需要有效的 32 字节 Base64 密钥。';
  $('key').value = '';
  $('password').returnValue = '';
  $('password').showModal();
  return new Promise((resolve) =>
    $('password').addEventListener(
      'close',
      () => {
        const key = $('key').value;
        $('key').value = '';
        resolve($('password').returnValue === 'ok' ? key : null);
      },
      { once: true },
    ),
  );
}
const history = [];
function updateHistory() {
  options(
    'recent',
    history.map((e, i) => [i, e.label]),
    '最近打开',
  );
  $('recent').value = '';
}
loadHistory().then((entries) => {
  if (!history.length) {
    history.push(...entries);
    updateHistory();
  }
});
function remember(files, folder, handles, scan) {
  const label = files[0].webkitRelativePath?.split('/')[0] || files.map((f) => f.name).join(', ');
  const match = history.findIndex((e) => e.label === label && e.folder === folder);
  if (match >= 0) history.splice(match, 1);
  history.unshift({ files: handles ? undefined : files, folder, label, handles, scan });
  history.splice(8);
  updateHistory();
  saveHistory(history).catch(() => {});
}
bind('recent', 'change', async (event) => {
  if (!event.target.value) return;
  const entry = history[Number(event.target.value)];
  return open(entry.handles ? await readHandles(entry.handles, entry.scan) : entry.files, entry.folder, entry.handles, entry.scan);
});
async function open(files, folder = false, handles = null, scan = false) {
  if (!files.length) return;
  const ticket = ++loading;
  ++inspecting;
  cancelled = true;
  session?.close();
  session = null;
  toc = null;
  catalog = null;
  focus = null;
  selected.clear();
  sourceFiles = files;
  folderMode = folder;
  page = 0;
  directory = '';
  $('owner').replaceChildren();
  $('class').replaceChildren();
  $('search').value = '';
  for (const id of ['tools', 'results', 'detail', 'registryLabel']) $(id).hidden = true;
  status('正在读取本地索引…');
  if (!folder && files.length === 1 && /\.utoc$/i.test(files[0].name)) {
    const reader = await openToc(files[0]);
    if (ticket !== loading) return;
    toc = reader;
    remember(files, folder, handles, scan);
    status(files[0].name + ' · TOC v' + reader.version + ' · ' + reader.chunkCount + ' 个块');
    await showChunks();
    return;
  }
  const keys = {};
  while (ticket === loading) {
    const active = createSession();
    session = active;
    try {
      const data = await active.request({ op: 'open', files, folder, keys, paths: files.map((f) => f.webkitRelativePath || f.name) });
      if (ticket !== loading) return;
      saveCatalog(data);
      remember(files, folder, handles, scan);
      status(data.containers.length + ' 个容器或目录 · ' + data.entries.length + ' 个文件');
      return;
    } catch (error) {
      active.close();
      if (ticket !== loading) return;
      if (!error.message.startsWith('AES:')) throw error;
      const name = error.message.slice(4);
      const key = await askKey(name);
      if (key === null) {
        status('已取消打开加密容器。');
        return;
      }
      keys[name] = key;
    }
  }
}
function chosen() {
  if (selected.size) return [...selected].map((id) => catalog.entries[id]);
  if ($('mode').value === 'tree') return catalog.entries.filter((r) => matches(r) && r.path.startsWith(directory));
  return rows;
}
async function exportReport(format) {
  const list = chosen();
  if (!list.length) throw Error('当前范围没有文件。');
  const report = await session.request({ op: 'export', ids: list.map((r) => r.id) });
  download(
    'pak-files.' + format,
    format === 'json' ? JSON.stringify(report, null, 2) : csv(report.Files || []),
    format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
  );
}
async function writeOutput(directory, path, data) {
  const parts = path.split('/').filter(Boolean);
  if (!parts.length || parts.some((p) => p === '.' || p === '..')) throw Error('无效的导出路径');
  let current = directory;
  for (const part of parts.slice(0, -1)) current = await current.getDirectoryHandle(part, { create: true });
  const file = await current.getFileHandle(parts.at(-1), { create: true });
  const stream = await file.createWritable();
  try {
    await stream.write(data);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(() => {});
    throw error;
  }
}
function* batches(items) {
  let batch = [],
    bytes = 0;
  for (const item of items) {
    if (batch.length && (batch.length >= 64 || bytes + item.size > 32 * 1024 * 1024)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += item.size;
  }
  if (batch.length) yield batch;
}
async function extract(destination = null) {
  if (extracting) return;
  const picked = [...chosen()];
  if (!picked.length) throw Error('当前范围没有文件。');
  const current = session,
    revision = loading,
    outputs = [];
  extracting = true;
  cancelled = false;
  $('cancel').hidden = false;
  $('extract').disabled = true;
  try {
    const groups = new Map();
    for (const item of picked) {
      if (!groups.has(item.owner)) groups.set(item.owner, []);
      groups.get(item.owner).push(item);
    }
    const save = async (path, bytes) => {
      if (destination) await writeOutput(destination, path, bytes);
      else outputs.push({ path, bytes });
    };
    for (const [owner, group] of groups) {
      for (const items of batches(group)) {
        if (cancelled || loading !== revision) break;
        const prefix = groups.size > 1 ? owner + '-' + catalog.containers[owner].name + '/' : '';
        if (folderMode) {
          const lookup = new Map(sourceFiles.map((f) => [f.webkitRelativePath.split('/').slice(1).join('/'), f]));
          for (const r of items) {
            if (cancelled) break;
            const f = lookup.get(r.path.replace(/^\/+/, ''));
            if (!f) throw Error('找不到本地文件 ' + r.path);
            await save(r.path, destination ? f : await f.arrayBuffer());
          }
        } else {
          const threads = Math.max(1, Math.min(8, Number($('threads').value) || 1));
          await current.request({ op: 'extract', ids: items.map((r) => r.id), threads });
          for (;;) {
            if (cancelled || revision !== loading) break;
            const p = await current.request({ op: 'progress' });
            status('正在提取 ' + catalog.containers[owner].name + ' · ' + p.done + ' / ' + items.length);
            if (p.errors) throw Error(p.errors + ' 项提取失败。');
            if (p.done >= items.length) break;
            await new Promise((resolve) => setTimeout(resolve, 60));
          }
          if (cancelled || revision !== loading) break;
          const result = await current.request({ op: 'take' });
          if (result.files.length !== items.length) throw Error('提取结果数量与选中项不一致。');
          for (const f of result.files) await save(prefix + f.path, f.bytes);
        }
      }
    }
    if (cancelled || revision !== loading) return;
    if (destination) {
      status('已提取 ' + picked.length + ' 个文件到 ' + destination.name);
      return;
    }
    if (outputs.length === 1) download(outputs[0].path.split('/').at(-1), outputs[0].bytes, 'application/octet-stream');
    else download('pak-files.zip', zip(outputs));
    status('已提取 ' + outputs.length + ' 个文件。');
  } finally {
    if (current === session) {
      await current.request({ op: 'cancel' }).catch(() => {});
    }
    extracting = false;
    $('cancel').hidden = true;
    $('extract').disabled = false;
  }
}
function bind(id, event, fn) {
  $(id).addEventListener(event, (e) => guard(() => fn(e)));
}
for (const [id, folder] of [
  ['file', false],
  ['folder', true],
  ['scan', false],
])
  bind(id, 'change', (e) => {
    const files = [...e.target.files].filter((f) => id !== 'scan' || /\.(pak|utoc|ucas)$/i.test(f.name));
    if (!files.length) throw Error('所选目录中未找到容器。');
    return open(files, folder);
  });
for (const id of ['file', 'folder', 'scan']) {
  const isFile = id === 'file';
  if (!(isFile ? globalThis.showOpenFilePicker : globalThis.showDirectoryPicker)) continue;
  $(id).addEventListener('click', (event) => {
    event.preventDefault();
    guard(async () => {
      let handles;
      try {
        handles = isFile
          ? await globalThis.showOpenFilePicker({
              multiple: true,
              types: [{ description: 'Unreal 容器', accept: { 'application/octet-stream': ['.pak', '.utoc', '.ucas'] } }],
            })
          : [await globalThis.showDirectoryPicker()];
      } catch (error) {
        if (error.name === 'AbortError') return;
        throw error;
      }
      const scan = id === 'scan';
      await open(await readHandles(handles, scan), id === 'folder', handles, scan);
    });
  });
}
doc.addEventListener('dragover', (e) => e.preventDefault());
doc.addEventListener('drop', (e) => {
  e.preventDefault();
  guard(() => open([...e.dataTransfer.files]));
});
bind('registry', 'change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const current = session,
    data = await current.request({ op: 'registry', file });
  if (current === session) {
    saveCatalog(data);
    status('已加载 ' + file.name);
  }
});
for (const id of ['mode', 'owner', 'class', 'search'])
  bind(id, id === 'search' ? 'input' : 'change', () => {
    page = 0;
    if (id === 'owner') directory = '';
    render();
  });
for (const [id, delta] of [
  ['prev', -1],
  ['next', 1],
])
  bind(id, 'click', () => {
    page += delta;
    return toc ? showChunks() : render();
  });
bind('up', 'click', () => {
  directory = directory.split('/').filter(Boolean).slice(0, -1).join('/');
  if (directory) directory += '/';
  page = 0;
  render();
});
bind('selectAll', 'click', () => {
  for (const r of $('mode').value === 'tree' ? catalog.entries.filter((r) => matches(r) && r.path.startsWith(directory)) : rows)
    selected.add(r.id);
  render();
});
bind('clear', 'click', () => {
  selected.clear();
  render();
});
bind('json', 'click', () => exportReport('json'));
bind('csv', 'click', () => exportReport('csv'));
bind('copy', 'click', async () => {
  const key = $('copyField').value;
  if (key === 'json') {
    const report = await session.request({ op: 'export', ids: chosen().map((r) => r.id) });
    await navigator.clipboard.writeText(JSON.stringify(report.Files, null, 2));
    return;
  }
  const fields = key ? [key] : [...visible];
  await navigator.clipboard.writeText(
    [fields.map((k) => columns[k]), ...chosen().map((r) => fields.map((k) => value(r, k)))].map((row) => row.join('\t')).join('\n'),
  );
  status('已复制显示列。');
});
bind('extract', 'click', () => extract());
if (globalThis.showDirectoryPicker) {
  $('toDisk').hidden = false;
  bind('toDisk', 'click', async () => {
    if (extracting) return;
    const dest = await globalThis.showDirectoryPicker({ mode: 'readwrite' });
    let unique;
    for (let n = 0; !unique; n++) {
      const name = 'UnrealPakViewer' + (n ? '-' + n : '');
      try {
        await dest.getDirectoryHandle(name);
      } catch (error) {
        if (error.name !== 'NotFoundError') throw error;
        unique = await dest.getDirectoryHandle(name, { create: true });
      }
    }
    await extract(unique);
  });
}
bind('cancel', 'click', async () => {
  cancelled = true;
  await session.request({ op: 'cancel' });
  status('已取消提取。');
});
bind('closeDetail', 'click', () => {
  $('detail').hidden = true;
});
bind('locate', 'click', () => {
  if (!focus) return;
  $('class').value = $('search').value = '';
  $('owner').value = String(focus.owner);
  $('mode').value = $('mode').value === 'list' ? 'tree' : 'list';
  directory = paths(focus).slice(0, -1).join('/');
  if (directory) directory += '/';
  render();
  page = Math.floor(Math.max(0, rows.indexOf(focus)) / limit);
  render();
  $('locate').textContent = $('mode').value === 'list' ? '在目录树定位' : '在列表定位';
});
for (const [key, label] of Object.entries(columns)) {
  const l = element('label'),
    box = element('input');
  box.type = 'checkbox';
  box.checked = visible.has(key);
  $('copyField').add(new globalThis.Option(label, key));
  box.disabled = key === 'path';
  box.onchange = () => {
    if (box.checked) visible.add(key);
    else visible.delete(key);
    render();
  };
  l.append(box, label);
  $('columns').querySelector('div').append(l);
}
bind('allColumns', 'click', () => {
  for (const key of Object.keys(columns)) visible.add(key);
  for (const input of $('columns').querySelectorAll('input')) input.checked = true;
  render();
});
globalThis.addEventListener('pagehide', () => session?.close());
