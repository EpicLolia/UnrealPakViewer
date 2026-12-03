/* global importScripts, createUEModule */
importScripts('./PakViewerWeb.js');

let engine;
let failure;
let serial = 0;
const pause = () => new Promise((resolve) => setTimeout(resolve, 20));
const mounted = new Map();
const encode = new TextEncoder();
const decode = new TextDecoder();
const root = '/input';

async function waitFor(path) {
  while (!engine.FS.findObject(path)) {
    if (failure) throw failure;
    await pause();
  }
}

async function initialize() {
  if (engine) return;
  engine = await createUEModule({
    locateFile: (name, prefix) => prefix + (name.endsWith('.wasm') ? 'PakViewerWeb.wasm' : name),
    noInitialRun: true,
    mainScriptUrlOrBlob: new URL('./PakViewerWeb.js', globalThis.location.href).href,
    print: () => {},
    printErr: () => {},
    onAbort: () => {
      failure = new Error('UE 解析器已中止，请重新打开容器。');
    },
    onExit: (code) => {
      failure = new Error('UE 解析器退出，代码 ' + code);
    },
  });
  for (const path of ['/work', root, '/output']) engine.FS.mkdir(path);
  engine.callMain(['-unattended', '-nopak', '-NoLogTimes']);
  await waitFor('/work/ready');
}

function mount(file, relative) {
  const parts = relative.split('/');
  if (parts.some((v) => !v || v === '.' || v === '..' || v.includes(String.fromCharCode(0)) || /[\\:]/u.test(v)))
    throw new Error('无效文件路径：' + relative);
  const path = root + '/' + parts.join('/');
  if (mounted.has(path)) throw new Error('同名输入文件：' + relative);
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    parent += '/' + part;
    if (!engine.FS.findObject(parent)) engine.FS.mkdir(parent);
  }
  const url = URL.createObjectURL(file);
  const code = engine.ccall('MountBlob', 'number', ['string', 'string', 'number'], [path, url, file.size]);
  if (code < 0) {
    URL.revokeObjectURL(url);
    throw new Error('无法挂载 ' + relative);
  }
  mounted.set(path, url);
  return path;
}

async function command(payload) {
  engine.FS.writeFile('/work/next', encode.encode(JSON.stringify(payload)));
  engine.FS.rename('/work/next', '/work/request');
  await waitFor('/work/response');
  const result = JSON.parse(decode.decode(engine.FS.readFile('/work/response')));
  engine.FS.unlink('/work/response');
  if (result.error) throw new Error(result.error);
  return result;
}

function drain(path, files) {
  for (const name of engine.FS.readdir(path)) {
    if (name === '.' || name === '..') continue;
    const child = path + '/' + name;
    if ((engine.FS.stat(child).mode & 0o170000) === 0o040000) {
      drain(child, files);
      engine.FS.rmdir(child);
    } else {
      if (files) files.push({ path: child.slice('/output/'.length), bytes: engine.FS.readFile(child).slice().buffer });
      engine.FS.unlink(child);
    }
  }
}

async function execute(request) {
  await initialize();
  if (request.op === 'open') {
    const paths = request.files.map((file, index) => mount(file, request.paths?.[index] || file.webkitRelativePath || file.name));
    const keys = [];
    const targets = [];
    if (request.folder) {
      targets.push(root + '/' + paths[0].slice(root.length + 1).split('/')[0]);
    } else {
      for (const path of paths) {
        if (/\.utoc$/i.test(path) && !mounted.has(path.slice(0, -5) + '.ucas')) throw new Error('缺少配套 .ucas：' + path);
        if (/\.pak$/i.test(path) || (/\.ucas$/i.test(path) && !/_s\d+\.ucas$/i.test(path) && !/\/global\.ucas$/i.test(path))) {
          if (/\.ucas$/i.test(path) && !mounted.has(path.slice(0, -5) + '.utoc')) throw new Error('缺少配套 .utoc：' + path);
          targets.push(path);
          keys.push(request.keys?.[path.slice(root.length + 1)] || request.key || '');
        }
      }
    }
    if (!targets.length) throw new Error('请选择 .pak，或同时选择 .utoc 与 .ucas。');
    const globalKeys = Object.fromEntries(Object.entries(request.keys || {}).filter(([path]) => /(?:^|\/)global\.ucas$/i.test(path)));
    return command({ op: 'open', folder: !!request.folder, files: targets, keys, globalKeys });
  }
  if (request.op === 'registry') {
    const path = mount(request.file, 'registry-' + ++serial + '.bin');
    return command({ op: 'registry', path });
  }
  if (request.op === 'take') {
    const files = [];
    drain('/output', files);
    return { files };
  }
  if (request.op === 'export') {
    await command(request);
    const report = JSON.parse(decode.decode(engine.FS.readFile('/work/export.json')));
    engine.FS.unlink('/work/export.json');
    return report;
  }
  if (request.op === 'extract' || request.op === 'cancel') {
    if (request.op === 'cancel') await command(request);
    drain('/output');
    return request.op === 'extract' ? command(request) : {};
  }
  return command(request);
}

let queue = Promise.resolve();
globalThis.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      const value = await execute(data.request);
      globalThis.postMessage(
        { id: data.id, value },
        (value.files || []).map((file) => file.bytes),
      );
    } catch (error) {
      globalThis.postMessage({ id: data.id, error: error.message });
    }
  });
};
