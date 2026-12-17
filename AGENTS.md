# 超星富文本答题框兼容助手

直接编辑 [cx-editor-helper.user.js](cx-editor-helper.user.js)。它既是源码也是安装文件，无需构建。保留油猴元数据、内嵌 MIT 许可和 LF 换行。

助手只把 OCS 已写入接收框的文本同步到本题编辑器。它不请求题库、不改 OCS 设置、不操作保存或提交。OCS 自身仍按用户设置运行，复现问题优先用模拟页面。

## 先分清页面类型

| 页面路径结尾 | 单题根节点 | OCS 写入方式 | 脚本如何判断可以同步 |
| --- | --- | --- | --- |
| `/work/doHomeWorkNew` | `.TiMu` | 先写 `textarea.value`，再写 `.InpDIV.innerHTML` | 观察第二次写入，读取第一次的值。仅写一次的随机兜底应忽略 |
| `/mooc2/work/dowork` | `.questionLi` | 只写 `.eidtDiv textarea` 的 `value`，不派发事件 | 每 100 毫秒轮询。保留上游的 `eidtDiv` 拼写 |

接收框保持隐藏、禁用、无名称，不能进入 `FormData`。OCS 会在选项的祖父节点内查找 `[onclick*=saveQuestion]`。改 DOM 层级时，验证两个页面的兼容选项都与保存按钮隔离。

## 按现象排查

在题目所在文档中查 `[data-cx-ocs-editor]`，同时检查编辑器正文和真实答案字段。若题头含 `〔待核字〕`，先核对字体校正后的 `textContent` 和题型编号，不要猜测题型。

| 现象 | 检查顺序 |
| --- | --- |
| 没有接收框 | `targetType` 优先读可识别的题头，只接计算题、简答题。题头无法识别时才用 `answertype` 的 `7`、`4` 兜底。`install` 遇到原生选项或 `.blankItemDiv` 会跳过 |
| 两个草稿互相覆盖 | `own` 将查找限定在本题。`findEditor` 按 iframe 或正文匹配 UEditor 实例，不能按实例顺序猜测。多编辑器或 iframe 与独立可编辑区域并存时跳过 |
| 标记为空或 `error` | 空值表示已装框，先检查上表的写入信号。编辑器未就绪时 `apply` 最多尝试 100 次，间隔 100 毫秒。超时或抛错标记 `error`。重复回填时可能暂时保留上一轮状态 |
| 标记为 `filled` 但表单内容不对 | `filled` 只说明 `write` 返回成功。保留 `sync()` 写出的自定义格式。没有同步接口时先用本题的 `ue.textarea`，再按下文规则找备用字段 |
| 复制或重绘后失效 | 克隆会复制标记，监听器和计时器不会随之复制。检查 `install` 清除克隆框、`remove` 释放旧任务，每题只留一个接收框。新答案应取消旧重试，延迟回调需复核挂载状态、`WeakMap` 记录和题目输入框 ID |

### 追踪一次写入

1. 在模拟页面的 `accept()` 读取 `receiver.value` 处设断点。下一行就会清空接收框。对照 OCS 解析结果和此处的原值，判断截断发生在哪一步。单框用 JSON 单元素数组覆盖换行、分号、竖线和不等号。
2. 检查 `paragraphs` 是否逐行用 `textContent` 构造段落并保留空行。对照 `setContent` 后的正文和表单读回值，确保标签仍是纯文本。
3. 备用字段只匹配可写的 `textarea`。取 `name || id`，以 `answer`、`editor` 或 `ueditor` 开头且候选唯一才可用。给 `name="comment" id="answer1"` 加用例时，应断言评语保留。

## 在仓库根目录验证

使用 Node.js 24、Chrome、可解析的 `playwright` 和同级 `../ocsjs` 的 5.9.0 源码。语法检查可独立运行。即使只筛普通作业，浏览器测试也会先加载 [test/ocs.cjs](test/ocs.cjs)。

```powershell
node --check cx-editor-helper.user.js
node -p "require.resolve('playwright')"
node -p "require('../ocsjs/package.json').version"
node --test --test-name-pattern="复制已回填|重新渲染|普通作业" test/browser.cjs
node --test test/browser.cjs
```

- 缺少模块时，可将当前终端的 `NODE_PATH` 指向已安装 Playwright 的 `node_modules`。上游版本或摘要不符时，先核对 `../ocsjs` 当前工作区版本及本地改动。适配新版时，复核选择器、答案解析与写入顺序后再更新片段范围和摘要。
- 在 [test/browser.cjs](test/browser.cjs) 添加回归用例。用 `fixture` 构造相邻题目，`ready` 模拟编辑器就绪，章节题用 `replay`，普通作业直接写接收框。用 `read` 同时核对正文、字段、写入次数和相邻草稿，保留零点击、零提交断言。
- 章节回放只提取到 DOM 写入，未执行后续保存逻辑。报告中区分本地回放和真实页面验证，不要从 `finish` 或 `filled` 推断保存成功。

## 发布核对

- [README.md](README.md) 的安装链接直接读取 `main`。修改脚本时，在同一提交里同步 `@version` 和安装文案。仅改维护指南时保留脚本版本。
- 发布时从目标提交提取 `cx-editor-helper.user.js`，核对标签、脚本版本和附件摘要。用 `Get-FileHash .\cx-editor-helper.user.js -Algorithm SHA256` 计算校验值。脚本关闭了自动更新，升级说明应提示用户手动安装。
