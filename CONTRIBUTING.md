# 贡献指南

欢迎提出问题或提交小范围 PR。请先阅读 [README](README.md) 和 [架构说明](docs/ARCHITECTURE.md)。对识别、记账或存档格式有较大影响的变更，建议先提交议题。

1. 使用 Python 3.11+ 与 Node.js 22+。
2. 只修改源码，不提交运行生成的 `index.html`、账本导出、截图、模型或本地配图。
3. 执行 `python scripts/build.py`、`npm test`、`python -m unittest discover -s tests`。
4. 为分类、价格或锁定行为变更添加回归样例，并在 PR 说明测试环境与结果。
5. 增加字典条目时提供原始链接，只录入必要事实字段；不要复制原站图片、文章或整页内容。

请友善、尊重其他参与者，不公开他人的个人或账号数据。
