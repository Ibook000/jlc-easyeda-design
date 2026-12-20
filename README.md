# jlc-easyeda-design

使用嘉立创 EDA 专业版官方 CLI，先确认器件型号和封装，再生成原理图、核对连接并导入 PCB。原理图的功能分区可以直接用于智能 PCB 布局。

**设计工具集 v1.3.0** · JLC Layout Lab v0.4.0 · MIT License

## 从器件选型到 PCB

[![5 V 电源转接板示例。输入、指示灯和输出分区展示](design/examples/schematic.svg)](design/README.md)

1. **选器件**　按需求查询官方库，比较候选的手册参数和封装。逐项确定厂商、完整型号与立创编号，审阅选型表。
2. **画原理图**　按已核准的连接表组织功能分区，自动分列或手动排列。使用库符号的实际引脚布线，检查重叠、网表与 ERC。
3. **转 PCB**　将核准的原理图导入同一板子下的空白 PCB。逐个核对封装、焊盘和网络，再按区域生成布局候选。

[完整命令与输入格式](design/README.md) · [候选比较示例](design/examples/options.json) · [示例 BOM](design/examples/bom.json) · [模块与引脚表](design/examples/circuit.json)

在仓库根目录运行以下命令，使用 Node.js 20 或更高版本。打开生成的 `runs/demo/schematic.svg` 和 `runs/demo/preview.html` 查看原理图预排与 PCB 布局。示例采用模拟器件和预设板框，无法用于采购。

```sh
node design/cli.mjs demo --out runs/demo
node --test design/tests/*.test.mjs
```

**当前范围**　自动绘图限空白单页，自动导入限关联的空 PCB。已有原理图可以按连接表只读核验。选型参数、手册、引脚定义、实际板框和装配条件需要工程复核。在线流程按官方接口开发并用模拟客户端回归，尚未在真实桌面端完成验证。

## 智能 PCB 布局

[![120 件阵列板在相同网格下的布局和试布线对照](layout/demo/array120.png)](layout/README.md)

图中使用固定种子 73。8 个芯片位置不变，112 个电阻按所属芯片排列，估算路径从 469.10 mm 降至 364.25 mm。两个方案都连通了 216 条网格连接。

[使用说明与完整测试结果](layout/README.md) · [下载交互预览，保存后用浏览器打开](https://raw.githubusercontent.com/Ibook000/jlc-easyeda-design/main/layout/demo/preview.html) · [查看双面板案例](layout/demo/mixed.png)

### 本地试跑

克隆仓库后进入 `layout`，使用 Node.js 20 或更高版本。无须安装 npm 依赖，也可直接打开 `layout/demo/preview.html`。

```sh
cd layout
node cli.js demo --out runs/first
node --test
```

打开生成的 `runs/first/preview.html`，切换 7 块示例板，选中功能区即可对比局部布局。分区、接地与供电、去耦、晶振、Buck、USB、CAN 和以太网候选一起参与分析。默认保留原板面，翻面需显式配置。

**适用范围**　当前适合未布线的矩形板副本。网格试布线用于评估布局，无法据此确认真实线距、阻抗或可制造性。布局模块以专业版 4.1.128 为接入基线，桌面端写回、自动布线与原生 DRC 仍需实机验证。

<details>
<summary>旧版演示 · 语音快捷键盘、设计视频与三维预览</summary>

**语音快捷键盘电路案例**：从原理图到 PCB 布局、布线、GND 铺铜，再到客户端三维预览。

[![嘉立创EDA设计流程加速预览，点击观看完整视频](docs/media/preview.gif)](https://raw.githubusercontent.com/Ibook000/jlc-easyeda-design/main/docs/media/design-process.mp4)

**[▶ 观看设计流程视频 · 45 秒 / 1080p / 含音乐](https://raw.githubusercontent.com/Ibook000/jlc-easyeda-design/main/docs/media/design-process.mp4)** · [打开 MP4 文件页](docs/media/design-process.mp4)

GIF 是静音、5 倍速预览。视频前段依据工程数据制作流程动画，最后 10 秒为嘉立创EDA客户端真实 3D 旋转录屏。

### 原理图、PCB 与三维效果

[![语音快捷键盘原理图：模块分区、连接与网络标签](assets/examples/schematic-keyboard.png)](assets/examples/schematic-keyboard.png)

| PCB 布局、布线与铺铜 | 客户端 3D 预览 |
| --- | --- |
| [![PCB 铜层、器件布局和器件值丝印](docs/media/keyboard-pcb.png)](docs/media/keyboard-pcb.png) | [![嘉立创EDA客户端中的键盘PCB三维预览](docs/media/keyboard-3d.png)](docs/media/keyboard-3d.png) |

点击图片查看原图。以上展示项目设计结果与流程，视频并非历史操作的连续录屏；工程检查范围和媒体来源见 [素材说明](docs/media/README.md)。

</details>

## 能做什么

| 任务 | 关注点 |
| --- | --- |
| 原理图设计与整理 | 器件引脚映射、模块分区、实际连线、跨模块网络标签、图纸拆分 |
| 电气与连接审核 | 电压域、供电、去耦、启动配置、接口、网表一致性和 ERC |
| PCB 布局布线 | 机械约束、关键器件布局、电源回路、差分与高速信号、连续回流路径 |
| 设计规则 | 线宽、间距、过孔、板边铜和网络类，写入项目后重新读取核对 |
| GND 铺铜 | 网络绑定、孤岛、窄颈、断地和跨缝回流检查 |
| 器件值丝印 | 保留位号，显示实际值，如 `R1 10k`、`C3 100nF`、`L1 4.7uH` |
| 修改后验收 | 按修改范围检查 ERC、DRC、未连接网络、铺铜和实际导出的丝印 Gerber |

模块内部优先使用清楚的实际连线，跨模块按需要使用网络标签。密集器件可以做引脚扇出；图纸放不下时可以拆页或扩大图纸。

## 依赖与运行方式

- 原有 Python 工具的在线读写走[嘉立创 EDA 专业版官方 CLI](https://prodocs.easyeda.com/cn/api/guide/cli.html)，桌面版须为 **4.1.70+**。国内版 lceda-pro，国际版 easyeda-pro。不需要第三方扩展、网关或 WebSocket 服务。
- Python 3.10+。若 CLI 不在 PATH，用 --cli 指向官方可执行文件；脚本须在运行目标 EDA 的电脑上执行。
- 离线可做布局试算、设计审查和丝印清单。没有 CLI 或目标会话、工程不匹配时会停止在线操作。真实自动布线由编辑器执行。

先在 EDA 打开目标工程及图页，再运行：

    python scripts/eda_cli.py doctor
    python scripts/eda_cli.py sessions
    python scripts/eda_cli.py inspect --session SESSION

使用 inspect 实际返回的 project、document。支持执行已审阅的本地 JS 文件以及导出当前 PCB 的 STEP；详细命令、测试和限制见 [CLI 工作流](references/api-workflow.md)。

## 安装

下面将仓库安装到本机使用的 `~/.agents/skills/` 目录。其他 Agent 请改成对应的技能目录。

**Windows PowerShell：**

```powershell
New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.agents\skills" | Out-Null
git clone https://github.com/Ibook000/jlc-easyeda-design.git "$env:USERPROFILE\.agents\skills\jlc-easyeda-design"
```

**macOS / Linux：**

```bash
mkdir -p "$HOME/.agents/skills"
git clone https://github.com/Ibook000/jlc-easyeda-design.git "$HOME/.agents/skills/jlc-easyeda-design"
```

也可以下载仓库 ZIP，解压后将含有 `SKILL.md` 的整个目录放进技能目录，并命名为 `jlc-easyeda-design`。



## 使用示例

**从需求生成新设计**

```text
先整理我的电压、电流、接口和机械要求。按功能列出型号、立创编号、封装、参数依据和备选。
选型确定后再画原理图。输入在左，输出在右，按模块对齐。用核准的引脚连接表检查网表和 ERC，
确认目标 PCB 后再导入，核对焊盘映射并给出布局预览。
```

显式指定 `$jlc-easyeda-design`，再描述工程、目标和需要保留的部分。

**审核原理图：**

```text
使用 $jlc-easyeda-design 审核当前原理图，检查供电、去耦、启动配置和接口引脚。
先读取实际器件与连接，列出有证据的问题；暂不修改工程。
```

**布局布线与铺铜：**

```text
使用 $jlc-easyeda-design 整理当前 PCB。
保持板框、安装孔和接口位置，先核对电源电流、叠层与关键网络约束，
再调整布局和布线、重建 GND 铺铜，写入并读回设计规则。
完成后报告实际执行的检查和剩余问题。
```

布局整理优先利用已经确认有空间的模块下方，核对器件高度与装配间隙；从焊盘中心出线，
转角优先 45°，清除栅格布线留下的小台阶、重复并线和多余泪滴。
GND 主要依靠连续铺铜，重建后逐个检查地焊盘与过孔是否真正连通。
具体做法见 [布局与线形整理](references/pcb-layout-refinement.md)。

整理后还会检查不同路径拼接处的转角、密集地焊盘的接入空间，并按实际 Gerber 核对每组丝印。
覆盖区外的成组标注保持对齐与明确对应，制造尺寸检查和版面可读性分别验收。

**只补器件值丝印：**

```text
使用 $jlc-easyeda-design 给当前 PCB 的电阻、电容、电感补充实际值丝印。
保留位号与铜层设计，按当前装配版本核对数值，区分顶底面，避免重复标签。
无法放下的器件单独列出，不要静默隐藏。
```

## 丝印清单脚本

脚本从规范化的器件清单生成期望文本，并核对从 EDA 重新读取的标签。它不连接 EDA，也不负责放置文字或检查几何重叠。

在仓库根目录运行：

```bash
python scripts/silkscreen_values.py plan examples/inventory.json --out plan.json
```

示例会生成 `R1 10k`、`C3 100nF` 和 `R8 DNP`。`examples/inventory.json` 是演示数据；实际使用时，应从目标工程和装配版本构建自己的清单，并核实数值来源。

通过 EDA 工具应用标签后，重新读取实际文本、层、可见性及图元 ID，再运行：

```bash
python scripts/silkscreen_values.py audit inventory.json readback.json --out audit.json
```

`inventory.json` 和 `readback.json` 的完整格式见 [silkscreen-data.md](references/silkscreen-data.md)。不要把 `plan.json` 复制成实际读回数据。

| 结果 | 含义 |
| --- | --- |
| `planned` | 文本计划已生成，尚未修改 EDA |
| `passed` | 本次清单的文本、层、可见性和覆盖核对通过 |
| `failed` | 存在缺值、遗漏、旧值、错误层、隐藏、重复或孤立标签等问题 |
| `not_applicable` | 输入范围没有适用的标签，且未发现清单问题 |

命令退出码：`0` 为成功或不适用，`1` 为清单检查发现问题，`2` 为输入或文件错误。清单核对通过后，仍需检查文字尺寸、间距、底面阅读效果和实际导出的丝印 Gerber。

## 规则与验证

执行流程为：读取工程与约束 → 保存可恢复快照 → 小批修改 → 重新读取核对 → 按范围验收。

默认参数集中在 [defaults.json](references/defaults.json)。其中普通信号线宽、间距均为 `0.20 mm`，过孔外径/钻孔为 `0.60/0.30 mm`，用于普通低压 FR-4、1 oz 板的候选起点。使用前应核实器件、实际制造选项和工程约束；电源线宽、差分阻抗等仍需按实际条件计算。

API 返回成功后还要读回核对。ERC、DRC、Gerber 或制造检查未执行时应明确记录；只调整丝印时，验收范围也应对应丝印和本次变更。

## 目录

```text
jlc-easyeda-design/
├── design/                          # 器件选型、原理图绘制、校验及 PCB 交接
├── layout/                          # 独立布局求解器、预览、算例与测试
├── SKILL.md                         # 技能入口与统一流程
├── agents/openai.yaml               # 技能展示与调用配置
├── assets/
│   ├── icon.svg                     # 技能图标
│   └── examples/schematic-keyboard.png # 原理图展示示例
├── examples/inventory.json          # 可运行的演示器件清单
├── references/
│   ├── api-workflow.md              # 官方 CLI 与编辑器 API
│   ├── schematic-rules.md           # 原理图与电气审核
│   ├── pcb-rules.md                 # PCB 布局、布线与铺铜
│   ├── pcb-layout-refinement.md     # 模块下方利用、45° 转角与线形整理
│   ├── silkscreen-rules.md          # 器件值丝印规则
│   ├── silkscreen-data.md           # 脚本输入输出格式
│   ├── verification.md              # 验收与交付检查
│   ├── defaults.json                # 候选默认参数
│   └── sources.md                   # 来源、版本与适用范围
├── scripts/eda_cli.py                # 会话、工程核对、JS 执行、STEP 导出
├── tests/test_eda_cli.py             # CLI 适配回归（不启动 EDA）
├── scripts/silkscreen_values.py     # 丝印文本计划与读回核对
└── LICENSE
```

## 配合另外两个技能

这三个技能可以串起一个硬件产品的制作与展示：

| 阶段 | 技能 | 主要结果 |
| --- | --- | --- |
| 电路设计 | **当前仓库：jlc-easyeda-design** | 原理图、PCB 和工程检查记录 |
| 外壳设计 | [product-enclosure-design](https://github.com/Ibook000/product-enclosure-design) | 装配模型、开孔、分件 STL 与检查报告 |
| 产品展示 | [product-showcase-film](https://github.com/Ibook000/product-showcase-film) | 三维运镜、拆装与功能动效视频 |

外壳与视频技能可独立使用，按任务需要配合。

## 来源与许可

本项目整合并改写了 [jlc-easyeda-pcb-routing](https://github.com/LJ951/jlc-easyeda-pcb-routing) 和 [easyeda-enhanced-schematic-skill](https://github.com/easyeda/easyeda-enhanced-schematic-skill) 的相关工作流程；当前执行路径是官方内置 CLI。具体来源版本与适用范围见 [sources.md](references/sources.md)。

采用 [MIT License](LICENSE)，保留上游版权声明。

#嘉立创EDA AI生态热身赛
