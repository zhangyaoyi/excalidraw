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
