# 从器件选型到原理图和 PCB

在仓库根目录运行。需要 Node.js 20 或更高版本，无第三方运行依赖。在线命令调用本机嘉立创 EDA 专业版或 EasyEDA Pro 的官方 CLI，沿用布局模块的 4.1.128 接入基线。程序会先检查版本、连接状态、命令参数和所需方法。

本版面向**已有需求和连接设计的单页电路**。设计者或 Agent 根据需求查库、查手册、列出候选，再按核准的引脚连接表生成原理图。自动转板使用同一板子下已关联的空 PCB。布局阶段要求未布线的矩形板。在线代码通过模拟客户端测试，仍需真实桌面客户端验证。

![5 V 转接板原理图预排示例](examples/schematic.svg)

## 离线体验

```sh
node design/cli.mjs shortlist --options design/examples/options.json --out runs/choice
node design/cli.mjs demo --out runs/demo
node --test design/tests/*.test.mjs
```

- 第一个命令比较两个模拟电容。示例设计者要求至少 10 V，6.3 V 候选不达标，已选的 16 V 候选进入示例 BOM。该门槛只适用于演示输入。
- 第二个命令依次导出 `selection.md`、`bom.csv`、`schematic.svg`、`connections.json`、`offline.json` 和 `preview.html`。用浏览器打开两种预览。演示件共 6 个，12 个引脚，3 个网络。PCB 来自配套的 [模拟板几何](examples/board.json)，不调用 EDA。
- [示例 BOM](examples/bom.json) 和 [候选表](examples/options.json) 使用虚拟编号，不能采购或导入实际工程。真实设计请新建自己的文件，逐项填入从器件库和手册核实的资料。不要删掉演示标志来复用虚拟器件。

## 1. 确定要用什么器件

画图前列出输入电压范围、持续和峰值负载、接口电平、工作环境、机械尺寸、装配方式、成本及供货约束。按电源、主控、时钟、存储、接口、防护和外围等实际需要分组。对关键器件记录原厂手册版本、选用理由和可替代型号。参考 [电气审核清单](../references/schematic-rules.md)。

在专业版中打开工程副本。确保板子下已有一张空白原理图和一份关联的空 PCB，激活原理图。以下示例使用 PowerShell。各步骤都写入新目录，重试请换目录。国际版可用 `--bin easyeda-pro`，也可用环境变量 `LCEDA_BIN` 指向可执行文件。

```powershell
node layout/cli.js doctor
node layout/cli.js sessions
$s = Read-Host '会话 ID'
$key = Read-Host '精确型号或立创编号'
node design/cli.mjs search --key $key --count 8 --session $s --out runs/search
```

`search` 返回系统库第一页的 1–20 个候选，逐项补查器件和主封装。搜索命中不代表可替换。检查 `candidates.json` 中的型号、厂商、立创编号、库及器件 UUID、符号和封装。核对引脚图、裸露焊盘、极性、供电、保护以及外形尺寸。价格、库存和原厂参数需要另外查证。

### 比较候选

照 [options.json](examples/options.json) 编制项目自己的候选表，每个位置有一套统一条件。数值和单位以同一工程单位填写，不自动换算。每个 `tests` 条目含 `name`、`unit`、`op` 和 `limit`，支持 `>=`、`<=`、`=`。候选的 `ratings` 按指标名填写手册值。可用 `packages` 限定封装名。未决定时省略 `selected`，先看比较结果。

```powershell
node design/cli.mjs shortlist --options my-options.json --out runs/compare
```

检查 `comparison.json` 的失败原因和终端的 `pending`。将每个位置实际选择的立创编号填入 `selected` 后换新目录再次执行。只有全部选定且达标才输出 `bom.json`。也可直接按 [BOM 结构](examples/bom.json) 手工编制清单。

| BOM 字段 | 需要核对的内容 |
| --- | --- |
| title、requirements | 设计名称与需求边界 |
| parts[].ref、role、value | 唯一位号、功能、显示参数 |
| manufacturer、mpn、lcsc、package | 厂商、完整订货型号、立创 C 编号、官方封装原名。严格按库值比对 |
| uuid、libraryUuid | 已选器件及所属库的 UUID。程序再从库里取得主符号和主封装 |
| pins | 字符串数组，必须列全引脚号。当前限定符号脚号与封装焊盘号一一同名 |
| datasheet、reason、checks | 手册链接或文档版本、选型依据、至少一项量化校核。实际值与门槛由设计者填写 |
| symbol | 可选离线简图类别，支持 header、resistor、capacitor、led、diode、ic。真实绘图使用官方库符号 |

```powershell
node design/cli.mjs review --bom my-bom.json --session $s --out runs/review
```

`review` 回查库对象与主封装，绑定工程、页签、会话及 CLI 版本。审查输出的选型表、CSV 和手册，确认后再使用 `selectionConfirm`。若库数据不完整、器件有多个子部件、立创编号不匹配或参数超限，先解决选型问题。校验码只防止误选或无意改动文件，不证明手册数据正确或人员身份。

## 2. 编排和绘制原理图

按 [连接表](examples/circuit.json) 新建 `my-circuit.json`。每一个 BOM 位号恰好出现一次。逐脚填入网络，确认为 NC 的引脚显式填 `null`。禁止漏脚、单端命名网、未知位号和重复放置。电路功能、参考设计和电气条件由设计者负责审核。

- 自定义排版使用 `{"name":"电源","rows":[["J1","C1"],["U1",null]]}`。行内的 null 为留白。
- 自动分列使用 `{"name":"采集","refs":["J1","U1","R1","C1"],"inputs":["J1"]}`。由输入器件沿低扇出信号网络分层，过滤常见电源地，再按相邻列的连接重心多次调整行序。模块顺序遵循输入文件。两种方式可混用在不同模块中。
- `origin` 为编辑器中的左上角坐标，X 向右、Y 向上。排版向右向下展开。`cell` 为单元尺寸，`columns` 为每行最多模块数，`limit` 为可用宽高。单位都是 10 mil，需根据实际图框和标题栏设定。模块换行后仍超过范围会停止。用 `rotate` 按位号指定 0、90、180、270 度。
- SVG 供核对分区和连接意图，使用简化符号，未复现真实封装方向。二极管简图按首脚为 K、次脚为 A 表示。真实绘图会读取已放置器件的实际脚号、端点和包围盒再走线。如遇拥挤，增大单元或手动安排留白。

```powershell
$choice = Read-Host '选型表核对后的 selectionConfirm'
node design/cli.mjs plan --review runs/review/review.json --confirm $choice --circuit my-circuit.json --out runs/sch
Start-Process .\runs\sch\schematic.svg
$draw = Read-Host '原理图预排核对后的 drawConfirm'
node design/cli.mjs draw --plan runs/sch/schematic.json --confirm $draw --session $s --out runs/draw
```

`draw` 会修改当前页。请先保存工程副本。程序检测已有器件、导线、文本和矩形，检测到即停止。请自行确认没有其他自定义图元或图框遮挡。每次写入前复核活动页，按库器件生成符号、位号和分区标题。优先连接同区的邻近端点，比较直线和正交折线路径，避开器件包围盒与异网。跨区或无直接通道时使用同名网络短引线。密集引脚、旋转符号、网络名和文字排版仍需目检。

等待编辑器数据稳定后，核查元件重叠、器件与封装身份、NC、专业版网表及严格 ERC。任一检查不通过都会停止，不生成转板凭据。输出 `actual.enet` 和真实端点及线段记录 `geometry.json`。在客户端确认图面，**手动保存**。修整图面后对相同设计重新只读检查，已有匹配原理图也可跳过 draw 直接检查。

```powershell
node design/cli.mjs check --plan runs/sch/schematic.json --session $s --out runs/checked
```

## 3. 从原理图导入 PCB

确保关联 PCB 是空白副本。执行期间保持客户端前台，不要手动切换页签。此命令重验当前原理图，主动打开指定 PCB，核对关联关系并拒绝已有器件、铜线、铺铜、过孔或不支持的障碍。导入后按选型表和连接表复核封装、每个焊盘号与网络。

```powershell
$sync = Read-Host '最近一次 check 输出的 transferConfirm'
node design/cli.mjs transfer --verified runs/checked/verified.json --confirm $sync --session $s --out runs/import
```

如果已有 PCB，请跳过自动导入。在编辑器副本里使用官方更新流程，人工审核差异，再按下面的步骤检查。不要对已有铜的板直接重新布局。程序不会删除原器件、删线或自动保存。绘图和导入都不是可回滚事务。超时、切换页签或回读失败时，可能已写入部分内容。先查看 `failure.txt` 和副本状态。若已经导入成功但回读延迟，可直接用 handoff 复核，无须重复导入。

## 4. 把功能分区交给 PCB 布局

在关联的 PCB 中确认矩形板框、接口朝向和安装位置，放置并锁定机械件。重新采集实际板面，按已确认的连接表检查所有焊盘。该步骤只读取 PCB，若原理图已改动，需先回原理图重新执行 check 和更新 PCB。

```powershell
node design/cli.mjs handoff --verified runs/checked/verified.json --session $s --out runs/layout
Start-Process .\runs\layout\preview.html
```

默认将原理图模块传递为 PCB 软分区。可用 `--rules my-rules.json` 的 `floorplan.blocks` 重设，或者设为空对象让布局器自行推断。输出 `capture.json`、`board.json`、`plan.json` 和交互预览。确认后按 [布局模块说明](../layout/README.md) 使用 `layout/cli.js apply`，传入所选方案编号与 `layoutConfirm`。布局写回、实际自动布线和原生 PCB DRC 各自独立执行。试布线连通不代表通过设计或制造检查。

## 参考与验证

参考 [netlistsvg](https://github.com/nturley/netlistsvg) 的网表到 SVG 展示方式、[ELK Layered](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html) 的分层排版和 [tscircuit schematic-trace-solver](https://github.com/tscircuit/schematic-trace-solver) 的短连接树与网络标签思路。此处实现为独立代码，未引入上述项目的运行依赖。

官方资料见 [CLI Markdown](https://prodocs.lceda.cn/storage/texts/api/guide/cli-for-ai.md)、[器件检索](https://prodocs.lceda.cn/cn/api/reference/pro-api.lib_device.search.html)、[符号放置](https://prodocs.lceda.cn/cn/api/reference/pro-api.sch_primitivecomponent.create.html)、[网表格式](https://github.com/easyeda/easyeda-netlist-format/blob/main/easyeda-pro-netlist-format-en.md) 和 [PCB 导入变更](https://prodocs.lceda.cn/cn/api/reference/pro-api.pcb_document.importchanges.html)。部分接口仍为 Beta。未匹配当前客户端的方法或网表字段时停止，保留副本供人工核查。
