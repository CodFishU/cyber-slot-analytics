# 🧠 行為心理學、UX 人體工學與莊家營運策略全解 (Behavioral Psychology & UX Strategy Brief)

> **Document Type**: Technical Whitepaper & System Architecture Brief  
> **Target Audience**: Casino Game Providers, Game Studios, Semiconductor Yield Engineers (TSMC), MedTech Analytics Teams  
> **System**: CYBER SLOT Analytics Platform (Dev V1.0)  
> **Author**: Full-Stack & Game Math Analytics Engineer  

---

## 📑 目錄 (Table of Contents)
1. [架構概覽與設計哲學 (System Philosophy)](#1-架構概覽與設計哲學-system-philosophy)
2. [Section I：🕹️ 人體工學與介面 UX 絕對錨定 (Ergonomics & Control Dock UX)](#2-section-i-人體工學與介面-ux-絕對錨定-ergonomics--control-dock-ux)
3. [Section II：🎰 斯金納箱時程與聽牌期待效應 (Skinner Box VR & Near-Miss Dynamics)](#3-section-ii-斯金納箱時程與聽牌期待效應-skinner-box-vr--near-miss-dynamics)
4. [Section III：📈 前景理論、損失趨避與 MBTI 人格代理人 (Prospect Theory & MBTI Agents)](#4-section-iii-前景理論損失趨避與-mbti-人格代理人-prospect-theory--mbti-agents)
5. [Section IV：💼 莊家營運數據矩陣與 A/B 統計檢定 (Casino Operator Analytics & A/B Testing)](#5-section-iv-莊家營運數據矩陣與-ab-統計檢定-casino-operator-analytics--ab-testing)
6. [Section V：🌐 跨領域工程架構與數據通用性分析 (Cross-Domain Engineering Architecture)](#6-section-v-跨領域工程架構與數據通用性分析-cross-domain-engineering-architecture)

---

## 1. 架構概覽與設計哲學 (System Philosophy)

CYBER SLOT Analytics 並非單純的前端拉霸機遊戲，而是一個**結合行為心理學增強、即時遙測 (Real-Time Telemetry Logging)、多代理人動態模擬 (Multi-Agent Monte Carlo Simulation) 與高階 A/B 假說統計檢定 (Welch's t-test)** 的全方位博弈營運與行為科學研究平台。

整個系統以**「莊家 / 運營商視角 (Casino Operator Perspective)」**為核心，透過高精準度的 Telemetry 事件管線，分析玩家在不同心理刺激（如聽牌延遲、翻倍博弈、連續損失）下的決策分佈，進而達到營收利潤與玩家留存率的最佳動態平衡。

```
+-----------------------------------------------------------------------------------+
|                           CYBER SLOT ANALYTICS PLATFORM                           |
+-----------------------------------------------------------------------------------+
|  [Tier 1: GitHub README]       [Tier 2: Interactive Modal]     [Tier 3: Docs Brief]|
|  Executive Hero & Entry        Live App Cyberpunk 4-Tabs       Deep Math & Pitch  |
+-----------------------------------------------------------------------------------+
|                                 APPLICATION CORE                                  |
|  +---------------------+   +---------------------+   +--------------------------+ |
|  |     SlotEngine      |-->|   TelemetryLogger   |-->|     ExecutiveEngine      | |
|  | (5x3 Reels, 20-Line)|   | (Multi-Source Logs) |   | (House Margin, Depletion)| |
|  +---------------------+   +---------------------+   +--------------------------+ |
|             |                         |                           |               |
|             v                         v                           v               |
|  +---------------------+   +---------------------+   +--------------------------+ |
|  |   MBTIPlayerAgent   |   |   ABTestingEngine   |   | Chart.js / Seaborn Views | |
|  | (ESTP/INTJ/ISFP/ENFP|   | (Welch's t-test, CI)|   | (1x3 Subplots, Trajectory| |
|  +---------------------+   +---------------------+   +--------------------------+ |
+-----------------------------------------------------------------------------------+
```

---

## 2. Section I：🕹️ 人體工學與介面 UX 絕對錨定 (Ergonomics & Control Dock UX)

在博弈與手遊產業中，**控制區的流暢度與人體工學穩定性直接決定了玩家的旋轉頻率 (Spins Per Minute, SPM) 與流失率 (Drop-off Rate)**。

### 1. Fixed Control Dock & 0-Displacement 絕對錨定
- **問題痛點**：傳統 Slot 機台在觸發中獎或開啟翻倍博弈 (Gamble 50/50) 時，介面常因動態插入 DOM 元素而產生高度抖動 (Layout Shift / CLS)，導致玩家原本按壓 `SPIN` 按鈕的手指或滑鼠指標偏離，產生誤觸與心流中斷 (Flow Disruption)。
- **架構解決方案**：
  - 將 `#status-zone` 嚴格鎖定最小高度 `min-height: 125px;`。
  - 當玩家獲勝開啟 Gamble 50/50 雙倍博弈時，Gamble 控制卡與一般狀態公告欄在原位進行平滑淡入/淡出替換 (`transition: opacity 0.25s ease`)。
  - 下方的 `SPIN` 主操作按鈕、加減注按鈕與自動旋轉 (Auto Spin) 座標維持 **100% 絕對零位移**，支援玩家毫秒級連續下注。

### 2. 視覺對比階層與微交互回饋 (Visual Feedback & Heartbeat)
- **資訊層級**：以高對比度的賽博龐克霓虹色彩區隔狀態（綠色代表獲利/正向刺激、金色代表累積高額餘額、粉紅色代表博弈與風險警告）。
- **觸覺與聽覺代償**：在 Web 環境中透過按鈕的 `:active` 縮放微動畫 (`transform: translateY(2px) scale(0.98)`) 與發光陰影脈動 (`box-shadow: 0 0 25px var(--accent-neon-cyan)`)，提供明確的操作確認回饋。

---

## 3. Section II：🎰 斯金納箱時程與聽牌期待效應 (Skinner Box VR & Near-Miss Dynamics)

### 1. 變動比率增強時程 (Variable Ratio, VR Schedule)
行為心理學家 B.F. Skinner 發現，相對於固定比率 (FR) 或固定時距 (FI)，**變動比率增強時程 (Variable Ratio Schedule)** 能引發生物體最高頻率、最持久且最抗消退 (Extinction-Resistant) 的行為反應。
- 在 CYBER SLOT 數學模型中，基礎中獎率被調諧為非週期性的隨機分佈，透過隨機間隔的小額回報與偶發性大獎，使玩家大腦的多巴胺 (Dopamine) 基礎水平維持在持續期待的興奮狀態。

### 2. 聽牌期待與多段軸輪減速機制 (Near-Miss Deceleration Dynamics)
- **心理學原理 (Near-Miss Effect)**：當玩家「差一個符號就中大獎」（如前 2 軸均出現高賠率 🤖 賽博頭盔，第 3 軸卻擦身而過）時，大腦神經影像顯示其獎勵迴路活化程度**幾乎等同於真實中獎**，從而刺激玩家進行「再試一次」的強烈下注衝動。
- **動態減速演算法 (Dynamic Deceleration Curve)**：
  - 標準旋轉：5 軸均勻減速，整體動畫時長約 1.0 秒。
  - 聽牌觸發：當第 1、2 軸判定有連線可能時，第 3、4、5 軸的停止時間動態遞延 (`delay: 1.2s -> 1.8s -> 2.4s`)，配合高亮發光光暈，極大化懸念 (Suspense) 累積與心流沈浸。

---

## 4. Section III：📈 前景理論、損失趨避與 MBTI 人格代理人 (Prospect Theory & MBTI Agents)

### 1. 康納曼與特沃斯基前景理論 (Kahneman & Tversky's Prospect Theory)
- **損失趨避 (Loss Aversion)**：價值函數呈非對稱 S 型，$v(-x) > |v(x)|$，個體對損失的心理痛苦約為同等金額獲利的 2 至 2.5 倍。
- **風險尋求 (Risk-Seeking in Loss Domain)**：當玩家陷入虧損時，會傾向追求高風險策略以求迅速回本（沉沒成本謬誤與追本心理）。
- **Gamble 50/50 雙倍博弈設計**：在小額獲利後提供「紅/黑猜牌」機會，利用「獲利是憑空得到的 (House Money Effect)」之心理帳戶效應，大幅提升玩家接受高風險博弈的意願。

### 2. 4 大 MBTI 人格代理人決策模型 (Agent Behavioral Matrix)

本系統建立以行為特徵驅動的 4 類動態 AI 代理人，透過 Monte Carlo 模擬產出真實的群體博弈行為：

| MBTI 人格族群 | 行為特徵與下注策略 | 雙倍博弈 (Gamble) 觸發率 | 停損 / 停利紀律 | 莊家淨收益評估 (House Yield) |
| :--- | :--- | :---: | :---: | :--- |
| **⚡ ESTP (冒險家)** | 衝動型、追求極致刺激、連續虧損時觸發翻倍追本 (Martingale) | **75%** (最高) | 極弱 (傾向玩到破產清盤) | 🌟 **莊家最高利潤族群 (Top House Yield)** |
| **🎯 INTJ (戰略家)** | 理性計算、依總本金 2% 動態縮放線注、精算期望值 | **15%** (僅假贏補償) | 強 (40% 停損 / 250% 停利) | 🛡️ **高存活局數客群 (High Time-on-Device)** |
| **🛡️ ISTJ (守護者)** | 嚴謹紀律導向、固定最小底注 ($1)、零賭博原則 | **0%** (零博弈) | 極強 (20% 停損 / 130% 停利) | ⚖️ **極低破產率保守族群** |
| **🌊 ENFP (探索家)** | 熱手順勢加碼 (Reverse Martingale)、賭場錢效應驅使博弈 | **50%** (中偏高) | 中弱 (50% 停損 / 200% 停利) | 📈 **高旋轉次數貢獻者 (High SPM)** |

---

## 5. Section IV：💼 莊家營運數據矩陣與 A/B 統計檢定 (Casino Operator Analytics & A/B Testing)

### 1. 莊家視角核心財務指標 (Casino Operator Financial Metrics)
1. **莊家淨收益率 % (House Net Margin %)**:
   $$\text{House Net Margin \%} = -\text{Player ROI \%} = \frac{\text{Total Bets} - \text{Total Payouts}}{\text{Total Bets}} \times 100\%$$
   正值直接代表莊家毛利 (Gross Gaming Revenue, GGR) 佔比。
2. **玩家籌碼清盤率 % (Player Depletion Rate, 95% CI)**:
   $$\text{Depletion Rate} = \frac{\text{Depleted Players}}{\text{Total Simulated Players}} \times 100\% \quad \left( \pm 1.96 \sqrt{\frac{p(1-p)}{N}} \right)$$
   評估不同機台參數對玩家洗淨與留存的風控效率。
3. **Gamble 莊家勝率 % (House Gamble Win Rate)**:
   監控 50/50 雙倍對決中莊家的實際勝率與期望值偏差 ($\Delta \text{EV}$)。

### 2. 等 RTP 波動度 A/B 假說檢定引擎 (Iso-RTP Volatility Test & Welch's t-test)
- 嚴格控制兩組底層理論 RTP 皆為 **96.00%**（消除莊家優勢干擾變數），純粹針對輪帶結構與波動度進行 A/B 實驗：
  - **Variant A (對照組 - 低波動標準模型 `STANDARD_96`)**: 理論 RTP 96.00%, 5 軸對稱輪帶, 單線標準差 $\sigma = 7.19$, 高中獎率與高假贏率 (LDW)。
  - **Variant B (實驗組 - 高波動咽喉模型 `HIGH_VOLATILITY_96`)**: 理論 RTP 96.00%, 第 3 軸咽喉收緊 + 第 4/5 軸 Wild 權重翻倍 + 3,000x 頭獎, 單線標準差 $\sigma = 13.47$。
- **統計檢定實作**：使用 **Welch's t-test (不對等變異數雙尾 t 檢定，含 Hill's 自由度 $\nu$ 轉換)** 計算統計量 $t$ 與 $p$-value：
  $$t = \frac{\bar{X}_A - \bar{X}_B}{\sqrt{\frac{s_A^2}{N_A} + \frac{s_B^2}{N_B}}}$$
  自由度採用 Welch–Satterthwaite 公式精確校正。當 $p < 0.05$ 時標記為具備統計顯著性 (Statistically Significant)。

### 3. 全局數據池與純淨防護網 (Global Pool Guard)
- 建立 `cyberslot_mbti_global_pool` (LocalStorage 持久化，上限 5,000 筆樣本)。
- **Filter Guard 機制**：嚴格隔絕手動試玩 (`excludedFromGlobalPool: true`) 與未完成中途離開紀錄，確保 Seaborn 1x3 獨立子圖分析之樣本 100% 具備學術級純淨度。

---

## 6. Section V：🌐 跨領域工程架構與數據通用性分析 (Cross-Domain Engineering Architecture & Data Scalability)

CYBER SLOT Analytics 平台所建立的高精度遙測管線、統計假說檢定引擎與 Monte Carlo 隨機模擬架構，具備高度通用性與模組化特性，可無縫遷移至四大高科技與數據密集型產業：

### 🎯 1. 博弈與 iGaming 產業 (Slot Math / Casino Operator)
- **架構映射**：
  - **核心指標管線**：統一建立 House Net Margin、實測 RTP 與玩家籌碼清盤率 (Depletion Rate) 之實時監控體系。
  - **客群 LTV 預測**：透過 4 類 MBTI 代理人進行百萬局 Monte Carlo 模擬，在遊戲上線前量化預測不同偏好客群的生命週期價值 (LTV) 與洗碼量。
  - **合規審計 (Audit Trail)**：所有旋轉與雙倍博弈皆產出結構化 Telemetry JSON 審計日誌，完全符合國際博弈合規標準 (GLI-19)。

### 🎮 2. 一般遊戲開發與手遊 (Game Dev / Live-Ops Monetization)
- **架構映射**：
  - **心流增強時程**：將斯金納箱的變動比率時程 (VR Schedule) 與聽牌期待效應 (Near-Miss) 數位化，有效提升玩家的 Session 長度與黏著度。
  - **0-Displacement 人體工學**：控制區採用 0 CLS 絕對錨定設計，保證玩家在高頻連點操作下的心流不中斷。
  - **數據驅動 Live-Ops**：A/B 測試引擎支援在線動態調整轉蛋 (Gacha) 掉落率與視覺懸念時程，並以 Welch's t-test 驗證付費轉換率提升幅度。

### 🏭 3. 台積電 / 半導體製造業 (TSMC / Semiconductor Yield & Process Engineering)
- **架構映射**：
  - **統計製程管制 (SPC) 與良率最佳化 (Yield Optimization)**：機台的莊家勝率與清盤率控制，在數學本質上直接映射至**統計製程管制 (SPC)** 與**良率最佳化 (Yield)** 矩陣。
  - **製程變異檢定 (Welch's t-test)**：A/B 檢定引擎採用 **Welch's t-test** 與 95% 信賴區間，精確評估製程條件調整（如 Variant A vs Variant B）是否產生統計顯著改善，嚴格杜絕 Type I / Type II 決策風險。
  - **Monte Carlo 邊界條件模擬**：透過多代理人隨機模擬預先在沙盒中驗證極端邊界條件 (Boundary Testing)，邏輯完全對應晶圓缺陷分佈模擬與產線負載預測。

### 🏥 4. 生醫科技與健康數據 AI (MedTech / Healthcare Telemetry)
- **架構映射**：
  - **高精度時序遙測管線**：高效 Telemetry 追蹤架構可直接套用於穿戴裝置或遠距醫療的患者行為時序日誌收集。
  - **患者風險階層化 (Patient Risk Stratification)**：人格分群模擬能轉換為患者遵從度與風險階層化模型，精準預測不同群體在治療歷程中的反應。
  - **臨床試驗 A/B 檢定與資料防護**：嚴格的數據純淨隔離網 (Filter Guard) 與標準化輸出，滿足臨床試驗 A/B 對照分析與醫療數據治理規範。

---

> 💡 **結語**：CYBER SLOT Analytics 完美展現了「以行為科學驅動產品體驗，以統計學與數學模型驗證系統價值」的高階工程架構思維！
