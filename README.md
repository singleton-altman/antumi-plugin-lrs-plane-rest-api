# Antumi Plane REST API 插件

按 [Antumi 插件规范](https://github.com/flyhero/antumi/blob/main/docs/PLUGINS.md) 实现的 Plane 任务来源插件。插件通过 Plane REST API 同步事项、评论和状态，并支持把状态与评论写回。

API 地址、工作区 slug 和 Token 都来自设置或环境变量。仓库不包含任何具体 Plane 部署地址，也不保存凭据。

## 功能

- 收件箱同步：按项目、处理人和状态范围筛选，最多 200 项。
- 模块筛选：填模块名称或 ID，只同步该模块里的事项。
- 指定状态：填状态名称或 ID；设置后忽略“状态范围”。
- 事项详情：标题、状态、项目、优先级、处理人、描述和最近评论。
- 评论同步：增量拉取新增评论，作者 ID 和机器人标记可用时一并返回。
- 回写：移动 Plane 状态、发表评论，并把 @提及写成 Plane 的 mention 组件。
- 兼容 Plane API v1 与 v2 的常见字段和接口路径；某个路径不存在时自动回退到另一种命名。
- 登录时验证 Token 和当前账号；也支持 `PLANE_TOKEN` 环境变量。

## 安装

需要 Antumi `0.23.0` 或更新版本。

### 从 GitHub Release 安装

在 Antumi「设置 → 插件 → 从其他位置安装」选择 **GitHub Release**，填写：

```text
singleton-altman/antumi-plugin-lrs-plane-rest-api
```

默认读取最新正式 Release 中的 ZIP。

### 本地安装

构建后选择 `dist/plugin/` 目录或 `dist/antumi-plugin-lrs-plane-rest-api-0.1.0.zip`。

## 配置

1. **Plane API 地址**：填写 API 根地址，例如 `https://tracker.example.com/api/v1`。只填 `https://tracker.example.com` 时会自动补 `/api/v1`；支持 `/api/v2` 和部署子目录。
2. **工作区 slug**：Plane URL 中的工作区段，例如 `/<slug>/projects/...` 里的 `slug`。
3. **Plane API Token**：在 Plane 的个人设置里创建，登录时填写。Token 只保存在本机，不会交给 Agent。
4. **项目**：可选，用逗号分隔项目标识（identifier），例如 `IOS, LRSTB`；留空同步全部项目。
5. **模块**：可选，填 Plane 模块名称或 ID，例如 `iOS-4.3.9`；留空同步所有模块。
6. **处理人**：默认 `@me`，只同步分配给当前账号的事项；也可以填成员 ID、显示名或邮箱，留空同步所有人。
7. **指定状态**：可选，填 Plane 状态名称或 ID，例如 `开发中`；设置后只看这个状态，并忽略“状态范围”。
8. **状态范围**：未填写“指定状态”时生效；默认只同步未完成事项，也可以选择全部。

环境变量方式：

```sh
export PLANE_TOKEN="..."
```

修改 API 地址或工作区 slug 会退出登录，避免旧 Token 被发到新地址。

## 回写

插件声明了状态回写和评论回写。状态规则按 Plane 状态名称配置，状态名称来自当前工作区，因此没有在插件里写死。

首次同步后，Antumi 的设置页会列出收件箱里实际出现的事项类型，可以按类型分别配置开始、提交验收和完成时要移动到的状态。

插件会返回当前账号、处理人、报告人、事项类型和项目，供 Antumi 判断事项是否归当前用户。Plane 没有幂等键的评论接口不会使用 `writeId` 去重。

## 已知边界

- Antumi 当前的来源 SDK 只提供同步、详情、评论和回写接口；新建事项、修改处理人、关联模块仍请在 Plane 界面完成。
- 评论里的图片保留为 Markdown 链接，不单独下载为附件。
- Plane 的成员接口在不同版本里字段不同，插件会兼容 `member_id`、内嵌 `member` 和扁平用户字段。
- 如果某个项目没有访问权限，同步会跳过该项目；全部项目都无权访问时才报权限错误。

## 开发

要求 Node.js `>=22.13`。仓库内已包含构建用的 SDK 包 `vendor/antumi-plugin-sdk-0.8.0.tgz`。

```sh
npm ci
npm run check
npm run smoke
```

`npm run check` 执行类型检查、单元测试和打包。`npm run smoke` 会启动本地 mock Plane 服务，通过真实插件进程验证登录、同步、详情、评论、状态回写和评论回写，不访问任何真实 Plane 实例。

构建产物：

```text
dist/
  plugin/
    manifest.json
    main.mjs
  antumi-plugin-lrs-plane-rest-api-0.1.0.zip
```

可用 Antumi 主仓库的验证脚本检查 ZIP：

```sh
pnpm exec tsx scripts/verify-source-plugin.ts /path/to/antumi-plugin-lrs-plane-rest-api-0.1.0.zip
```

## 发布

版本号同时写在 `package.json` 和 `manifest.json`。推送匹配 `lrs-plane-rest-api-v*` 的标签后，Release 工作流会运行检查、打包并创建正式 Release。

## License

Apache-2.0
