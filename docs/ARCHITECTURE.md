# 架构

- `src/page.html`、`src/ledger.css`：界面结构与「青玉账本」主题。
- `src/ledger-app.js`：界面渲染、Web Locks 单写者、浏览器存档和动作协调。
- `src/ledger.js`、`src/prices.js`：轮次、草稿、正式记录、参考价和旧数据兼容。
- `src/catalog.js`、`src/lexicon.js`、`src/classify.js`：字典、人工词条和精确/唯一候选匹配。
- `src/window-capture.js`、`src/tracker-*.js`：游戏窗口共享、任务区域定位、行裁剪和短期 OCR 缓存。
- `src/recognition.js`：识别结果归属到当前玩法/轮次/环号；未明确继续更新，明确目标首判锁定。读出环号后跳过已锁定或已入账环。
- `start.py`、`runtime/ocr_model.py`：只监听 127.0.0.1 的 HTTP 服务与可选 CPU OCR。

构建产生一个自包含 HTML，不需前端打包器。页面通过同源 POST 请求发送任务行 PNG（不发送整窗），服务返回 OCR 文本后由浏览器判断类型、填入草稿；只有人在页面确认才正式入账。明细数据写到同源浏览器 localStorage，不写到服务端。无需 OCR 的手动模式不会加载模型。
