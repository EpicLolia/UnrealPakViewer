import { openToc } from './reader.js';

const select = (id) => globalThis.document.getElementById(id);
let generation = 0;
let active;
let first = 0;

async function ShowPage(offset) {
  const request = ++generation;
  const reader = active;
  select('prev').disabled = select('next').disabled = true;
  try {
    const rows = await reader.readPage(offset);
    if (request !== generation) return;
    const body = globalThis.document.querySelector('tbody');
    body.replaceChildren();
    for (const { id, type, offset, size } of rows) {
      const row = body.insertRow();
      for (const value of [id, type, offset, size]) row.insertCell().textContent = value;
    }
    first = offset;
    select('range').textContent = rows.length ? `${first + 1}–${first + rows.length} / ${reader.chunkCount}` : '0 / 0';
    select('prev').disabled = first === 0;
    select('next').disabled = first + rows.length === reader.chunkCount;
    select('results').hidden = false;
  } catch (error) {
    if (request !== generation) return;
    select('results').hidden = true;
    select('status').textContent = error.message;
  }
}
select('file').addEventListener('change', async (event) => {
  const request = ++generation;
  const file = event.target.files[0];
  select('results').hidden = true;
  select('status').textContent = file ? '正在读取索引…' : '等待选择文件';
  if (!file) return;
  try {
    const reader = await openToc(file);
    if (request !== generation) return;
    active = reader;
    select('status').textContent = `${file.name} · TOC v${reader.version} · ${reader.chunkCount} 个块`;
    await ShowPage(0);
  } catch (error) {
    if (request === generation) select('status').textContent = error.message;
  }
});
select('prev').onclick = () => ShowPage(Math.max(0, first - active.pageSize));
select('next').onclick = () => ShowPage(first + active.pageSize);
