# 发布前检查

1. 检查 LICENSE 署名、第三方说明和目标仓库的公开范围。
2. 执行 README 的构建和测试命令。改动 OCR 时用浏览器回放脱敏样本手动复查。
3. 运行 `python scripts/package_source.py`，解压并检查源码包内容。源码包按允许清单收录，不依赖压缩整个工作目录。
4. 发布前检查 Git 暂存区，确认没有账本、模型、游戏图片、截图、主机路径、令牌、旧备份或生成物。
5. 待真实远程仓库初始化并 CI 通过，再打公开标签与 Release；无需把运行数据推到 GitHub。

## 首次推送

在 GitHub 创建一个空仓库（不要预先生成 README），解压源码包并进入解压后的项目目录。将下面的远程地址替换为自己的仓库：

```sh
git init
git add .
git diff --cached --stat
git commit -m "Initial public release"
git branch -M main
git remote add origin "https://github.com/<owner>/<repo>.git"
git push -u origin main
```

首次推送后，建议在 GitHub 启用私密漏洞报告，再检查 Actions 的 Ubuntu / Windows 构建结果。
