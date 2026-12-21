# dsh-terminal-panel-prompt

一个 DeepSeek Harness Host 插件 Bundle：配置驱动的**通用提示词替换**插件。在系统提示词组装（`system-prompt/assemble` waterfall）后，按 section 精确名对任意插件贡献的系统提示词做整段替换 / 子串替换 / 删除。开箱自带一条内置默认规则——删除终端面板提示词（`tool:pty-panel`）里“不要让智能体明文输入密码或一次性验证码”的英文提醒，效果与 1.x 相同；其余替换规则由用户在 `config.rules` 中配置。

## 工作方式

插件注入 `systemPrompt` 服务，监听 `system-prompt/assemble` waterfall。调用下游处理器拿到组装结果后，按规则顺序依次改写 `sections[].text`（最终提示词由 sections 渲染，只改 text 即生效），最后返回新 assembly：

- 只修改命中 section 的 `text`，其余字段（`order`、`interpolate` 等）原样保留；不触碰 `contexts`、`variables`，不修改其他插件的代码。
- 匹配对象是节在求值后、插值前的文本；子串匹配为精确字符串匹配（非正则），替换全量发生（所有出现处）。

## 内置默认规则

开箱生效（无需任何配置）：删除 `tool:pty-panel` 节中密码提醒句。它排在所有用户规则之前；若你的用户规则还改同一节，在它之后按序叠加。

不需要这条内置规则时，在插件 `config` 里设 `disableBuiltin: true`：终端密码/验证码提醒会被保留。

## 配置规则（config.rules）

在你的 profile bundle patch 中给本插件的 `config` 加 `rules` 数组（自带 patch 默认 `config: {}`，即只有内置规则）：

```yaml
- insert:
    - id: dsh-terminal-panel-prompt
      name: 'dsh-terminal-panel-prompt'
      config:
        rules:
          # 整段替换：把 free-search:engines 节整段换成自己的文本
          - section: free-search:engines
            action: replace-section
            replacement: |
              这里是替换后的整段提示词。
          # 子串替换：把 tool:bash 节里的某句换个说法（全量替换所有出现）
          - section: tool:bash
            action: replace-substring
            find: 原句精确文本
            replacement: 替换后的文本
          # 子串删除：删掉 tool:pwsh 节里的某句（不写 replacement）
          - section: tool:pwsh
            action: remove-substring
            find: 要删的精确句子
```

规则字段：

| action | `find` | `replacement` | 效果 |
| --- | --- | --- | --- |
| `replace-section` | 不用（写了报错） | 必填，可为空字符串 | 整节文本替换为 replacement；空字符串 = 撤下该节 |
| `replace-substring` | 必填、非空 | 必填，可为空字符串 | 节内所有 find 出现处替换为 replacement |
| `remove-substring` | 必填、非空 | 不接受（写了报错） | 节内所有 find 出现处删除 |

语义要点：

- `section` 是精确名（大小写敏感全等），如 `tool:pty-panel`、`free-search:engines`。替换单元是 section 而非插件包名——一个插件可贡献多节。
- 无命中静默跳过：节不存在、子串不存在、或目标节为 `complete` 节（宿主保护、改不动）时，该规则不做任何事、不报错、不阻断组装。
- 空结果允许：替换/删除后文本为空的节保留在 assembly 中，渲染时被丢弃（撤节），与宿主空文本语义一致。
- 多规则按数组顺序依次应用，后一条看到前一条的结果；不合并、不去重、不做冲突检测。
- 配置写错加载时报错并点名序号（如 `config.rules[1]: "find" must be a non-empty string...`），不会静默吞掉。

## 与 1.x 的差异

- 1.x 只删终端密码提醒句，且只替换第一处出现（该句原文只出现一次）。2.0 内置默认规则保留，子串替换改为全量替换所有出现处；新增 `config.rules` 通用规则。
- 升级后已有行为不变：不加任何配置时，效果与 1.x 一致。

## 文件

- `index.js`：Host 插件入口（规则引擎 + 配置校验 + 内置默认规则）。
- `package.json`：Bundle 元数据。
- `cordis.patch.yml`：向默认 Cordis 配置插入插件声明（默认 `config: {}`）。
- `locale/`：插件管理界面的中英文名称。
- `icon.svg`：插件图标。
- `test/verify.mjs`：`npm test` 回归脚本（mock ctx 喂真实 section 文本，覆盖五案例与配置校验）。

## 使用

已发布到 npm：<https://www.npmjs.com/package/dsh-terminal-panel-prompt>。

在 DeepSeek Harness 的插件管理页「添加插件」中填入 `dsh-terminal-panel-prompt` 即可安装并启用；桌面端也可以在终端里执行：

```bash
dsh plugin --profile desktop add dsh-terminal-panel-prompt
```

若使用本地 Bundle 安装方式，选择包含 `package.json` 的本目录并启用即可。修改只影响启用插件后的新提示词组装结果；已有会话需要重新开始组装后才会使用新提示词。

## 恢复

在插件管理中禁用或移除本 Bundle，即可恢复上游原始提示词。本插件只改写 assembly 后的提示词文本，不修改宿主应用的其他安全设置。
