# Workspace 宿主机存储

工作区将场景保存为标准 `.excalidraw` 文件。单台宿主机运行一个工作区实例，容器通过绑定挂载访问数据。工作区地址以 `#ws=` 开头，在同一个服务上打开即可定位到对应文档。

## Docker

在仓库根目录执行。新数据目录需要先初始化一次。

```sh
install -d -m 700 ./data
docker compose build
docker compose run --rm excalidraw --init
docker compose up -d --wait
```

访问 <http://127.0.0.1:3003>。已有数据目录可执行 `docker compose up -d --build --wait` 更新。Compose 保留数据目录作为可写挂载，容器其余文件系统以只读方式运行。默认容器用户为 UID/GID 1000，可通过 `WORKSPACE_UID` 和 `WORKSPACE_GID` 与数据目录的权限对齐。

`WORKSPACE_PORT` 可指定宿主机端口，`WORKSPACE_DATA_DIR` 可指定已有数据目录。容器端口仍为 3000。每个数据目录同时由一个工作区实例使用。

远程访问通过 HTTPS 反向代理，保留原始 Host。通过 `WORKSPACE_HOSTS` 和 `WORKSPACE_ORIGINS` 配置允许的地址，逗号分隔，并用 `WORKSPACE_TOKEN` 启用令牌验证。健康检查使用 `127.0.0.1:3000`，覆盖 Host 列表时应保留该值。反向代理的请求体上限需允许工作区的 50 MiB 文档请求。

如需独立静态镜像，可执行 `docker build --target static -t excalidraw-static .`。

## 在应用里整理文档

从工作区首页进入对应工作区。侧栏的新建菜单可以创建文件夹或导入场景。文件夹支持嵌套。文档和文件夹的菜单都提供移动功能，文件夹清空后可以删除。

文件夹层级保存在宿主机的元数据里，场景文件依旧按文档 ID 存储。升级前创建的文档会出现在原工作区的根目录。移动文档会保留已有链接。回收站中的文档如果原目录已删除，还原时会回到工作区根目录。

## 本地开发

需要 Node 22.13+、pnpm 11 及 `flock` 命令。先运行 `pnpm install --frozen-lockfile`，然后从仓库根目录初始化并启动服务。

```sh
pnpm start:server --init
pnpm start:server
```

在另一个终端启动启用工作区代理的 Vite。

```sh
VITE_APP_WORKSPACE_ENABLED=true pnpm --dir excalidraw-app exec vite
```

前端使用 <http://localhost:3001>，工作区服务监听 `127.0.0.1:3002`。可用 `DATA_DIR` 指定其他绝对路径。使用 `pnpm test:workspace` 运行存储和 API 测试。

## 备份与恢复

停止工作区服务后备份整个数据目录，包含 `store.json`、`workspaces/` 及回收站。单独复制 `scene.excalidraw` 可导入场景和图片。恢复时先将完整备份放入新目录，核对文件和权限，再替换挂载并启动。启动发现数据目录或初始化标识不可用会报错。

回收站保留 30 天。出现冲突时，可将浏览器里的修改下载或另存副本。尚未同步的草稿留在创建它的浏览器内。

### Git 备份与历史

Gitea 保存工作区文档的 Git 快照。工作区启动时检查一次，最后一次保存后约 5 分钟合批推送。期间再次保存会重新计时。侧栏和首页会显示备份状态。Gitea 断开时仍可正常保存，服务会保留已生成的本地提交并自动重试。首次重试间隔为 1 分钟。

首次部署时，创建两个独立的目录。让 `./git` 的所有者与工作区容器的 UID/GID 一致。普通版 Gitea 将配置、SQLite 数据库和仓库一起保存在 `./gitea`。

```sh
install -d -m 700 ./git ./gitea
docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d gitea
```

打开 <http://127.0.0.1:3008>，在安装向导里选择 SQLite3 并创建管理员。为备份创建专用账号，例如 `workspace`，并在该账号下创建私有的空仓库 `excalidraw`，分支使用 `main`。在账号的设置 → 应用中创建仅用于该仓库且有读写权限的令牌。用权限为 `0600` 的 `.env` 保存配置并填入自己的令牌。

```dotenv
WORKSPACE_GIT_URL=http://gitea:3000/workspace/excalidraw.git
WORKSPACE_GIT_WEB_URL=http://127.0.0.1:3008/workspace/excalidraw
WORKSPACE_GIT_USER=workspace
WORKSPACE_GIT_TOKEN=
```

全新的工作区数据目录要先按上面的 Docker 小节初始化。随后启用备份部署。

```sh
docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d --build --wait
```

网页端口可用 `GITEA_PORT` 修改。`WORKSPACE_GIT_WEB_URL` 是可选的浏览器访问地址。配置后，首页和侧栏的备份状态旁会显示「打开 Gitea」。使用反向代理时填写用户实际访问的仓库地址。直接运行工作区服务时也可设置这些变量，另用 `WORKSPACE_GIT_DIR` 指定一个位于源数据之外、仅用于本备份的空目录。

在 Gitea 中打开文档并进入历史页，选择旧提交后下载原始 `.excalidraw`，再通过工作区的「导入场景」创建新文档。Gitea 28.5 的按路径历史未跟随改名。查找改名或移动前的版本时，从仓库提交列表打开改名前的提交，按旧路径下载。分支分叉时，自动备份保留双方提交，最新快照仍使用工作区内容。

`./git` 保存本地镜像和待推送提交。`./gitea` 保存已推送历史。需要重建镜像时，先停工作区，把旧镜像目录移到其他位置，建立一个新的空目录后启动工作区。未推送过的提交只能从旧镜像取得。工作区的完整数据恢复仍使用上文介绍的宿主机数据目录备份。
