# 架构

- `src/page.html`、`src/ledger.css`：界面结构与「青玉账本」主题。
- `src/ledger-app.js`：界面渲染、Web Locks 单写者、浏览器存档和动作协调。
- `src/ledger.js`、`src/prices.js`：轮次、草稿、正式记录、参考价和旧数据兼容。
- `src/catalog.js`、`src/lexicon.js`、`src/classify.js`：字典、人工词条和精确/唯一候选匹配。
- `src/window-capture.js`、`src/tracker-*.js`：游戏窗口共享、任务区域定位、行裁剪和短期 OCR 缓存。
- `src/recognition.js`：识别结果归属到当前玩法/轮次/环号；未明确继续更新，明确目标首判锁定。读出环号后跳过已锁定或已入账环。
- `src/ocr/worker.js`：浏览器 Worker 通过 ONNX Runtime Web 推理，裁剪的行图与色块通过 postMessage 传递，不上传。
- `src/ocr/cache-service-worker.js`：按版本缓存运行组件及物品缩略图。模型由 Worker 校验并单独缓存。
- `scripts/build_pages.py`：打包静态站点。更换模型时同步更新字符表及两者的 SHA-256，保留 CTC 的首尾标记。

只有人工确认才正式入账。账本和字典修改保存在当前站点的 localStorage 中。
