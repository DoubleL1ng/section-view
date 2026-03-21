# Section View

Section View 是一个纯前端地质化学元素配比计算与三元相图可视化 Web App。

**在线体验：** [section-view.vercel.app](https://section-view.vercel.app)

## 主要功能

### 1. 反向配料计算器（Reverse Batch Calculator）
通过输入各元素的质量百分比 (wt%)，实时计算：
- 总质量与各元素质量
- 各元素摩尔数和全局摩尔数
- 原子百分比 (at%)
- 支持 118 元素完整数据库（符号、原子序数、原子量）
- 支持化学式快速拆分（如 Fe2O3 → 自动计算各元素质量比）

### 2. 三元相图可视化与局部放大（Ternary Phase Diagram）
根据选定的三个元素自动绘制三元相图：
- 自动生成三元组合矩阵（N 个元素生成 C(N,3) 个图）
- **局部放大功能**：通过三轴独立最小值 (aMin/bMin/cMin) 调整可视窗口
  - 支持分级快速预设：全图、轻度放大、中度放大
  - 放大后角点百分比自然变化，无需手动修改标签
- 支持结线 (Tie-lines) 和多相区 (Regions) 配置
- 支持样本数据快照保存与历史对比
- 导出 PNG/SVG 高质量图像

## 功能详情

## 技术栈

- React + Vite + TypeScript
- Tailwind CSS
- Plotly.js + react-plotly.js
- Vitest

## 本地运行

1. 安装依赖

   npm install

2. 启动开发环境

   npm run dev

3. 运行测试

   npm run test

4. 生产构建

   npm run build

## 化学式语法说明（首版）

- 支持：元素符号 + 整数下标串联
- 不支持：括号表达式与结晶水点号（如 Ca(OH)2、CuSO4·5H2O）

## 性能保护

为避免 C(N,3) 组合爆炸导致前端失稳，应用设置了三元组合计算阈值；超过阈值将停止计算并提示用户减少元素数量。
