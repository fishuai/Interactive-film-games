# 数据模型 / Data Model

## 1. 原则

- 一个 Project 是唯一内容源。
- 编辑器、compiler、player 都读 Project。
- `layout` 只服务编辑器，不进入播放语义。
- 所有引用用稳定 `id`，不用标题/索引。
- 所有资源用 `assetId`，不存绝对本地路径。
- schema 有版本，导入先迁移。
- 派生数据不落库（如 `usedBy`）。

## 2. 目标 v2

```ts
type Project = {
  schemaVersion: 2;
  id: string;
  revision: number;
  title: string;
  subtitle?: string;
  settings: {
    entryNodeId?: string;
    resolution: string;
    fps: number;
    aspect: string;
  };
  fields: Field[];
  chapters: Chapter[];
  nodes: ProjectNode[];
  edges: Edge[];
  endings: Ending[];
  assets: Asset[];
  meta: {
    createdAt: string;
    updatedAt: string;
  };
};

type Field = {
  id: string;
  label: string;
  type: "number" | "text" | "boolean" | "enum";
  default: unknown;
  options?: string[];
};

type ProjectNode = {
  id: string;
  type: "scene" | "choice" | "ending" | "if" | "switch";
  chapterId: string;
  title: string;
  content: NodeContent;
  layout: { x: number; y: number; w?: number; h?: number };
  meta?: {
    status?: "draft" | "review" | "approved";
    owner?: string;
    note?: string;
  };
};

type NodeContent = {
  clipId?: string;
  in?: number;
  out?: number;
  lines?: Line[];
  choice?: {
    prompt?: string;
    options: ChoiceOption[];
  };
  condition?: Condition;

  // 条件通过 / Condition Gate（UI 叫 IF，但不是编程 if/else）
  gate?: {
    condition: Condition;
    next: string;                 // 满足时
    onFail?: "stop" | "fallback" | "skip";
    fallback?: string;            // onFail=fallback 时
  };

  // 条件分流 / Condition Router（UI 叫 Switch）
  router?: {
    routes: Array<{ condition: Condition; next: string; label?: string }>;
    default?: string;             // 全不满足时
  };
};

type ChoiceOption = {
  id: string;
  text: string;
  condition?: Condition;
  edgeId?: string;
};

type Edge = {
  id: string;
  from: { nodeId: string; port: string };
  to: { nodeId: string };
  label?: string;
  condition?: Condition;
};

type Condition = {
  mode: "all" | "any";
  rules: Array<{
    field: string;
    op: "==" | "!=" | ">" | ">=" | "<" | "<=" | "contains";
    value: unknown;
  }>;
};

type Ending = {
  id: string;
  nodeId: string;
  title: string;
  description?: string;
};

type Asset = {
  id: string;
  kind: "video" | "image" | "audio" | "font";
  name: string;
  mime: string;
  sha256?: string;
  duration?: number;
  width?: number;
  height?: number;
  storage: "idb" | "file" | "object" | "external";
  uri?: string;
  local?: boolean;
};
```

## 3. 从当前模型迁移

| 当前 | v2 |
|---|---|
| `variables` + `fields` | 只保留 `fields` |
| `node.next` | `edges` |
| `node.trueNext` / `falseNext` | `edges` + port `true/false` |
| `node.cases[].next` | `edges` + port `case_{id}` |
| `option.target` | `edge` |
| `option.require` | `Condition` |
| `nextCondition` | `Edge.condition` |
| `usedBy` | 删除，由 compiler 计算 |
| `clipId` + `file` | `clipId` + `Asset` |
| `schemaVersion: 1` | 迁移到 2 |

迁移函数必须：

- 幂等；
- 有 v1 fixture；
- 有 v2 snapshot；
- 失败时保留原工程，不半写。

## 4. 编译器契约

```text
compile(project) -> {
  schemaVersion,
  projectId,
  revision,
  contentHash,
  story: { nodes, menu, fields, ... }
}
```

保证：

- 相同 Project 输入 → 相同 Story 输出；
- compiler 不读 DOM / localStorage；
- compiler 不修改输入；
- 所有引用在编译前校验；
- branch 节点立即路由，不等待视频。

## 5. 存储适配器

不要继续让 UI 直接碰 localStorage。定义：

```ts
interface ProjectRepository {
  list(): ProjectSummary[];
  load(id: string): Promise<Project>;
  save(project: Project): Promise<void>;
  remove(id: string): Promise<void>;
}
```

适配器：

- `MemoryRepository`：测试/纯内存演示；
- `LocalStorageRepository`：当前本地模式；
- `FileRepository`：File System Access / Tauri；
- `CloudRepository`：未来。

## 6. 资产

- 视频不进 `project.json`；
- `Asset` 只存元数据和引用；
- 本地视频进 IndexedDB；
- 导出 zip 带 manifest；
- 大文件用对象存储 / Git LFS；
- 计算 `sha256` 后去重；
- 删除节点不删除被其他节点引用的 asset。
