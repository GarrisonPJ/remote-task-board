<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/screenshots/dashboard-dark.png">
    <img alt="Remote Task Board - 仪表盘" src="public/screenshots/dashboard.png" width="840">
  </picture>
</p>

<h1 align="center">Remote Task Board</h1>

<p align="center">
  <a href="./README.md">English</a> &nbsp;|&nbsp; <b>简体中文</b>
</p>

<p align="center">
  面向远程团队的全栈任务管理平台 — 现代 TypeScript 全栈工程实践示范。
</p>

<p align="center">
  <a href="https://github.com/GarrisonPJ/remote-task-board/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/GarrisonPJ/remote-task-board/actions/workflows/ci.yml/badge.svg"></a>
  <a href="#技术栈"><img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-blue"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-green"></a>
</p>

---

<p align="center">
  <a href="#界面截图"><strong>📸 界面截图</strong></a>
  &nbsp;·&nbsp;
  <a href="#系统架构"><strong>🏗️ 系统架构</strong></a>
  &nbsp;·&nbsp;
  <a href="#一键启动"><strong>⚡ 一键启动</strong></a>
  &nbsp;·&nbsp;
  <a href="#技术栈"><strong>🧱 技术栈</strong></a>
  &nbsp;·&nbsp;
  <a href="#测试策略"><strong>🧪 测试</strong></a>
</p>

---

## 工程决策

每项决策都以 ADR 记录了背景、备选方案和已知局限。

- **AI 草稿在人工确认前都不可信**：模型输出经两次 schema 校验，授权先于按用户计数的 Postgres 配额（并发下精确），用户确认前不会创建任何任务。[ADR 0007](docs/adr/0007-ai-task-drafting.md)
- **Server Components 读、Server Actions 写**：统一的读取路径与带校验的写入流水线；REST 保留为公开 API。[ADR 0006](docs/adr/0006-server-components-reads-server-actions-writes.md)
- **统一错误契约**：一个 `mapError` 将 Zod、Prisma 与领域错误映射为 REST 与 Server Actions 共用的错误码。[ADR 0006](docs/adr/0006-server-components-reads-server-actions-writes.md)
- **服务层掌握业务规则**：授权与业务逻辑集中在 `services/`，Route Handler 与 Action 只是薄适配层。[ADR 0005](docs/adr/0005-service-layer-as-single-home-of-business-logic.md)
- **租户隔离写在查询里**：以成员关系限定的 Prisma 过滤，非成员返回 404 而非 403。[ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)
- **状态变更的乐观并发控制**：条件更新与审计记录在同一事务中，竞争失败返回 409。[ADR 0003](docs/adr/0003-optimistic-concurrency-for-task-status.md)
- **自定义 Cookie + 数据库 Session 认证**：可撤销的会话，不依赖认证库。[ADR 0001](docs/adr/0001-custom-cookie-database-session-auth.md)
- **过期 Session 清理移出热路径**：在登录/注册时清理。[ADR 0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md)

---

## 界面截图

<details open>
<summary><strong>仪表盘</strong> — 工作区与项目概览，支持暗色模式</summary>
<br>
<p align="center">
  <img alt="仪表盘 - 亮色模式" src="public/screenshots/dashboard.png" width="720">
  <br><sub>亮色模式</sub>
  <br><br>
  <img alt="仪表盘 - 暗色模式" src="public/screenshots/dashboard-dark.png" width="720">
  <br><sub>暗色模式</sub>
</p>
</details>

<details>
<summary><strong>任务面板</strong> — 全文搜索、状态/优先级筛选、URL 驱动的分页</summary>
<br>
<p align="center">
  <img alt="任务面板" src="public/screenshots/tasks.png" width="720">
</p>
</details>

<details>
<summary><strong>工作区</strong> — 成员管理与角色权限控制</summary>
<br>
<p align="center">
  <img alt="工作区" src="public/screenshots/workspace.png" width="720">
</p>
</details>

<details>
<summary><strong>登录页</strong> — 基于 bcrypt 的自定义 Session 认证</summary>
<br>
<p align="center">
  <img alt="登录页" src="public/screenshots/login.png" width="480">
</p>
</details>

---

## 系统架构

```mermaid
graph TB
    subgraph Client["🖥️ 客户端"]
        RSC["Server Components<br/>(全部页面读取，URL 驱动筛选)"]
        CC["客户端组件<br/>(表单、useOptimistic)"]
    end

    subgraph API["🔌 适配层"]
        SA["Server Actions<br/>requireUser → Zod → 服务 → revalidate"]
        RH["Route Handlers（公开 REST API）<br/>requireUser → Zod → 服务"]
        DT["POST /api/ai/draft-tasks<br/>流式 AI 草稿"]
        EM["mapError<br/>共享错误契约"]
    end

    subgraph Service["⚙️ 服务层"]
        AS["Auth Service<br/>bcrypt + Session DB"]
        TS["Task Service<br/>状态机 + $transaction"]
        PS["Workspace / Project / Comment Service<br/>RBAC + 成员关系隔离"]
        AIS["AI Service<br/>授权 → 配额 → 流式输出"]
        MD["模型（DeepSeek 或 mock）"]
    end

    subgraph DB["🗄️ 数据层"]
        PG[("PostgreSQL 16<br/>9 张表 · 4 个枚举<br/>级联删除")]
        Prisma["Prisma 7<br/>关系过滤 · DTO 映射"]
    end

    RSC --> AS
    RSC --> TS
    CC --> SA
    SA --> AS
    SA --> TS
    SA --> PS
    SA -.-> EM
    RH -.-> EM
    RH --> AS
    RH --> TS
    RH --> PS
    CC --> DT
    DT --> AIS
    AIS --> TS
    AIS --> MD
    AIS --> Prisma
    TS --> Prisma
    PS --> Prisma
    AS --> Prisma
    Prisma --> PG
```

### 核心设计决策

| 决策 | 说明 |
|---|---|
| **状态机** | `TODO → IN_PROGRESS → IN_REVIEW → DONE`，支持取消与恢复路径。无效的状态转换在服务端被拒绝，每次状态变更包裹在 Prisma `$transaction` 中确保任务更新与活动日志原子写入。 |
| **数据隔离** | 多租户隔离通过 Prisma 关系过滤实现：`Task → Project → Workspace → WorkspaceMember(where userId = actorId)`。查询本身就是隔离边界，无需中间件拦截。 |
| **RBAC 权限** | 三级角色：OWNER（完全控制）、MEMBER（仅自己的任务）、VIEWER（只读）。权限函数在 `lib/constants.ts` 中统一定义，服务端与客户端共享，确保 UI 守卫一致性。 |
| **服务端读、Server Actions 写** | 页面均为直接调用服务层的 Server Components，筛选与分页由 URL 驱动。UI 写操作为 Server Actions（`requireUser` → Zod → 服务 → `revalidateApp()`）；REST Route Handlers 保留为公开 API，两者共用同一个错误映射。 |
| **自定义认证** | bcryptjs（12 轮哈希）+ httpOnly Cookie + Session 表。无 JWT，无第三方认证服务。登出即删 Session 记录，即时生效。 |

> 领域术语与范围：[`CONTEXT.md`](CONTEXT.md) · [ADR 索引](docs/adr/)

---

## 技术栈

| 层级 | 技术选型 | 理由 |
|---|---|---|
| 框架 | **Next.js 16.5** (App Router) | Server Components 负责读取；Server Actions 负责 UI 写操作；Route Handlers 作为公开 REST API |
| 语言 | **TypeScript 5** (strict) | 全 strict 模式 |
| 数据库 | **PostgreSQL 16** | 真正的关系型数据库，引用完整性、级联删除、复合唯一键 |
| ORM | **Prisma 7** | 类型安全查询，`@prisma/adapter-pg` 适配器。关联链路过滤实现数据隔离 |
| 认证 | **自定义 Session** (bcryptjs + httpOnly cookie) | Session 存 PostgreSQL，`SameSite=Lax`，`HttpOnly`，生产环境启用 `Secure` |
| UI | **Tailwind CSS v4** + **shadcn/ui** + **@base-ui/react** | CSS 变量设计令牌。完整暗色模式。尊重 `prefers-reduced-motion` |
| 客户端状态 | 无（不使用客户端缓存库） | 服务端状态在服务端读取；筛选条件在 URL 中；状态/优先级控件使用 `useOptimistic` |
| 校验 | **Zod v4** | 每个 Route Handler 与 Server Action 均做服务端输入校验。Schema 与 TypeScript 类型推导共享 |
| 测试 | **Playwright** + **Vitest** | 32 个 E2E（9 个 spec）+ 126 个单元（14 个文件）+ 113 个集成（11 个文件，真实 PostgreSQL）= 271 个测试 |
| CI | **GitHub Actions** | Postgres service container → migrate → seed → lint → typecheck → build → 单元测试（含覆盖率阈值）→ 集成测试（含覆盖率，独立 `_test` 数据库）→ Playwright E2E |
| AI（可选） | **Vercel AI SDK 7** + **DeepSeek**（可 mock） | 由自由文本流式生成 1–8 个任务草稿供用户审阅。未配置 `DEEPSEEK_API_KEY` 且未设置 `AI_PROVIDER=mock` 时自动隐藏。按用户的 Postgres 配额 |

---

## 一键启动

### 环境要求

- **Node.js** 20+ · **pnpm**（版本由 `packageManager` 字段固定；首次使用请运行 `corepack enable`）
- **Docker**（用于 PostgreSQL）或已有的 PostgreSQL 16 实例

### 一行命令启动

```bash
# 克隆项目并进入目录
git clone https://github.com/GarrisonPJ/remote-task-board.git && cd remote-task-board

# 启动 PostgreSQL
docker compose up -d

# 安装依赖、初始化数据库、启动开发服务器（Prisma 通过 prisma.config.ts 自动加载 .env，无需手动 export）
pnpm install && cp .env.example .env && pnpm prisma:generate && pnpm prisma:migrate && pnpm db:seed && pnpm dev
```

打开 [http://localhost:3000](http://localhost:3000) 使用 `alice@test.com` / `password123` 登录。

### 分步启动

```bash
pnpm install

# PostgreSQL（Docker）
docker compose up -d

# 或使用自己的 PostgreSQL — 修改 .env 中的 DATABASE_URL 即可
# （Prisma 通过 prisma.config.ts 自动加载 .env，无需手动 export）
cp .env.example .env

# 生成 Prisma Client、执行迁移、填充演示数据
pnpm prisma:generate
pnpm prisma:migrate
pnpm db:seed

# 启动开发服务器
pnpm dev
```

### AI 任务草稿（可选）

**AI 创建**对话框把自由文本转成 1–8 个任务草稿，并边生成边流式显示。你可以编辑或取消勾选草稿，确认之前不会创建任何任务；确认后所选草稿在同一事务中批量创建。接口为 `POST /api/ai/draft-tasks`，设计与取舍见 [ADR 0007](docs/adr/0007-ai-task-drafting.md)。

- **启用：** 在 `.env` 中设置 `DEEPSEEK_API_KEY`（可选 `AI_MODEL`，默认 `deepseek-chat`）。既无密钥也未启用 mock 提供方时，该功能自动隐藏。
- **无密钥（开发/e2e）：** 设置 `AI_PROVIDER=mock` 使用确定性的 mock 模型，Playwright 即以此运行。
- **配额：** 按用户计，`AI_REQUESTS_PER_HOUR`（默认 20）与 `AI_REQUESTS_PER_DAY`（默认 100）。每次被受理的请求都计数，包括失败的；超限时接口返回 `429` 并带 `Retry-After`。
- **评测：** `pnpm eval` 用 32 个代码判分的用例（9 个类别）对真实模型评测，需要 `DEEPSEEK_API_KEY`；通过率低于 `EVAL_MIN_PASS_RATE`（默认 0.85）时以退出码 1 结束。`ai-eval` GitHub 工作流（每周、手动、以及涉及 AI 路径的 PR）需要名为 `DEEPSEEK_API_KEY` 的仓库 Secret，缺失时会干净地跳过。评测框架本身在常规 CI 中以离线单元测试覆盖。

---

## 测试策略

**271 个测试**：32 个 Playwright E2E 测试（9 个 spec）基于真实 PostgreSQL 运行（AI 流程使用内置 mock 模型，无需密钥和网络），另有 126 个 Vitest 单元测试（14 个文件）和 113 个 Vitest 集成测试（11 个文件），集成测试同样运行在真实 PostgreSQL 数据库上。CI 中 Playwright 以 2 个 worker 并行运行。

```bash
pnpm test:e2e        # Playwright E2E（32 个测试，9 个 spec）
pnpm test:unit       # Vitest 单元测试（126 个测试，14 个文件）
pnpm test:coverage   # Vitest + 覆盖率报告
pnpm test:integration # 基于真实 PostgreSQL 的 Vitest 集成测试（113 个测试，11 个文件；需先执行 `docker compose up -d`）
```

| Spec 文件 | 测试数 | 覆盖内容 |
|---|---|---|
| `core-flow.spec.ts` | 6 | 注册 → 登录 → 登出 → 创建工作区/项目/任务 → 状态变更 |
| `task-status.spec.ts` | 3 | 所有合法状态转换；非法转换返回 400；取消 → 重新打开 |
| `permission.spec.ts` | 5 | MEMBER 不可删除他人任务；VIEWER 不可创建任务；OWNER 可绕过删除限制 |
| `isolation.spec.ts` | 3 | 用户 A 无法看到用户 B 的数据，即使知道 UUID |
| `api-security.spec.ts` | 6 | 未认证请求返回 401；非成员访问返回 404；输入校验（空标题、无效状态、无效邮箱） |
| `comment-flow.spec.ts` | 3 | 评论创建/列表；空内容拒绝；未认证 401 |
| `task-ui.spec.ts` | 2 | 通过 Server Actions 驱动浏览器完成任务全流程；更新无需刷新即可呈现（防范 Next 16.2 路由缓存缺陷） |
| `workspace-ui.spec.ts` | 1 | 浏览器驱动的工作区、项目与成员流程 |
| `ai-draft.spec.ts` | 3 | 使用 mock 模型的 AI 对话框：流式 → 编辑 → 取消勾选 → 创建；空选择；VIEWER 无按钮且 API 返回 403 |

### 集成测试

`integration-tests/`（113 个测试，11 个文件）直接调用 `services/` 层，访问真实 PostgreSQL，不经过 HTTP 层。

- **数据库守卫：** 测试使用专用数据库，其名称必须以 `_test` 结尾（优先取 `TEST_DATABASE_URL`，否则取 `DATABASE_URL` 并追加 `_test`）。测试套件会自动创建、迁移并清空该数据库。守卫会拒绝对名称不以 `_test` 结尾的数据库运行。
- **`services/**` 覆盖率：** 语句 93.8%、分支 90.8%、函数 92.1%、行 95.7%。CI 强制执行覆盖率阈值。

| 测试文件 | 测试数 | 覆盖内容 |
|---|---|---|
| `tenant-isolation.test.ts` | 28 | 基于成员关系的数据访问；非成员被拒绝（[ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)） |
| `rbac.test.ts` | 24 | 基于角色的权限检查（[ADR 0002](docs/adr/0002-membership-scoped-tenant-isolation-and-rbac.md)） |
| `task-concurrency.test.ts` | 4 | 确定性的状态竞争：有且仅有一个写入者成功，失败者收到 409，且恰好写入一条 ActivityLog（[ADR 0003](docs/adr/0003-optimistic-concurrency-for-task-status.md)） |
| `session-cleanup.test.ts` | 7 | 认证变更中的过期 Session 清理（[ADR 0004](docs/adr/0004-expired-session-cleanup-in-auth-mutations.md)） |
| `task-listing.test.ts` | 13 | 任务列表与筛选 |
| `comments.test.ts` | 6 | 评论服务 |
| `unique-constraint.test.ts` | 3 | 唯一约束冲突（P2002）映射为 409 |
| `ai-usage.test.ts` | 9 | AI 配额：并发下精确受理、窗口过期、按用户独立、用量收尾（[ADR 0007](docs/adr/0007-ai-task-drafting.md)） |
| `task-batch.test.ts` | 8 | 批量创建任务：授权（VIEWER 403、非成员 404）、原子回滚、1..8 上限、每个任务一条 ActivityLog |
| `ai-draft.test.ts` | 7 | AI 草稿服务（假模型）：用量 SUCCEEDED/FAILED/ABORTED、提前的提供方错误、错误输出、授权先于配额 |
| `ai-draft-route.test.ts` | 4 | `POST /api/ai/draft-tasks`：503 未配置、400/404、`429` 带 `Retry-After`、mock 流 |

```bash
docker compose up -d      # 需先启动 PostgreSQL
pnpm test:integration   # 使用 TEST_DATABASE_URL，或 DATABASE_URL + "_test"
```

CI 流水线：`Postgres service container` → `migrate` → `seed` → `lint` → `typecheck` → `build` → `单元测试 + 覆盖率阈值` → `集成测试 + 覆盖率（独立 _test 数据库）` → `Playwright E2E`

---

## 项目结构

```
remote-task-board/
├── app/
│   ├── (app)/              # 需认证页面（带侧边栏布局）
│   │   ├── dashboard/
│   │   ├── workspaces/[id]/
│   │   ├── projects/[id]/
│   │   └── tasks/
│   ├── (auth)/             # 登录、注册（无侧边栏）
│   └── api/                # Route Handlers：公开 REST API（认证 + Zod 校验）+ 流式 AI 草稿路由
├── components/
│   ├── ui/                 # shadcn/ui 基础组件
│   ├── layout/             # AppShell, Sidebar, Header
│   ├── workspace/          # WorkspaceCard, MemberList, CreateDialog
│   ├── project/            # ProjectCard, CreateDialog
│   ├── task/               # TaskList, TaskForm, TaskFilters, TaskStatusControl
│   └── comment/            # CommentList, CommentForm
├── actions/                # Server Actions（UI 写操作）
├── lib/                    # 基础设施：prisma, auth, env, constants, errors, error-mapping, action-result, ai/（模型、提示词、mock）
├── services/               # 业务逻辑：auth, workspace, project, task, comment, activity, ai, ai-usage
├── schemas/                # Zod 输入校验 Schema
├── types/                  # 领域类型（DTO）+ API 响应类型
├── prisma/                 # Schema、迁移、种子数据
├── evals/                  # AI 评测用例、判分器与运行器（`pnpm eval`）
├── integration-tests/      # 基于真实 PostgreSQL 的 Vitest 集成测试（services 层）
└── tests/                  # Playwright E2E 测试
```

---

## 功能范围说明

- ActivityLog 记录任务事件（创建、状态变更、更新、删除），非完整审计追踪
- 评论支持创建和列表展示，暂不支持编辑、删除和嵌套回复
- 面向小团队设计（5–50 人），不覆盖企业级组织层级

以上均为明确的范围取舍，非功能缺失。在生产场景中，每一项都可以作为有意义的扩展方向。

---

<p align="center">
  <sub>技术栈：TypeScript · Next.js · PostgreSQL · Prisma · Tailwind CSS · Playwright</sub>
</p>

## 许可证

[MIT](./LICENSE) © GarrisonPJ
