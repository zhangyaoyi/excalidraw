# Git 备份实施计划

**Goal:** 工作区服务在文档变更后自动把文档整理成可读的目录树，提交并推送到本机 Gitea，并在界面显示备份状态。

**Architecture:** 新增服务端模块 `backup.ts`，由 `api.ts` 的写请求成功回调触发，延迟后把数据目录映射到专用仓库并调用系统 `git` 提交推送。存储层提供备份专用的逐项读取接口。通过独立的 Compose 覆盖文件启用 Gitea 和备份目录，前端增加一行备份状态。

**Tech Stack:** Node 22+（`node:test`、`node:fs/promises`、`node:child_process`）、系统 git、Express、React、Docker Compose、Gitea。

**Spec:** [docs/superpowers/specs/2026-12-25-git-backup-design.md](../specs/2026-12-25-git-backup-design.md)

## Global Constraints

- 仓库相对路径固定为 `workspaces/<工作区名>[/<文件夹名>…]/<文档名>.excalidraw`，文件字节与 `scene.excalidraw` 完全一致；不提交 `meta.json`、回收站、`.lock`、`store.json`、`.tmp-*`。
- 给定同一组名称、ID 和父级时路径分配结果固定。名称、父级或同级冲突发生变化时路径可以变化。镜像文件的读写和清理必须限制在专用仓库的 `workspaces/` 内。
- 提交说明格式：`sync: 1 created, 2 updated, 1 deleted`（只列非零项，顺序新建、修改、删除），正文列出变动路径；作者 `Workspace Sync <workspace-sync@localhost>`。
- 写请求成功后等待 300 000 ms 再同步；失败重试间隔从 60 000 ms 起逐次翻倍，上限 900 000 ms；新改动把等待重置为 300 000 ms。
- 单条 git 命令超时 120 000 ms；git 以非交互方式运行。
- 停机时等待进行中的同步最多 30 000 ms。
- 只允许快进推送。同步失败通过备份状态和固定的日志错误代号报告，应用继续启动和保存。
- 令牌不得出现在日志、命令行参数或仓库目录内的任何文件里。
- 同步只在 `WORKSPACE_GIT_URL` 和 `WORKSPACE_GIT_TOKEN` 同时存在时启用；未启用时现有 `pnpm test:workspace` 测试不变。
- 不新增 npm 依赖。新增 DOM/浏览器 API 调用使用 `ownerWindow` / `app.ownerDocument`（见 `AGENTS.md`）。
- 新增文案只改 `packages/excalidraw/locales/en.json` 的 `workspace` 段。

### Task 1 · 安全镜像与目录归属

涉及 `workspace-server/store.ts`、`backup-mirror.ts`、`backup-repository.ts` 及对应测试。先写回归测试，再实现，并运行 `pnpm test:workspace`。

- [ ] **验证仓库归属。** 在初始化 Git、写镜像或清理前解析源目录和备份目录的真实路径，检查相等、互为祖先以及符号链接别名。结合目录身份与 Linux 挂载信息检查绑定挂载的重叠，包括容器内 `/git` 指向数据根目录或其子目录的误配置。无法确认目录隔离时报告配置错误。拒绝与数据目录重叠的配置，并拒绝以符号链接作为镜像路径组件。新仓库只可从空目录开始。初始化前用原子写入的本地标记绑定 `storeId` 和不含凭据的远端 URL，恢复时只打开根目录和标记相符的专用仓库。未标记的现有 Git 仓库和属于另一存储或远端的仓库均应报错。所有仓库操作明确指定本地备份仓库，避免 Git 向上搜索并误用项目仓库。
- [ ] **逐项读取。** 复用存储层现有的路径、元数据和场景校验，增加备份专用读取接口，按 ID 分别报告成功、已确认缺失或读取失败。场景从同一次读取中校验并保留原始字节，避免校验一个版本后复制另一个版本。保留现有列表 API 的行为。读取和镜像写入在存储写入队列之外完成，使用变更计数检查扫描过程中是否发生写入。扫描与写入重叠且清单不一致时保留镜像并重新扫描。
- [ ] **分配最终路径。** workspace、folder、doc 各自用可读名称。路径组件替换分隔符和控制字符，处理空值、点目录和 Git 保留名，按 UTF-8 字节长度限制单个组件。每层把文件和目录放在同一命名空间，对最终路径组件统一做 Unicode 规范化和大小写冲突检查。冲突时追加 ID，依次检查短 ID、完整 ID 及最终的确定性唯一后缀，包括与用户原名形成的冲突。截断时为后缀和扩展名预留字节。
- [ ] **处理部分失败。** 逐项记录读取错误。只在已确认资源删除或完整扫描确认路径变化时移除旧路径。元数据完整且可确认镜像路径归属时，保留失败文档的上一版并更新其余可读文档。可以使用本进程上一次成功提交的路径映射来确认归属。归属不明时保留受影响工作区的整个上一版，其余能独立确认路径的工作区继续提交。根清单读取失败或工作区名称归属也不明确时，放弃本轮镜像更新。部分失败显示为 `error`，并进入重试。工作区内存在重命名、路径复用或进程重启后的不完整扫描时，也执行相同的归属检查。
- [ ] **比较与写入。** 比较源和目标的字节或内容摘要，字节一致时保留目标时间戳。写入使用同目录临时文件与原子重命名。清理和写入都验证路径组件及目标类型。先处理已确认的文件与目录互换，随后按完整扫描结果清理旧路径；进程重启时清除镜像模块遗留的临时文件，再暂存允许入库的场景文件。

验收包括源目录相等、互为祖先、符号链接或绑定挂载别名，误指已有项目仓库，扫描时文档消失、非法场景、工作区列表失败、部分失败后重启，正常删除，以及同大小且源时间更旧的文件更新。用真实 Git 验证 `.git` 路径、文件名与目录名冲突、短 ID 冲突、原名自带后缀、长 Unicode 名称及改名移动后的输出。部分失败用例同时断言故障前后的场景字节和健康文档的发布结果。

### Task 2 · Git 执行与远端探测

新增 `workspace-server/backup-git.ts` 及其测试。先测试失败类别和空仓库，再实现，并运行 `pnpm test:workspace`。

- [ ] **运行 Git。** 使用 `spawn` 传递独立参数和受控环境，禁用交互、继承的 Git 配置和仓库钩子。使用独立的 Git 配置目录，禁用会改变场景字节的过滤配置，并用结构化或 NUL 分隔输出读取路径和引用。执行器返回退出码与 stdout，区分 Git 缺失、命令超时和普通非零退出。单条命令默认 120 秒，支持主动取消且等待子进程退出，避免停止后继续修改仓库。
- [ ] **传递认证。** 生产配置接受 HTTP(S) 仓库 URL，校验 URL 内无账号、密码或查询参数。认证仅通过 Git 子进程环境中的 URL 限定 HTTP 头传递。固定提交身份为 `Workspace Sync <workspace-sync@localhost>`。错误对象和日志只暴露固定错误代号，原始 stdout、stderr、URL 和认证数据不输出。测试覆盖令牌原文和完整 Basic 认证值。`file` 或本地路径仅用于临时裸仓库测试。
- [ ] **探测预建仓库。** 用带超时的 Git 协议探测，例如 `git ls-remote --symref`。命令成功且无分支时视为空仓库，发现 `refs/heads/main` 时读取对应提交 ID。存在其他分支且无 `main` 时报告分支配置错误。401/403、不可访问的 404、连接错误和超时均进入失败状态。Git 无法可靠区分某些远端错误时统一报告 `remote-unavailable`。失败时保留本地提交，首次探测成功前保持本地仓库未初始化。探测入口从可信工作目录运行。

验收包括空的真实裸仓库、已有 `main`、只有其他分支，以及模拟 HTTP 端点的拒绝认证、不可见仓库、超时和非 Git 响应。错误日志和进程参数用测试令牌验证。

### Task 3 · 同步状态机与历史恢复

新增 `workspace-server/backup.ts`、`backup.test.ts` 和 `backup.integration.test.ts`。对计时和重试使用可注入的时钟或 Node 测试计时器。恢复路径使用真实临时裸仓库。

- `BackupState` 包含 `enabled`、`state: "idle" | "pending" | "syncing" | "error"`、`lastPushAt: string | null`、`lastError: string | null`。
- `WorkspaceBackup` 提供 `markDirty()`、`snapshot()`、`syncNow()` 和 `stop()`。`syncNow()` 捕获备份失败并更新状态。生产入口只在同时配置 URL 和令牌时构造服务。

- [ ] **调度。** 启动时安排一次检查，成功写入后按 5 分钟合批。同步开始时记下当前变更计数，运行中出现的新变更安排下一轮。失败每 1 分钟起翻倍至 15 分钟，新写入按 5 分钟等待。部分失败也进入重试，健康场景推送成功后仍保留失败状态。已存在的本地提交可照常补推。停止时取消待执行计时器，运行中的操作最多等待 30 秒，逾时取消并等待子进程清理。
- [ ] **建立首次同步基线。** 验证目录归属后，只有本地仓库尚未初始化或尚未确定初始基线时，才要求先探测远端。首次初始化将本地分支和明确的远端目标设为 `main`。远端确实为空时允许本地分支尚无提交。远端已有 `main` 且本地尚无提交时，获取并以它为基线，在载入其镜像前验证树中的可写路径与条目类型。已有基线后，即使远端离线也先在本地生成提交，再探测远端并尝试发布。初始基线完整写入后再原子记录初始化完成状态。启动时结合该状态和 Git 引用识别可安全重试的初始化中断。
- [ ] **从磁盘决定是否需要提交。** 更新可安全发布的镜像，然后按实际工作树暂存，比较暂存树与 `HEAD`。创建首提交时与空树比较。根据 Git 的暂存差异生成 `sync: 1 created, 2 updated, 1 deleted`，只输出非零项，正文列出路径。即使本轮文件没有重写，也会提交上次中断时已落盘的更改。源存储仍是内容依据，完整扫描可以覆盖上次未提交的镜像修改。
- [ ] **从引用决定是否需要推送。** 每次发布前探测远端，比较本地提交与本轮确认的远端 `main`，发现本地尚未发布的提交即尝试正常推送。首次连接失败后的重试也重新探测。分支分叉时获取远端提交，创建以远端 tip 为第一父提交、当前本地 tip 为第二父提交的提交，树直接使用当前本地镜像。远端领先且已包含本地 tip 时，镜像树不同就以远端 tip 为父提交补一个镜像提交，树相同就前移本地引用。可用 `git commit-tree` 和带预期旧值的 `git update-ref` 完成。只尝试正常快进推送。远端在恢复期间再次前移时保留全部本地提交，等待下轮重试。
- [ ] **更新状态。** `lastPushAt` 记录远端确认成功推送的时间，可从备份仓库 `.git` 内的本地状态文件读取。该记录缺失时显示尚无推送时间，恢复判断继续以 Git 引用和暂存树为准。全量扫描成功且远端已包含本地提交才显示 `idle`。可读场景已部分发布时仍报告 `source-incomplete`。

真实 Git 验收须从裸仓库断言路径、场景字节和提交作者，覆盖镜像写完尚未提交、已暂存尚未提交、已经提交但尚未推送这三个中断点。另测一次离线积累多个提交后远端前移的场景，使用 `git merge-base --is-ancestor` 验证所有待发布提交以及远端新增提交均在远端 `main` 的历史中。还需覆盖空库首推、删除本地镜像后重建、无变化不重复提交、远端不可用时保留已生成的本地提交、部分扫描失败后重试和推送确认时有新保存。

- [ ] 运行 `pnpm test:workspace` 和 `pnpm test:typecheck`，记录真实 Git 用例的执行结果。

---

### Task 4: 接入 API 与服务入口

**Files:**

- Modify: `workspace-server/api.ts`（`createApp` 的 options 和 `route()`）
- Modify: `workspace-server/server.ts`（环境变量、启动、停机）
- Test: `workspace-server/api.test.ts`（新增一个用例）

**Interfaces:**

- Consumes: Task 3 的 `WorkspaceBackup`
- Produces:

  - `createApp` 新增可选 options：`onWrite?: () => void`、`backup?: { snapshot(): BackupState }`
  - `GET /api/backup` 返回 `BackupState`

- [ ] **Step 1: 写失败的测试**（在 `api.test.ts` 追加用例，沿用现有文件里的 `request` 辅助函数写法）

```ts
test("successful writes trigger backup and expose its state", async (t) => {
  let writes = 0;
  const backup = {
    snapshot: () => ({
      enabled: true,
      state: "pending",
      lastPushAt: null,
      lastError: null,
    }),
  };
  // createApp(store, { hosts, origins, onWrite: () => writes++, backup })
  // POST /workspaces → 201，writes === 1
  // GET /workspaces → 200，writes 仍为 1
  // PUT /workspaces/:ws/docs/:doc 带错误 baseRevision → 409，writes 仍为 1
  // GET /backup → 200，body 等于 snapshot()
  // 备份回调失败：写请求仍成功；错误令牌访问备份状态仍返回 401
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm test:workspace` Expected: FAIL，新用例断言 `writes` 为 0

- [ ] **Step 3: 实现**

- `api.ts`：`route()` 中，方法不是 `get` 且 action 成功后调用 `options.onWrite?.()`。回调的异常不得改变已保存请求的响应。通过现有鉴权注册 `GET /api/backup`，未启用时返回 `enabled: false` 的状态。
- `server.ts`：

  - 读取 `WORKSPACE_GIT_URL`、`WORKSPACE_GIT_TOKEN`、`WORKSPACE_GIT_USER`（默认 `workspace`）、`WORKSPACE_GIT_DIR`（默认 `resolve(DATA_DIR, "..", "git")`）。
  - URL 和令牌都存在时构造 `WorkspaceBackup`，`log` 用 `console.error`；配置或初始化失败通过 `GET /api/backup` 返回 `enabled: true` 和 `error`，并记录固定错误类别。
  - 服务开始监听后调用 `markDirty()`；接到停机信号后先停止接收新请求，同时停止备份调度。释放数据锁前等待已接受的写入和备份停止，停机时尚未推送的内容由下次启动检查。
  - 日志不输出远端地址和令牌。

- [ ] **Step 4: 运行测试与类型检查**

Run: `pnpm test:workspace && pnpm test:typecheck` Expected: 全部 PASS，`tsc` 无错误

- [ ] **Step 5: 提交**

```bash
git add workspace-server/api.ts workspace-server/server.ts workspace-server/api.test.ts
git commit -m "feat(workspace-server): trigger git backup after writes"
```

---

### Task 5: 界面备份状态

**Files:**

- Modify: `excalidraw-app/data/workspace/client.ts`（`WorkspaceClient`）
- Create: `excalidraw-app/data/workspace/client.test.ts`
- Create: `excalidraw-app/components/workspace/WorkspaceBackupStatus.tsx`
- Modify: `excalidraw-app/components/workspace/WorkspaceView.tsx:1518`（侧栏底部）和 `:1748`（首页统计区）
- Modify: `excalidraw-app/components/workspace/workspace.scss`（`.workspace-sidebar-footer` 附近）
- Modify: `packages/excalidraw/locales/en.json`（`workspace` 段）

**Interfaces:**

- Consumes: `GET /api/backup`
- Produces:

  - `type BackupStatus = { enabled: boolean; state: "idle" | "pending" | "syncing" | "error"; lastPushAt: string | null; lastError: string | null }`
  - `WorkspaceClient.backupStatus(signal?: AbortSignal): Promise<BackupStatus>`（校验字段，不合法时抛 `Error("Workspace service unavailable.")`）
  - `WorkspaceBackupStatus({ status }: { status: BackupStatus | undefined }): JSX.Element | null`

- [ ] **Step 1: 写失败的测试**（`client.test.ts`，仿照 `save.test.ts` 的结构，用假的 `ownerWindow.fetch`）

```ts
test("backupStatus accepts a valid status", async () => {
  // fetch 返回 { enabled: true, state: "idle", lastPushAt: "2026-12-25T00:00:00.000Z", lastError: null }
  assert.deepEqual(await client.backupStatus(), data);
});

test("backupStatus rejects malformed status", async () => {
  // fetch 返回 { enabled: true, state: "done" }
  await assert.rejects(client.backupStatus(), /Workspace service unavailable/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `pnpm test:app --run excalidraw-app/data/workspace/client.test.ts` Expected: FAIL，`client.backupStatus is not a function`

- [ ] **Step 3: 实现客户端与组件**

- `client.ts`：新增 `BackupStatus` 类型和 `backupStatus` 方法，复用 `WorkspaceClient.request` 的鉴权和超时。
- `WorkspaceBackupStatus.tsx`：没有状态或 `enabled` 为假时返回 `null`。`WorkspaceView` 通过已有的 `ownerWindow` 在页面可见时每 30 秒请求一次，`visibilitychange` 变为可见时立即请求，请求失败保留上一次结果。客户端或页面卸载时取消轮询和进行中的请求。文案如下。
  - `syncing` → `workspace.backupSyncing`（`Backing up…`）
  - `pending` → `workspace.backupPending`（`Backup pending`）
  - `error` → `workspace.backupFailed`（`Backup failed`）
  - `idle` 且有 `lastPushAt` → `workspace.backupAgo`（`Backed up {{time}}`），`time` 用 `WorkspaceView.tsx` 已导入的 `formatRelativeTime`
  - `idle` 且无 `lastPushAt` → `workspace.backupNone`（`No backup yet`）
- `WorkspaceView.tsx`：在 `<footer className="workspace-sidebar-footer">` 内和首页的 `workspace-hero-stats` 里各渲染 `WorkspaceBackupStatus`。在 `WorkspaceView` 共享一次轮询，由两处渲染读取同一份状态。
- `workspace.scss`：新增 `.workspace-backup-status`，沿用页脚按钮的字号和颜色变量，两种主题下都可读。
- `en.json`：在 `workspace` 段加入上述五个键。

- [ ] **Step 4: 运行测试与类型检查**

Run: `pnpm test:app --run excalidraw-app/data/workspace/client.test.ts && pnpm test:typecheck && pnpm test:other` Expected: PASS；`tsc` 无错误；prettier 无差异

- [ ] **Step 5: 提交**

```bash
git add excalidraw-app/data/workspace/client.ts excalidraw-app/data/workspace/client.test.ts excalidraw-app/components/workspace/WorkspaceBackupStatus.tsx excalidraw-app/components/workspace/WorkspaceView.tsx excalidraw-app/components/workspace/workspace.scss packages/excalidraw/locales/en.json
git commit -m "feat(workspace): show backup status in the workspace UI"
```

---

### Task 6 · 可选的 Docker 与 Compose 部署

涉及 `Dockerfile`、新增的 `docker-compose.backup.yml`、`.gitignore` 和 `workspace-server/README.md`。

- [ ] 在 `workspace` 运行镜像阶段安装 Git 及 HTTPS 所需的 CA 证书，构建期检查 `command -v git`。验证时覆盖镜像入口点，执行 `docker run --rm --entrypoint git excalidraw-workspace:backup --version`。
- [ ] 在 `docker-compose.backup.yml` 中补充 `excalidraw` 的 `WORKSPACE_GIT_*` 环境变量和 `./git:/git` 绑定挂载。设置 `WORKSPACE_GIT_DIR=/git`，并用 `create_host_path: false` 要求启用备份时显式建立目录。README 写明目录权限要与应用容器的 UID/GID 对齐。保持 `docker-compose.yml` 和兼容入口 `docker-compose.workspace.yml` 的原有服务定义。启用备份统一从主 Compose 文件叠加覆盖文件。
- [ ] 在覆盖文件中增加 `gitea`，使用经本次部署验证的普通版 Gitea 镜像并固定摘要。将 `./gitea` 挂载到普通版镜像的 `/data`，持久化配置、SQLite 和仓库。网页端口绑定到 `127.0.0.1:${GITEA_PORT:-3008}`，`ROOT_URL` 使用同一端口。Git 服务地址使用容器网络内的 `http://gitea:3000/<账号>/excalidraw.git`。初始化时在 Gitea 网页创建私有仓库并授权。提供仓库服务的配置和应用的 Git 凭据分别管理。
- [ ] 将 `/git/`、`/gitea/` 和 `/.env` 加入 `.gitignore`。README 说明 `.env` 的权限，令牌使用仓库所需的写权限。
- [ ] 在独立临时 Compose 项目中验证默认入口及兼容入口都能在不存在 `./git` 和 `./gitea` 时初始化并启动。用 `docker compose -f docker-compose.yml -f docker-compose.backup.yml config --services` 确认启用后的服务，并检查实际挂载和健康状态。

参考 [Gitea Docker 安装文档](https://docs.gitea.com/installation/install-with-docker/) 和 [Docker 绑定挂载文档](https://docs.docker.com/engine/storage/bind-mounts/#syntax)。

### Task 7 · 端到端验收与部署文档

在独立 Compose 项目和临时数据目录中使用测试场景。先用仓库已有的 `--init` 流程准备测试工作区，使用空闲的端口，确保日常实例不受影响。

- [ ] 创建 `./git` 和 `./gitea`，核对容器用户权限。叠加备份配置，只启动 Gitea。

  ```bash
  docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d gitea
  ```

- [ ] 打开 Gitea 安装向导，选择 SQLite 并完成初始化和管理员设置。创建专用备份账号，在该账号下创建私有的空仓库 `excalidraw`，并确认默认分支为 `main`。生成有仓库写权限的令牌。配置受限权限的 `.env`，包含 `WORKSPACE_GIT_URL`、`WORKSPACE_GIT_USER` 和 `WORKSPACE_GIT_TOKEN`。然后启动工作区与 Gitea。

  ```bash
  docker compose -f docker-compose.yml -f docker-compose.backup.yml up -d --build --wait
  ```

- [ ] 新建、编辑、移动和改名一个测试文档，验证远端提交与存储场景字节一致。用 Gitea 的文件历史检查改名前的提交是否可直接找到，将实际导航步骤写入 README。下载旧版场景并通过已有的导入入口建立新文档，核对内容和图片。
- [ ] 停止 Gitea 后继续保存，确认应用保存成功且备份状态报错。启动 Gitea，确认重试后的最终场景和历史。用相同绑定挂载重建 Gitea 容器，确认账号、仓库和之前的提交都保留。使用同一 Gitea 仓库和一个新建的空本地镜像目录验证重建，确认远端历史仍可访问。
- [ ] 完成 README，说明默认启动、启用备份、故障提示、恢复旧版、冲突恢复和本地镜像重建。明确 `./git` 内尚未推送的提交在丢失此目录后无法从 Gitea 找回，`./gitea` 保存已推送的历史。记录未完成的端到端步骤和原因。运行 `pnpm test:all`。

## 审阅意见与验收位置

| 审阅发现                        | 对应任务                                  |
| ------------------------------- | ----------------------------------------- |
| 镜像目录与源数据重叠            | 任务 1 的目录归属与绑定挂载检查           |
| 分叉恢复丢失本地提交            | 任务 3 的双父提交和远端可达性验证         |
| 重启遗漏已落盘镜像或未推送提交  | 任务 3 的暂存树、引用和三个中断点         |
| 单项读取错误扩大成批量假删除    | 任务 1 的逐项读取、保留规则和部分失败测试 |
| 同大小旧内容和路径冲突漏备份    | 任务 1 的字节比较和真实 Git 测试          |
| 默认启动回归及 Gitea 首装、重建 | 任务 6、7 的临时项目验收                  |
| 认证失败、空仓库与已有历史混淆  | 任务 2、3 的协议探测和首推验证            |

## 实施验收记录

- 工作区服务测试使用真实临时裸仓库，覆盖镜像目录隔离、部分读错、三种重启断点、分叉历史保留，以及推送期间收到新保存。
- 隔离 Compose 项目验证了默认及兼容入口、Gitea 28.5 私有仓库认证、自动推送、故障期间保存与自动补推、Gitea 容器重建、从现有远端历史重建本地镜像。
- Gitea 28.5 的按路径历史查询未跟随改名。已通过旧提交下载原始场景并通过工作区 API 创建副本。浏览器中的安装向导和导入按钮未进行交互验收。
- `pnpm test:all` 通过，工作区服务通过 8 项测试，应用测试通过 3346 项。
