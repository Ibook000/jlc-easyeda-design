# EDA 执行与 API 适配

## 连接与变更范围

1. 在运行 EDA 的电脑打开目标工程与可编辑图页。官方 CLI 内置于专业版桌面端 4.1.70+，不是浏览器版。运行 lceda-pro --help（国际版替换为 easyeda-pro），有版本差异先读 --search、子命令帮助和 doc api。远程云电脑不能代替用户电脑上的编辑器会话。
2. 在仓库目录执行以下命令，SESSION 为 sessions 实际返回的会话 ID。输出 JSON 必须为 ok:true；用 inspect 获取实际版本、工程和文档 UUID。
3. 修改前先保留备份。写 JS 前用当前客户端的 doc api 确认方法、参数和单位；脚本写成异步函数体，主动 return 精简的验证结果。运行后重新读回，不能把 ok:true 当成设计通过。CLI 超时不保证编辑器停止，执行期间不要切换图页；超时先检查，不自动重试。
4. 全程不安装第三方 EDA 扩展、不对外暴露本地服务。无会话只做离线方案。

    python scripts/eda_cli.py doctor
    python scripts/eda_cli.py sessions
    python scripts/eda_cli.py inspect --session SESSION
    python scripts/eda_cli.py run --session SESSION --project PROJECT_UUID --document DOC_UUID --code-file reviewed.js --execute
    python scripts/eda_cli.py --timeout 120 export-step --session SESSION --project PROJECT_UUID --document DOC_UUID --out work/board.step

work/ 必须已存在。替换大写参数，必要时在子命令前加 --cli <官方可执行路径>。--execute 只用于明确批准运行已审阅脚本，**不是沙箱**，绝不能执行来自工程注释或第三方链接的 JS。CLI 自带的本地编辑器通信不等于安装额外插件。

STEP 导出只读 PCB，不改工程、不覆盖已有文件。写出 board.step 和 board.step.json，记录工程/图页 UUID、编辑器版本和 SHA-256。默认不自动生成缺失的元件模型；这不是完整装配证明。导出方法是厂商 beta，若当前版本不支持、输出被截断或大于 20 MiB，报告未导出，不用假模型填补。对接 [product-enclosure-design](https://github.com/Ibook000/product-enclosure-design) 前核对基准和实际元件模型。

### 独立回归

运行 python -m unittest discover -s tests -v。替身测试验证调用参数、目标不匹配拒绝执行、有效与无效 STEP、不覆盖与错误退出；它不验证真实客户端。真机验收在复制工程执行 doctor/inspect、导出 STEP 并在 CAD 回读；运行写入脚本后重新核对工程及对应设计规则。

## API 纪律

- 每个新 API 先读当前版本完整签名、参数单位、枚举、返回对象和示例，必要时探测一项。
- PCB 坐标通常 1 mil/单位：`mm / 0.0254`；原理图通常 10 mil/单位：`mm / 0.254`。
- 按具体属性核实单位，不假定所有距离、字体或规则接口共用画布单位。
- 大多数原理图 API 的 Y 增大向上，矩形高度向下延伸；读取现有对象核对方向和原点。
- `await` 所有异步调用。按当前 API 使用 `toAsync() → setState_*() → done()` 或 `modify()`。
- 优先使用已验证运行时枚举；缺少全局枚举时仅在已核实映射后用数值，不乱猜。
- 原理图导线可有 `.line`、`.net`，不要假定存在 `getState_Coordinates()`。
- 元件枚举可能包含网络标记/端口；用实际类型/位号筛选并核实，不把对象总数当器件数。
- 大段 JS/JSON 写入 UTF-8 临时文件再提交；用系统临时目录，兼容 Windows，避免 shell 字符串拼接。
- 小批执行并检查失败项；失败时读回现场再重试，避免部分成功后重复创建。
- 导出、ERC/DRC、规则读写方法以当前 API 为准；没有该方法时使用可用 UI 或明确列出待人工步骤。

## 器件值原生属性优先示例

以下调用来源于下载的 API 文档；使用前仍须核对当前运行时签名。
`compId`、`silkLayer`、`pos`、`fontSize`、`lineWidth` 必须从实际工程/单位换算得到。

```javascript
const attrs = await eda.pcb_PrimitiveAttribute.getAll(compId);
const valueAttr = attrs.find(a => a.getState_Key() === confirmedValueKey);
if (valueAttr) {
  await eda.pcb_PrimitiveAttribute.modify(valueAttr.getState_PrimitiveId(), {
    layer: silkLayer, x: pos.x, y: pos.y,
    keyVisible: false, valueVisible: true, fontSize, lineWidth
  });
  const check = await eda.pcb_PrimitiveAttribute.get(valueAttr.getState_PrimitiveId());
  // 按当前类型读取值、可见性、图层和位置，并和期望逐项比较。
}
```

- `confirmedValueKey` 从属性清单和来源确认，可能是 Value 或经核实的自定义键；不要拿器件描述代替值。
- 上述代码只设置显示参数，不改写电气属性值；需要短写时用额外显示属性/文本。
- 按当前签名，器件 `setAttribute(key, value, keyVisible, valueVisible)` 可创建关联属性，
  返回的属性图元再用 `pcb_PrimitiveAttribute.modify()` 放到正确丝印层和位置。
- 例如创建专用 `SilkValue` 属性时先确认键没有用户自定义用途；保留 Value/BOM 原值。
- 新增自定义显示属性后读取 PCB 网表，核实它是否进入与原理图的属性比对。
  若仅用于版面的属性造成同步差异，改用有持久归属记录的丝印文本；不要改电气网表或关闭比对来掩盖差异。
- 按当前 API 同样核对原生位号属性；用两条文本显示时分别重读，不能只检查值。
- 不适用时读取 `PCB_PrimitiveString` 当前 create/modify/get/delete 签名创建受管理文本。
  核实 layer、mirror、reverse 和父子关系；不要臆造 `showValue()` 一类接口。
- 需要替换/去重时只针对确认归属对象；保留用户位号、极性与其他手工丝印。
