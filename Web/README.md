# UnrealPakViewer Web

Web 版复用桌面版的 `PakAnalyzer`。UE 5.9 在浏览器 Worker 中读取用户选择的本地文件，网页用原生 HTML 展示结果。输入文件、提取结果和密钥均在本机处理。

## 打开与分析

| 输入或操作         | 行为                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 打开或拖入文件     | 可同时选择多个传统 Pak 和 IoStore。IoStore 需要同名的 `.utoc`、`.ucas` 及所有 `_sN.ucas` 分区。有同目录的 `global.utoc`、`global.ucas` 时一并选择，以解析脚本对象。 |
| 扫描容器目录       | 从选中的目录递归查找容器，保留子目录结构。                                                                                                                          |
| 打开 Cooked 目录   | 直接浏览散文件和资产包，可加载目录中的开发注册表。                                                                                                                  |
| 单独打开一个 .utoc | 按页读取块 ID、类型、偏移和长度。读取数据或提取文件时需打开完整容器。                                                                                               |
| 密钥               | 加密容器按需输入 Base64 编码的 32 字节 AES 密钥。摘要支持主动显示本次使用的密钥。最近打开记录只保存浏览器授予的文件句柄。                                           |
| 注册表             | 支持外置 `AssetRegistry.bin` 和 `DevelopmentAssetRegistry.bin`。装载后刷新资产类型、包依赖及反向依赖。                                                              |
| 浏览               | 容器摘要、文件列表、目录树、按类统计、父目录和容器占比。可按路径搜索，多选类型和来源容器，排序、切换列、复制显示列、单列或 JSON。文件详情可在树和列表间定位。       |
| 资产详情           | 查看包头、名字表、导入表、导出表、序列化范围、对象关系及包依赖。可用信息取决于容器保存的元数据。                                                                    |
| 导出               | 选择文件，或按当前筛选和目录导出。JSON 包含总计、类型汇总及文件明细。CSV 沿用桌面版的字段顺序，支持引号和含逗号的文件名。                                           |
| 提取               | 支持进度、取消和线程数。可下载单文件或 ZIP，也可通过支持目录写入的浏览器分批写入选择的位置。写入时新建子目录，多个来源的同名条目按容器分目录保存。                  |

IoStore 的 Zen 导出块沿用桌面版的字节布局，一个 `.uexp` 包含头部和负载。与 UnrealPak 对照时，顺序拼接对应的 `.uheader` 和 `.uexp`。ZIP 下载采用 ZIP32，超过 4 GiB 或 65,535 项时使用提取到目录。单个条目仍需放入 Wasm 内存。支持文件系统句柄的浏览器可以跨刷新重新打开最近记录，其他浏览器在当前页面会话保留记录。

## 构建与静态部署

使用带 Wasm 平台的 UE 5.9 源码引擎，并将 `WASM_EMSDK_ROOT` 指向该引擎指定的 emsdk。以下命令从本目录运行。

```powershell
./Build.ps1 -EngineDir D:/UnrealEngine/Engine -OutputDir ./dist
python D:/UnrealEngine/Engine/Platforms/Wasm/Build/Tools/web/serve.py --root ./dist --bind 127.0.0.1 --port 8000
```

默认构建 Shipping，调试时可加 `-Configuration Development`。将输出目录整体部署到支持自定义响应头的静态平台，保留其文件名和相对位置。使用 HTTPS 或 localhost，以 `application/wasm` 提供 Wasm，并设置以下 HTTP 响应头以运行多线程分析器。

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

## 在其他网页中使用

从同源静态路径导入 `session.js`。每组输入创建一个会话。文件数据来自浏览器的 `File` 对象，返回的条目下标用作本次目录里的 ID。加载新注册表后使用重新返回的目录。结束时调用 `close()` 释放 Worker 和文件句柄。

```js
import { createSession } from './session.js';

const session = createSession();
try {
  const catalog = await session.request({ op: 'open', files: [...input.files] });
  if (catalog.entries.length) {
    const detail = await session.request({ op: 'detail', id: 0 });
    const report = await session.request({ op: 'export', ids: [0] });
    console.log(detail, report.Files);
  }
} finally {
  session.close();
}
```

`open` 可传 `paths` 保存每个文件在输入目录内的相对路径，`folder: true` 选择散文件目录模式。加密输入返回 `AES:<相对路径>` 时，关闭该会话，以新会话重新传入文件和对应的 `keys` 映射。注册表使用 `{ op: 'registry', file }`。只读取 TOC 时，先加载构建生成的 `PakViewerWeb.js`，再从 `reader.js` 导入 `openToc(file)` 并调用 `readPage(first)`。

## 浏览器回归

安装 Chrome 和 Python Playwright 后运行。测试使用 UnrealPak 临时创建压缩且加密的 Pak，验证错误密钥、包详情、树与列表定位、JSON、CSV，以及逐字节提取结果。提供可选的 `--paks`、`--registry` 可与 UnrealPak 对照混合容器的输出。`--encrypted-iostore` 和 `--crypto` 可验证额外的加密 IoStore 样本。

```powershell
python Tests/test_viewer.py --site ./dist --unrealpak D:/UnrealEngine/Engine/Binaries/Win64/UnrealPak.exe --asset D:/Fixtures/Example.uasset
```
