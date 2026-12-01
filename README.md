# 拾映 · 抖音内容库

可部署到轻量 Linux 服务器的多人内容归档工具。拾映服务器管理账号和成员；安装浏览器扩展后，用户可从自己的浏览器采集公开作品并保存到本机。

**部署交给 Hermes 时，先让它阅读 [HERMES.md](HERMES.md)。** 本目录是 `shiying-vault` 仓库根目录。站点使用 `shiying` 子域名，例如 `https://shiying.example.com`。部署时将 `example.com` 替换为自己的域名。

## 不用网站的独立扩展

[拾映直采 · 独立版](standalone-extension/README.md) 位于 `standalone-extension/`，直接在扩展弹窗中输入抖音链接、登录和下载，无需部署网站或创建拾映账号。它有独立的名称、任务数据和下载目录，可与原 `browser-extension/` 同时保留。

安装时在 Chrome / Edge 扩展管理页加载 `standalone-extension/` 文件夹。默认获取 1 个作品，每篇内容保存为一个本机 ZIP。该版本的 20 项自动化检查已通过，真实安装与平台下载验收仍需完成，见 [独立版验证记录](standalone-extension/VALIDATION.md)。

独立版安装包由 `python3 standalone-extension/scripts/package_extension.py` 单独生成，不包含在原服务端源码发行包中。

## 工作方式与功能

拾映网页部署在服务器，账号登录与成员管理仍由服务器处理。采集任务则通过用户安装的 Chrome / Edge 扩展交给当前浏览器：抖音页面使用这个浏览器已有的登录状态，媒体文件下载到本机「下载」目录，任务索引保存在扩展的 IndexedDB 中。抖音链接、页面响应、媒体文件和抖音登录凭据不会发给拾映服务器。

| 内容 | 本机保存方式 |
| --- | --- |
| 视频 | 浏览器直接下载作品视频和封面 |
| 音频 | 保存抖音页面提供的原始音频流；本机版不把视频转码为 MP3 |
| 图文 | 下载图片，并保存文案 TXT |
| 长文章 | 保存正文 Markdown、TXT 和配图 |
| 任务记录 | 存在当前浏览器配置的 IndexedDB，可重试、过滤重复作品和定位下载文件 |

- 管理员创建拾映成员账号；不同拾映账号在当前浏览器中使用独立的本地任务索引。
- 首次使用需要每位用户安装扩展、授权当前拾映站点和抖音页面，再刷新拾映。扩展不申请 Cookie 权限，也不导入或读取 Cookie。
- 采集时浏览器会打开抖音标签页；保持浏览器运行，避免操作系统休眠。拾映页面可用于查看进度；若浏览器关闭或任务被中断，任务记录会提供重试入口。
- 文件保存在使用者的浏览器下载目录。浏览器配置文件不同，任务索引也不同；服务器和其他设备不会自动同步本机文件。
- 设置页提供扩展压缩包。当前采用 Chrome / Edge 开发者模式加载，扩展还没有发布到浏览器应用商店。
- 预览使用抖音提供的原作品媒体地址，地址可能过期；本机下载文件是长期副本，可从任务详情定位到下载目录。
- 当前本机版尚未提供视频转 MP3 转码；音频选项保存平台提供的原始音频流。
- 使用者应只归档自己有权访问和保存的内容，并遵守抖音平台条款和相关著作权要求。

### 发布前说明

本次扩展架构调整尚未在真实抖音账号上端到端实测。平台接口、登录状态和页面结构可能变化；部署后需要使用自己的浏览器登录抖音，按 [HERMES.md](HERMES.md) 完成扩展安装和人工验收。

现有服务器数据卷中的旧任务媒体不会自动迁移到用户电脑，也不会自动删除。应用首次启动会清除旧的服务器端抖音连接记录及其加密密钥；如要删除历史媒体，请管理员在备份确认后单独清理 `/data/jobs`。

## Docker 启动

采集任务不在服务器运行；服务器主要承载拾映网页与账号数据库。资源需求按账号数量、反向代理和 SQLite 数据量评估。

```bash
python3 scripts/setup_env.py
docker compose up -d --build
curl --fail http://127.0.0.1:8765/healthz
```

初始化脚本会询问最终访问地址并生成 `.env`。管理员用户名为 `admin`，随机密码只保存在 `.env`。首次初始化后，修改环境变量中的密码不会覆盖已有账号；登录后可在界面修改密码。

容器端口仅绑定到服务器 `127.0.0.1`。使用现有 Nginx 或其他反向代理提供 HTTPS，参考 [Nginx 示例](deploy/nginx.conf.example)。`.env` 的 `PUBLIC_URL` 必须与浏览器实际访问的协议、域名和端口一致；当前仅支持域名根路径部署。多个网站共用服务器时，更改 `APP_PORT` 并同步代理 upstream。

应用使用 SQLite；**保持一个容器副本和一个 Uvicorn worker**，避免多实例并发写入同一数据库。用户本机浏览器负责采集并发。

## 本地开发

运行使用 **CPython 3.12**。`requirements.in` 声明直接依赖和安全下限，`requirements.txt` 固定全部依赖及 SHA-256。

```bash
python3.12 -m venv .venv
.venv/bin/python -m pip install --require-hashes --only-binary=:all: -r requirements.txt
python3 scripts/setup_env.py
set -a
. ./.env
set +a
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8765
```

浏览器打开 `.env` 中的本地 `PUBLIC_URL`，并按 [浏览器扩展说明](browser-extension/README.md) 在当前 Chrome / Edge 配置加载扩展。

用户需要在自己安装了扩展的 Chrome / Edge 配置中登录抖音并完成平台验证；服务器不启动抖音浏览器。

## 验收状态

v1.1.2 的本机 ZIP 离线回归检查及真实图文、文章 ZIP 验收已通过，真实视频 ZIP 待验收，详见 [VALIDATION.md](VALIDATION.md)。部署后请按 [HERMES.md](HERMES.md) 完成人工验收；先使用自己有权访问的短作品，并确认下载文件只出现在本机浏览器下载目录。旧版服务端采集测试不能代表当前扩展版本的验收结果。

## 数据与维护

任务索引保存在浏览器扩展的 IndexedDB；扩展会把每篇作品的正文和媒体在本机打包成一个 ZIP，下载到浏览器下载目录。删除任务只删除索引，不删除 ZIP 文件；可在内容详情定位文件并查看压缩包目录。

持久化目录 `/data` 保留拾映账号数据库以及升级前产生的历史任务记录和媒体。新任务与新文件只存在用户浏览器，不占服务器配额。账号和成员信息仍需按原方式备份；旧服务器媒体需要由管理员按需备份或清理。

`.gitignore` 与 `.dockerignore` 排除常见凭据、数据库、浏览器状态和运行目录。文件改名或已被 Git 跟踪时仍可能漏过忽略规则，发布前还应执行下方检查。服务器管理员可管理拾映账号与成员；用户本机内容不上传到服务器。

公网访问应置于 HTTPS 代理之后。服务器不需要访问抖音网络；抖音页面请求由用户浏览器发起，扩展仅在用户主动授权的拾映站点和抖音页面中运行。

项目结构：`app/` 账号后台与静态界面，`browser-extension/` 本地采集扩展，`tests/` 离线检查，`deploy/` 代理与部署配置，`scripts/` 初始化和运维检查。

## 发布保护与依赖维护

初始化自己的 Git 仓库后，在本项目根目录启用随附的提交检查：

```bash
git config core.hooksPath .githooks
chmod +x .githooks/pre-commit
python3 scripts/check_release.py --staged
```

钩子扫描整个暂存区，包括已跟踪文件和 `git add -f` 加入的文件；仅报告文件名与命中类型，不打印凭据值。默认检查覆盖常见密钥、平台令牌、登录 Cookie 和私有运行文件名，不能识别所有秘密。钩子需要每个克隆单独启用；启用前若已有 `core.hooksPath`，将本检查接入原钩子，保留原检查。发布前还要人工查看 `git diff --cached`；如凭据曾提交，删除当前文件并不能清除历史，须吊销凭据并另行清理历史。

源码检查与在线依赖公告复查（尚未在本次扩展改造后运行）：

```bash
python3 scripts/check_release.py
python3 scripts/audit_dependencies.py
```

依赖审计只向 PyPI 发送包名和版本；网络失败或存在有效公告均返回非零。它检查查询时已公布的 Python 公告，不覆盖浏览器、系统包或未知漏洞。

升级时修改 `requirements.in`，使用 uv 重新生成锁文件，更新 Dockerfile 中匹配的 Playwright 镜像版本与 digest，再安装、测试并打包：

```bash
uv pip compile requirements.in --python-version 3.12 --universal --generate-hashes --upgrade --no-header --output-file requirements.txt
```

Docker 固定浏览器基础镜像 digest；系统 FFmpeg 仍通过镜像的 Ubuntu 软件源安装。定期更新基础镜像和系统包，构建后的镜像也需要单独扫描。

## 源码交付

本目录可直接作为独立 Git 仓库。部署入口为 [HERMES.md](HERMES.md)，本机验证与服务器待验收项见 [VALIDATION.md](VALIDATION.md)。

重新生成源码包：

```bash
python3 scripts/package_source.py
```

默认在项目的上一级生成 `shiying-vault-source.zip` 和 `shiying-vault-source.zip.sha256`。脚本按文件白名单收集源码，检查常见凭证格式并拒绝符号链接。新增源码需在 `scripts/package_source.py` 登记。项目 `LICENSE`、第三方声明和依赖锁文件是打包必需文件。包内附 `SOURCE_MANIFEST.sha256`，Linux 解压后可执行 `sha256sum -c SOURCE_MANIFEST.sha256`，macOS 使用 `shasum -a 256 -c SOURCE_MANIFEST.sha256`。

## 参考

- [Playwright Python Docker](https://playwright.dev/python/docs/docker)：浏览器隔离及 Docker 沙箱配置。
- [抖音长文章结构参考](https://github.com/njausxl/douyin-image-post-ocr)：列表预览与详情正文的区别。
- 第三方配置来源及许可证见 [THIRD_PARTY.md](THIRD_PARTY.md)。

## 项目许可证

拾映的原创代码采用 **PolyForm Noncommercial 1.0.0**。你可以为个人学习等非商用目的使用、修改和分享代码。分发原版或修改版时，请附上许可全文或官方链接，并保留许可方提供的 `Required Notice:` 声明。超出许可所列用途的商业使用需另行取得权利人授权。[项目许可证全文](LICENSE) · [官方条款](https://polyformproject.org/licenses/noncommercial/1.0.0)

第三方组件分别适用其上游许可证。使用抖音平台和归档作品时，还需遵守平台条款并取得所需的内容授权。[第三方声明](THIRD_PARTY.md)
