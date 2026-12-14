# 骨精灵跑环助手

公开版按名称精确匹配物品图，优先复用浏览器 HTTP 缓存。图片按需从 Cloudflare R2 加载，失败再尝试网易官网；两者都不可用或无图时显示自绘缩略图。图片服务会收到对应图片地址和访问者 IP，不发送截图或账本内容。仓库只保存公开地址及对象路径，不打包原图或凭据。

梦幻西游宠环与任务链的本地 Web 账本。可手动记账，也可用 Chrome 共享游戏窗口，由本机 OCR 预填环号、任务、物品和参考价。**不会替你操作游戏、自动入账或猜实付。**

- 宠环 100 环、任务链 300 环，可直接查看或补记任意一环。
- 识别到明确目标就锁定草稿，下一环继续识别；已入账内容不会被 OCR 修改。
- 「物品价格」由所有角色、两种玩法共用，首次启用全部留空，不导入旧价格。60／70／80 武器与装备独立设价。空白表示未知，0 表示零成本。修改价格只影响新记录和未人工指定参考价的待核草稿。
- 「历史轮次」按结束时间列出归档，可筛选玩法和实付未填齐的轮次。查看明细时不改变当前轮次，导出记录可备份整个账本。
- 支持词条编辑、历史记录和 JSON 导出。资料来源见[第三方说明](THIRD_PARTY_NOTICES.md)。

## 快速开始

推荐 Python 3.12 和桌面 Chrome（支持 Web Locks 和窗口共享）。只用手动记账时，无需安装 Python 三方库或下载模型。

```sh
python scripts/build.py
python start.py --manual
```

页面默认打开 [http://127.0.0.1:18765/](http://127.0.0.1:18765/)。若系统命令为 `python3`，请替换命令中的 `python`。Windows 也可在构建后运行 `start-windows.cmd --manual`。

### 启用本机 OCR

Windows PowerShell：

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe scripts/download_model.py
.\.venv\Scripts\python.exe scripts/build.py
.\.venv\Scripts\python.exe start.py
```

macOS/Linux 对应的虚拟环境 Python 路径为 `.venv/bin/python`。下载脚本从固定的 [RapidOCR 模型发布记录](https://github.com/RapidAI/RapidOCR/blob/main/python/rapidocr/default_models.yaml)获取并核验 ONNX 文件；服务启动时不会自行下载。也可以用 `--model /path/to/rec.onnx` 指定同一模型。其他选项见 `python start.py --help`。

在页面「开始本轮」后点击「共享游戏窗口」，选择未最小化的游戏窗口，保持右侧任务栏可见。锁定仅表示识别完成，仍可人工更正并点「核对并记录」。缩放、遮挡或界面更新可能影响 OCR；识别不准时可手动补录。

> 只在本机使用，不要将此服务直接暴露到局域网或互联网。账本保存在浏览器的当前地址下；改变地址或端口会看到不同存档。清除浏览器数据前请先从页面导出。

公开源码默认用类型 SVG 图标，不携带游戏官网图片或模型文件。已有使用权的本地图可通过 `assets/item-images.local.json` 配置，格式为 `{"物品名":{"path":"assets/items-v15/<20位小写十六进制>.png"}}`，放置相应文件并重新构建即可；不会发送外部图片请求。

## 开发与测试

开发推荐 Node.js 24；前端无 npm 运行依赖。基础测试不需要 OCR 模型：

```sh
python scripts/build.py
npm test
python -m unittest discover -s tests
```

- [架构说明](docs/ARCHITECTURE.md) · [贡献指南](CONTRIBUTING.md) · [发布检查](docs/RELEASING.md)
- [更新记录](CHANGELOG.md) · [安全报告](SECURITY.md) · [MIT 许可证](LICENSE)

### 可选：网页内 OCR

安装 `requirements.txt` 后，运行 `python scripts/build_pages.py --output <新的目标目录>` 构建浏览器推理版。脚本会准备校验过的 PP-OCRv6 模型、字符表和 ONNX Runtime Web，并把固定版本的模型下载配置写入 Worker。静态站点需要 HTTPS（本机 localhost 可测试），WASM 需以 `application/wasm` 提供。浏览器版不使用 OCR HTTP API；不同源的网页不会互相读取账本。

### GitHub Pages 公开版

本仓库通过 GitHub Actions 自动构建和发布。发布产物只有网页及经 SHA-256 校验的模型、字符表和 WASM，不包含私有截图、账本或部署备份。`main` 更新后自动部署；仓库管理员也可以手动运行 **Publish BoneFairy to GitHub Pages**。需要先在 **Settings → Pages → Source** 选择 **GitHub Actions**。

使用桌面 Chrome 打开 Pages 地址，开始一轮后点「共享游戏窗口」。首次启用需加载约 84 MiB 静态资源。约 73 MiB 的模型优先从魔搭下载，下载失败、15 秒未收到数据或校验不通过时自动改用 GitHub Pages 上的同一文件；两处都核对同一个 SHA-256。其他运行文件仍从站点加载。模型在浏览器 Worker 内执行，截图不会发送到服务器；加载或识别失败时仍可手动记账。账本仅保存在自己的浏览器中，不跨设备同步；可使用「导出记录」备份。公开站点不绑定原域名，也不使用腾讯云的 OCR 服务。

下载并校验成功的模型会按 SHA-256 保存到当前浏览器。同一浏览器的同一配置下，再打开页面会直接读取同版本缓存；更新模型或缓存缺失、损坏时才会下载。清除网站数据、使用其他浏览器配置或存储空间不足时，缓存可能不可用，不影响联网下载。

同样按文件 SHA-256 缓存 OCR Worker、ONNX Runtime 的 JS／WASM 和字符表。网页或其中一个文件更新时，其他未变动的组件仍可复用。缓存仅处理本站的版本化 OCR 组件，不拦截页面、模型镜像请求或账本操作；如果浏览器禁用 Service Worker，组件仍可联网加载。

如果启动时运行组件报错或超时，页面会显示具体阶段并绕过组件缓存自动重试一次，仍可复用已校验的模型，不需要重新共享窗口或清除网站数据。
