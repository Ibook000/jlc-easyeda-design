# JLC Layout Lab · v0.4.0

从嘉立创 EDA 专业版官方 CLI 采集板框、封装、焊盘和网络，在本地生成 PCB 布局。先对比候选，再选择是否写回。没有桌面客户端也可以复跑全部示例。

## 先看布局

打开 [demo/preview.html](demo/preview.html) 的本地文件，Windows 可双击 `preview.cmd`。页面已内嵌 7 个案例，支持功能区定位、双图联动缩放、按板面筛选、单网高亮、拥塞检查和写回清单。取消“左图用对照方案”可查看输入位置，分区和电气指标仍与对照方案比较。

![阵列板布局和网格试布线对比](demo/array120.png)

固定种子 73 时，120 件阵列板的 8 个芯片位置保持不动。原先 82 个电阻与同组最近邻同排同向，新版达到 112 个。网格试布线长度缩短 22.4%，连通数保持 216/216，过孔均为 0。阵列板是规律排列的合成压力测试，结果不能外推到任意电路。

![混合信号板的双面布局](demo/mixed.png)

混合信号板只允许 R13、R14 翻面。它们移动到底面 U5 的两侧，全部 46 条网格连接完成。CANH/CANL、ETH_TXP/TXN 和 ETH_RXP/RXN 均识别为差分候选。真实走线仍要结合层叠、阻抗、间距、回流和器件资料复核。

## 离线运行

在含 `cli.js` 的目录运行以下命令。需要 Node.js 20 或更高版本，无 npm 依赖。每次使用新的输出目录。

```sh
node cli.js demo --out runs/seven
node cli.js solve --board examples/mixed.json --rules examples/mixed.rules.json --out runs/mixed
node cli.js solve --board examples/array120.json --rules examples/array120.rules.json --compare --out runs/array
```

每个输出目录都有 `preview.html`。单板另有 `plan.json`，demo 会生成 `sample-1.json` 至 `sample-7.json`。预览页和只读命令不会修改编辑器。

## 7 块板与 5 个种子的结果

下表为种子 17、41、73、101、137 的算术平均，左侧是同次重算的 v0.3 首选，右侧是 v0.4 首选。两组各 35 次网格试布线全部连通，未耗尽试布预算。检查范围限于模型内的约束和离散网格，未运行真实 EDA 布线或原生 DRC。

| 示例 | 网格路径总长 mm | 过孔数 | 对齐器件数 | 低于隔离目标的器件对 |
| --- | ---: | ---: | ---: | ---: |
| NE555 呼吸灯 | 81.54 → 81.90 | 0.8 → 1.6 | 0.4 → 2.2 | 0 → 0 |
| MCU 时钟与电源域 | 398.21 → 398.73 | 14 → 14.4 | 1.4 → 5.8 | 0.8 → 0.2 |
| Buck | 87.02 → 86.11 | 0 → 0 | 0.8 → 0.8 | 0 → 0 |
| 窄通道 | 57.20 → 59.00 | 4 → 4 | — | 0 → 0 |
| USB 采集板 | 113.20 → 117.10 | 2 → 2.2 | 0.4 → 1.2 | 0 → 0 |
| 混合信号板 | 271.11 → 266.84 | 6 → 6 | 11.2 → 15 | 0 → 0 |
| 120 件阵列板 | 463.59 → 364.25 | 0 → 0 | 76.2 → 112 | 0 → 0 |

**如何解读**　全局优化会同时考虑接通、关键路径、分区和对齐。4 个案例平均路径变长，USB 板增加 3.90 mm。若布线长度和过孔优先，可把 `floorplan.maxGrowth` 与 `floorplan.extraVias` 设为 0，并使用 `--compare`。当未连通数量下降时会优先保证接通。

[逐次对照数据](demo/benchmark.json) 由 `node bench.js` 生成。阵列板快速模式的分区搜索本身是确定性的，改变种子主要影响 v0.3 对照。计时单独运行 `node speed.js`。本次 Linux、Node.js 24.24.0 上，阵列板固定种子 73，预热后交替执行各 5 次，v0.3 求解耗时中位数 1596.65 ms，v0.4 快速模式 608.03 ms，约为 2.63 倍速度。[原始计时](demo/speed.json) 不含文件读写、预览和客户端操作，也不含额外运行 v0.3 对照的时间。

## 全板分区与双面规则

1. `src/floorplan.js` 用低扇出信号、明确指定的焊盘关系和电气模块构图。用芯片和手动分组作为起点分配外围器件，按器件占地、固定位置和跨区连接权重递归切分矩形。虚线为建议分区，硬边界请用 `zones`。
2. `src/place.js` 先放主要器件，再依照有效焊盘、邻件和可用板面生成候选。空间分桶加速查找，最终仍检查包围盒、退让、禁布、旋转和指定焊盘上限。
3. `src/global.js` 重新试布并比较未连通数、试布预算以及 `0.45 × 联合代价 + 电气代价 + 分区代价`。同等接通时限制长度和过孔增长，保护晶振与差分路径、Buck 引线和去耦电源脚距离。保留最多 3 个候选。若已找到完整结果，未完成的对照只在左侧显示。
4. 以 64 件为界，小板默认额外运行 v0.3 对照，大板默认使用快速模式。快速模式以合法输入或首次找到的可行布局为对照。用 `--fast` 强制快速搜索，用 `--compare` 强制计算 v0.3 对照。两者可合用。demo 默认启用对照。旧版无法找到可行布局时会尝试用新算法独立求解。

在规则 JSON 中加入如下字段。此示例的位号来自 [mixed.json](examples/mixed.json)。

```json
{
  "floorplan": {
    "blocks": {"输入": ["U1", "R1", "R2"], "采集": ["U4"]},
    "roles": {"U1": "analog", "U4": "mixed", "U5": "analog"},
    "flip": ["R13", "R14"],
    "separation": 4,
    "align": 2,
    "passes": 4,
    "maxTrials": 24,
    "maxGrowth": 0.04,
    "extraVias": 2
  }
}
```

| 字段 | 含义 |
| --- | --- |
| blocks | 分区名到位号数组。每个器件只能显式归入一个分区。未指定的器件由算法补全 |
| roles | 按位号设置 analog、digital、interface、power、mixed 或 other。网名推断可能有误，手动指定优先 |
| flip | 默认不翻面。优先按位号授权。`"passives"` 允许符合条件的双焊盘 R/C/L。锁定、固定、通孔、混合层、无焊盘和已识别的机械件禁止翻面 |
| separation | 默认 3 mm，计算模拟与数字、电源、接口之间的包围盒投影最小间距。跨面仍计入，混合角色不计。它是评分目标，无法替代安规或爬电距离检查 |
| align | 默认 1.5，范围 0–20。同区同面、同类且面积接近的双焊盘 R/C/L/D，以最近邻为参照，同 X 或同 Y 且朝向相差 0° 或 180° 计为对齐 |
| passes / maxTrials | 构建轮数 1–12，额外试布候选上限 1–120。默认 4 / 20，快速模式 3 / 5。不包含对照及关键网重排 |
| maxGrowth / extraVias | 同等接通时允许的全板试布长度增长比例和额外过孔数，默认 0.04 和 2。范围分别为 0–0.5 和 0–25 |

**双面注意事项**　指定 `flip` 后，不同板面的普通贴片可以投影重叠，通孔和识别出的机械件占用两面。翻面模型将输入焊盘的 X 偏移取反，再做指定的 90° 倍数旋转。翻面目标角度按 `-原角度 + 90° × t` 取模。请先确认底面空间、装配和封装方向。官方 [modify 接口](https://prodocs.lceda.cn/en/api/reference/pro-api.pcb_primitivecomponent.modify.html) 标为 Beta，实际客户端的镜像行为仍需实测。写回后回读封装位置、板面、角度、包围盒、焊盘坐标、层和网络。若不符会停止并尝试恢复。

## 在自己的电脑上使用

需要 Node.js 20 或更新版本。使用嘉立创 EDA 专业版桌面客户端，默认国内命令名为 `lceda-pro`。本版按 2026-12-21 能查到的公开版本 4.1.128 设最低基线，新版本按运行时能力检查。没有捆绑官方程序。当前开发环境未安装桌面客户端，官方桥接、Windows 启动、自研布线的铜线/过孔写入接口和原生 DRC 仍待实机联调。先用未布线的工程副本。

1. 在客户端打开一份工程副本，将 PCB 页签置于前台。先按机械要求放好并锁定接口、安装孔和其他定位件。将需要自动排布的器件放到顶层，可先散放。
2. Windows 用户解压后双击 `live.cmd`。脚本列出会话，输入目标会话 ID 后自动采集、计算、打开只读对比页。使用命令行可按下方流程指定规则和输出目录。
3. 结果目录含原始快照、毫米坐标、约束、候选数据和 `preview.html`。检查固定件、朝向、封装和净距。所有生成目录必须是新目录，避免覆盖旧方案。

在解压后的项目根目录打开 PowerShell。若找不到命令，可把本机实际的完整 exe 路径设给 `$env:LCEDA_BIN`，或用 `--bin` 参数。国际版可设置为 `easyeda-pro`。

```powershell
node --version
node cli.js doctor
node cli.js sessions
$session = Read-Host '输入 PCB 所在的会话 ID'
node cli.js live --session $session --out runs/first
Start-Process .\runs\first\preview.html
```

若初始规则不适合你的设计，可先执行 `capture`，再编辑生成的 `rules.json`。既有采集结果也可以直接重新计算，不需要重复打开编辑器。

```powershell
node cli.js capture --session $session --out runs/input
# 在 runs/input/rules.json 中设定约束后运行
node cli.js plan --capture runs/input/capture.json --rules runs/input/rules.json --trials 10 --steps 20000 --seed 73 --out runs/second
Start-Process .\runs\second\preview.html
```

## 选择性写回

仅 `apply` 会请求移动器件。每次先复核预览中的方案编号和移动清单。用该次 plan 或 live 命令输出的 12 位 confirm 校验码确认所选计划。校验码只用于防止误选或修改文件，不能证明来源可信。只使用本机生成的方案。

```powershell
$code = Read-Host '输入此次预览的 confirm 校验码'
node cli.js apply --session $session --plan runs/second/plan.json --rank 1 --confirm $code --out runs/receipt
node cli.js drc --session $session
```

- 写入前比对会话、客户端版本、工程与文档 UUID、图元、锁定状态、板框、包围盒、焊盘和网络。仅按选中方案移动器件，允许翻面的位号还可能变更板面。程序不删除铜或变更引脚网络。
- 不要在写入时操作画布、切换页签或并行运行其他脚本。每步校验位姿，末尾回读全部焊盘。程序没有调用自动保存命令，编辑器可能自行保存。检查后手动保存、关闭重开并再次复核。
- 异常时尝试按反序恢复仍可确认身份与位姿的器件。此过程不具备事务性。切换页面、超时、断连或客户端异常时可能只写入了一部分。出现异常先检查副本和 `receipt.json` 的 `restored`，勿连续重试。`before.json` 只是几何快照，不能替代完整工程备份。
- `drc` 对当前活动 PCB 单独调用官方检查。未布线板会有未连接项。命令失败返回 1，原生 DRC 明确未通过返回 2。请在 EDA 内复核实际布线、铺铜和最终 DRC。
- 工程快照及预览含器件和网络信息，默认只保存本地。不要把 runs 目录公开提交。

## 自研布线、写回与二次布局

本地试布线用于选方案；最终铜线由自研双层几何布线器（`src/ownroute.js`）按真实线宽、间距和过孔规则产出，不调用官方自动布线。请在无布线的工程副本中操作，确保备份可恢复。程序不会自动删线、重复提交、切换文档或保存工程。执行期间及回读前不要手改铜线或切换页签。

1. 在同一会话里完成上面的 `apply` 后，核对器件位置。`route` 读取写回收据与 `rules`，验证校验码和未布线快照后离线布线，输出 `route-plan.json`、`preview.html`（真实线宽、层色、过孔、未连通飞线和各网统计）以及独立的 `writeConfirm` 校验码。通过 `routing` 配置物理规则：`trackWidth`、`clearance`、`viaDiameter`、`viaDrill`、`pitch`、`bendCost`、`widths: {网络名: 线宽}`，默认 0.20 / 0.20 / 0.60 / 0.30 mm。搜索把进入方向纳入状态并收取拐角代价（参考 Freerouting、KiCadRoutingTools 的转向/过孔代价做法）：只允许每次转 45° 斜角，禁止 90° 直角、135°/180° 折返，90° 拐弯由两段 45° 斜角过渡；默认 `bendCost` 为 6 个栅格步长，因此优先长直线和斜角过渡。`bendCost: 0` 只关闭拐角惩罚，仍然是 45° 斜角走线。重叠的不同网络焊盘避让区按禁布处理，保证间距自检为零。
2. `apply-route` 先探测本机 `PCB_PrimitiveLine/Via` 的 `getAll/create/delete` 接口；缺接口或计划仍有几何间距问题时拒绝写入。随后分批创建铜线与过孔，写后回读端点、层、网络、线宽/过孔坐标并核对板框、器件、焊盘未变，再调用官方 `pcb_Drc.check`，明细写入 `receipt.json`。任何一步失败按反序删除本次创建的图元并回读比对，`restored`/`unresolved` 如实记录。
3. 布线器只支持两层、正交+45°斜角、直线段和通孔过孔；焊盘按 `padRadius` 圆近似，间距按“胶囊对圆/线段”独立复核（`clearanceAudit`），自检不通过的计划不能写入。原生 DRC 和铺铜仍由 EDA 完成并验收；未连通清单与原因（blocked/pad/budget）单独列出，不宣称自动通过制造检查。
4. 可用 `plan --feedback` 读取 `apply-route` 生成的 `receipt.json` 离线重算。按自研回读的每网过孔数提高试布线代价和微调优先级，每个过孔加 20%，最高为两倍。已布线画布不能直接写入新布局，需恢复同一份原始未布线副本或重新采集。

```powershell
$rc = Read-Host '输入 apply 给出的 routeConfirm'
node cli.js route --session $session --receipt runs/receipt/receipt.json --confirm $rc --out runs/routed
Start-Process .\runs\routed\preview.html
$wc = Read-Host '输入 route 给出的 writeConfirm'
node cli.js apply-route --session $session --plan runs/routed/route-plan.json --confirm $wc --out runs/written

# 可选：用写入后的实测过孔数做下一轮布局反馈（需要原始未布线采集目录）
node cli.js plan --capture runs/input/capture.json --rules runs/input/rules.json --feedback runs/written/receipt.json --out runs/refined
```

收据与校验码用于防误用，本地文件必须来自可信来源。离线查看布线图可用 `node cli.js route-demo --board examples/usb.json --rules examples/usb.rules.json --out runs/demo`。

## 约束参数

所有几何量使用 mm，X 向右、Y 向上。以官方 API 的原始绝对坐标换算，1 mil = 0.0254 mm。不要把相对板框的位置直接当作绝对坐标。通过 `board.json` 核对原点、坐标及位号。以下字段均可选，未使用项可省略。请按真实板、装配工艺及器件手册修改间距。

| 字段 | 含义 |
|---|---|
| gap、edge、grid | 器件及禁区间距、板边退让、搜索网格。示例默认 0.38、0.40、0.25 mm |
| fixed | 保持原始位置和角度的位号数组 |
| padding | 给指定位号的包围盒四周额外增加的距离，如 `{"L1":0.4}` |
| keepouts | 禁布矩形数组，每项为 [最小 X, 最小 Y, 最大 X, 最大 Y]。会与采集到的障碍合并 |
| zones | 位号到允许矩形的映射，整个包围盒需在矩形内 |
| turns | 按位号指定相对输入角度的四分之一圈数。0/1/2/3 分别为 0°/90°/180°/270°。如 `{"D1":[0,2]}` |
| groups | 位号数组的数组，以首件为组中心。优化时尝试整体平移，同时允许独立微调，不保证刚性 |
| pairs | 焊盘中心距离，如 `[{"a":"U1.5","b":"C2.1","max":3.5,"weight":8}]`。max 是可选硬上限，weight 是软评分系数 |
| weights | 网络权重，如 `{"SW":4,"GND":0}`。权重零表示不计入 HPWL 目标 |

完整范例见 `examples/*.rules.json`。如果同一位号有重复的焊盘号，不要在 pairs 中引用歧义引脚。默认固定锁定器件、未授权翻面的底层器件、通孔、无引脚图元及 J、CN、USB、MH、ANT 等常见机械位号。识别依赖位号和已返回的层信息，请显式锁定其余机械件。固定件同样必须满足板框及禁布限制。

## 基础求解方法和适用范围

以下说明基础模型以及 v0.3 对照使用的退火和局部搜索。v0.4 快速模式直接使用分区构建、网格试布线和电气评分，跳过退火与旧版局部搜索。

1. `src/model.js` 以当前角度实测的焊盘偏移和包围盒构建四种旋转，保留封装原点偏置。优先按低扇出网络将小器件关联到 U 类芯片。跨电源与地的 C 类器件作为可能的去耦件。芯片具体电源脚和模拟回路建议用 pairs 明确指定。
2. `src/solver.js` 先修复初始叠放，再做多起点模拟退火。尝试整组平移、邻近跳转、旋转及网格微调。每步检查板框、器件间距、禁布和区域。焊盘距离超限在搜索中重罚，最终硬拒绝。
3. 目标包括加权 HPWL、焊盘间直线距离、组内距离、移动量及转向代价。候选排序另计飞线交叉，每处加 3。交叉使用 2–24 个焊盘的非电源信号网，采用曼哈顿最小生成树的直线投影，排除同网和端点接触。UI 展示的是入选网络未加权 HPWL，分数和线长排名可能不同。
4. 保留可行原布局作为比较，最多输出三种不同方案。没有找到可行方案时拒绝输出写回计划，不代表数学上无解。提高 trials、steps，或检查冲突、求解区域和锁定状态。
5. 实机模式只接受单个正交矩形、无布线/过孔/铺铜的板。未知板框、圆角、多个环、板内开槽或已有铜应在人工检查后改用合适的设计流程。区域与独立焊盘按包围盒保守避让，未指定 flip 时双面按投影互斥。暂不解析全部封装内机械图元、器件高度、差分阻抗、精确热回路和特殊组锁。未做可制造性保证。

### 双层试布线与反馈微调

- `src/router.js` 在基线阶段从小扇出网络开始，地网最后。所有有名且含至少两个焊盘的网络都会试布，包括 HPWL 中权重为零的网络。每网从一个根焊盘出发，每个剩余焊盘尝试一次，采用多源 A* 接入已连通树。K 个焊盘记 K−1 个连接，统计仅对应这次顺序下的结果。障碍封死、焊盘占格冲突及搜索预算耗尽分别标为 blocked、pad 和 budget。未连接的焊盘不能用来延伸连通树。
- 按板框原点建网格，取整焊盘中心，允许正交和 45° 走线，禁止穿斜角。上下层分别占用，换层要打过孔，通孔焊盘可直接换层。禁布区投影到两面。焊盘用统一半径的离散圆近似，走线只占中心格，过孔占两层同一格。拥塞按各层约 2 mm 方格内路径节点的占比 ≥35% 计数。此模型不提供真实的线宽、净距、钻孔或阻焊保证。走线长度仅含平面网格线段，不含过孔高度和焊盘中心对齐残差。
- `src/coroute.js` 先最小化未连通条数，同数时优先未耗尽预算的结果，再比较 `Σ 网络反馈权重 × (路径 mm + 2 × viaCost × 过孔数) + 1.5 × 拥塞网格数 + 0.45 × 布局代价`。无报告时反馈权重为 1。这是启发式评分，不同的板不宜直接对比分值。
- 根据失败网络端点、沿途器件、额外绕行、过孔和拥塞挑出优先调整的器件。尝试 1、2、4、8 个布局网格的多方向移动及允许的转向。先核验固定件、包围盒、分区和焊盘距离，在合法方案上重新试布线，保留更好的结果。单独运行 v0.2 时，计划文件中的 `reference` 是旧版首选，`cooptimization.ranked` 是重排结果，`cooptimization.history` 是接受的微调记录。
- `--placement-only` 跳过全部试布线。`--probes 0` 只关闭基线阶段的微调，电气阶段另由 --electrical-probes 控制。默认单面最多 600000 个网格，全板最多 2500 个焊盘，适合中小型双层板研究。超过规模时增大 pitch 或关闭试布线。viaCost、拥塞阈值和代价比例尚未用量产板校准。

可在规则文件中添加以下可选配置。pitch 和 padRadius 为 mm，viaCost 是搜索中过孔的等效距离，bendCost 是每次 45° 转向的等效距离代价（默认 6，0 关闭拐角惩罚但仍禁止直角），budget 是每个布局的最大节点展开次数，probes 是额外微调试算次数。

```json
{
  "routing": {
    "pitch": 0.25,
    "padRadius": 0.3,
    "viaCost": 3,
    "bendCost": 6,
    "budget": 400000,
    "probes": 90
  }
}
```


### 电气分析与二次搜索

1. `src/circuits.js` 从焊盘网络、位号和手动配对提取拓扑。跨同一电源和回流网的双焊盘电容可作为去耦候选。先保留明确指定的同网引脚对，再按供电焊盘距离加 0.35 倍回流距离做最小代价一对一分配。v0.3 的配对固定在 v0.2 基线上，v0.4 评分时固定在所选对照上，微调中不会为改善分数而换配对。没有对应回流地的配对不参与，剩余电容列入待复核。单电源网络超过 256 个候选引脚或 512 个候选电容时跳过自动匹配。
2. 晶振需要两个非电源信号端接到同一芯片，识别两侧对地负载电容。Buck 候选需要功率芯片、输入电容、SW/LX/PHASE 节点、电感和同地输出电容。筛查直接点对点的 USB_DP/USB_DM、USB_D+/USB_D- 等网络，v0.4 增加 CAN、以太网 TX/RX 和 MDI 配对。I²C、串口、SPI、模拟和二极管支路用于定位与复核。不同总线实例可能归入同一类。名称推断不能代替原理图、引脚功能、电容值及器件手册。
3. `src/electrical.js` 从网格折线、通孔和过孔重建网络图，求两焊盘间最短平面路径。晶振主路径排除负载电容支路，网络任何端点试布失败时该网路径标为未知。供电和回流脚间距按焊盘中心欧氏距离计算。Buck 还考虑输入四点凸包、最长一段、开关脚到电感的距离、输出电容及反馈电阻位置。
4. `src/smart.js` 围绕目标焊盘试放器件，沿目标封装四边搜索允许的转向和移动。若被一个小型可动器件阻挡，尝试把它移入腾空位置或挪到邻边。每次先检查分区、板边、禁布、固定件和最大距离，再试布。关键网可优先连接主端点。不存在已验证电气先验时保留原布线候选。
5. v0.3 对照先比较未接通数量和预算耗尽状态，再比较 `0.36 × 联合布局代价 + 电气代价`。同一未接通数量时，限制全板已布长度不超过基线的 105%，不增加已有可测晶振、差分对的最长主路径和该网过孔数。含时钟或差分候选的设计默认允许全板多 2 个过孔，其他设计默认 0 个。提高接通数优先于总长度和全板过孔约束。评分权重是试验参数，不代表厂商推荐阈值。报告中的 `analysis.control` 是仅改试布顺序的对照，`analysis.history` 记录被接受的微调。

### 指定电气规则

以下示例适用于 `examples/usb.json`。各字段均可省略。板上电源脚与功能脚共用电源网时，建议按器件手册列出 `powerPins` 白名单。若有明确要求，仍使用顶层 `pairs` 的 max 作为硬约束。不要把回流脚误当成电容供电脚。

```json
{
  "electrical": {
    "powerPins": ["U1.1", "U1.5", "U2.3"],
    "ignore": ["C4"],
    "differential": [["USB_DP", "USB_DM"]],
    "extraVias": 0,
    "probes": 96
  },
  "pairs": [{"a":"U1.1","b":"C1.1","max":4,"weight":8}]
}
```

- `rails` 和 `grounds` 可补充自定义电源和地网名，要求与输入中网络完全一致。分开的模拟地和数字地不合并。
- `ignore` 排除该位号的电气推断。它仍参与几何、普通网络和前一阶段的搜索。若器件不能移动，请改用顶层 `fixed`。
- `differential` 可指定两个网络名，要求每网只有两个端点且两网连接同一对器件。存在串阻、ESD 分支或中间器件时请分段人工检查。
- `extraVias` 允许 0–10，`probes` 允许 0–250，命令行 `--electrical-probes` 优先。设为 0 时关闭 v0.3 阶段的电气微调。用 `--v03` 单独复跑 v0.3，用 `--legacy` 完整复跑 v0.2，用 `--placement-only` 仅运行原位置求解器。后两种模式跳过电气规则。
- 本版不执行电磁仿真、DDR 时序约束、差分阻抗或耦合布线。默认不翻面，翻面需在 floorplan 中指定。

## 复现

```sh
node cli.js demo --out runs/bench
node cli.js solve --board examples/ne555.json --rules examples/ne555.rules.json --out runs/one
node cli.js solve --board examples/mcu.json --rules examples/mcu.rules.json --electrical-probes 96 --out runs/clock
node --test
node bench.js
node speed.js
```

测试包括七个布局算例、空间分桶与穷举对照、翻面与回滚、最小代价配对、晶振路径与支路分离、差分网络歧义、独立网格连通检查、过孔与通孔、异网交叉、阻断与预算耗尽、种子一致性、不可行约束、固定和旋转、预览脚本模拟 DOM、模拟编辑器回读与失败恢复。非 Windows 平台还会启动模拟 CLI 子进程验证从 live、apply、route、apply-route 到 plan --feedback 的命令链。此测试没有启动真实 EDA 客户端。

## 参考

- [嘉立创官方 CLI for AI](https://prodocs.lceda.cn/storage/texts/api/guide/cli-for-ai.md)
- [官方英文 Markdown 的自动布线与 DRC 示例](https://prodocs.easyeda.com/storage/texts/api/guide/cli-for-ai.md)
- [专业版更新记录](https://prodocs.lceda.cn/cn/faq/update-record/)
- [命令行说明](https://github.com/easyeda/easyeda-client-cli)
- [官方运行时探测说明](https://github.com/easyeda/easyeda-cli-skill)
- [TI 供电去耦和回流设计参考](https://www.ti.com/lit/an/swra640h/swra640h.pdf)
- [ST 振荡器设计指南 AN2867](https://www.st.com/content/ccc/resource/technical/document/application_note/c6/eb/5e/11/e3/69/43/eb/CD00221665.pdf/files/CD00221665.pdf/jcr%3Acontent/translations/en.CD00221665.pdf)
- [ADI 开关电源高频回路设计](https://www.analog.com/en/resources/analog-dialogue/raqs/raq-issue-207.html)
- [NE555 案例出处](https://github.com/linxi27667/agent-eda-flow/tree/a7cad6f85288a42f9f742947bf2d7c6166f50125/examples/case1-555-typec-breath-led)，许可与改编说明见 THIRD-PARTY.txt。

CLI 会先检查本机帮助、连接、版本与相应 API 方法名称。新版本即使方法名相同，参数或返回格式也可能发生变化，遇到不兼容请以安装版本的 help 与 doc api 为准。
