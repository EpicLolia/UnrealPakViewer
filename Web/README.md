# UnrealPakViewer Web

首版读取 IoStore `.utoc` 的块表。选择本地文件后，查看器按页读取块标识、类型编号、逻辑偏移和未压缩大小。可直接使用索引，数据容器 `.ucas` 无需上传。传统 `.pak` 的目录浏览尚待接入。

## 构建与运行

使用带 Wasm 平台的 UE 5.9 源码引擎，安装并激活该引擎指定的 emsdk。在 Windows PowerShell 中将 `WASM_EMSDK_ROOT` 指向 emsdk，然后从本目录运行：

```powershell
./Build.ps1 -EngineDir D:/UnrealEngine/Engine -OutputDir ./Saved/Site
python D:/UnrealEngine/Engine/Platforms/Wasm/Build/Tools/web/serve.py --root ./Saved/Site --bind 127.0.0.1 --port 8000
```

打开 http://127.0.0.1:8000/。部署时复制整个输出目录，使用 HTTPS，并设置 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`，将 `.wasm` 作为 `application/wasm` 发布。

其他网页可从同一站点加载构建生成的 `PakViewerWeb.js`，然后调用独立于 UI 的读取接口。每次返回最多一页，可按 `pageSize` 推进起始行。

```js
import { openToc } from './reader.js';
const toc = await openToc(file);
const chunks = await toc.readPage(0);
```
