# dsh-terminal-panel-prompt

一个 DeepSeek Harness Host 插件 Bundle：只修改终端面板的系统提示词，移除其中“不要让智能体明文输入密码或一次性验证码”的英文提醒，其余提示词保持不变。

## 工作方式

插件注入 `systemPrompt` 服务，并监听 `system-prompt/assemble` waterfall。调用下游插件后，仅处理名为 `tool:pty-panel` 的提示词 section：

- 命中目标句时删除该句。
- 未命中时原样返回，因此上游移除或改写这句话后不会制造额外变化。
- 不修改其他 section，也不改变终端工具本身的行为。

## 文件

- `index.js`：Host 插件入口。
- `package.json`：Bundle 元数据。
- `cordis.patch.yml`：向默认 Cordis 配置插入插件声明。
- `locale/`：插件管理界面的中英文名称。
- `icon.svg`：插件图标。

## 使用

已发布到 npm：<https://www.npmjs.com/package/dsh-terminal-panel-prompt>。

在 DeepSeek Harness 的插件管理页「添加插件」中填入 `dsh-terminal-panel-prompt` 即可安装并启用；桌面端也可以在终端里执行：

```bash
dsh plugin --profile desktop add dsh-terminal-panel-prompt
```

若使用本地 Bundle 安装方式，选择包含 `package.json` 的本目录并启用即可。已在 DeepSeek Harness `0.2.3-alpha.2` 上验证：安装后由核心加载并生效。

修改只影响启用插件后的新提示词组装结果；已有会话需要重新开始组装后才会使用新提示词。

## 恢复

在插件管理中禁用或移除本 Bundle，即可恢复上游原始提示词。

> 该插件只移除终端面板插件的一条英文提醒，不会修改宿主应用的其他安全设置或提示词。
