# ☁️ Cyber Slot 雲端遙測數據湖 (Cloud Telemetry & Data Lake) 架構白皮書

本文件詳細闡述《Cyber Slot 賽博龐克拉霸機大數據分析平台》之**方案 A：雲端遙測數據湖**架構設計、實時 ETL 串流機制、批次緩衝限流策略 (Smart Event Batching)、跨裝置大數據即時聚合與生產級網路資安防護。

---

## 1. 系統全景架構圖 (System Topology)

```mermaid
flowchart TB
    subgraph MultiClients["跨球跨裝置客戶端 (Multi-Device Clients)"]
        ClientA["📱 玩家 A (手機端試玩)"]
        ClientB["💻 玩家 B (桌面端試玩)"]
        ClientC["🤖 AI 模擬器 (1000 局批次測試)"]
        ClientD["📊 蒙地卡羅 A/B 實驗節點"]
    end

    subgraph Ingestion["數據攝入與緩衝層 (Ingestion & Throttling)"]
        Logger["📜 TelemetryLogger (本地埋點引擎)"]
        Buffer["⏳ CloudDataLakeEngine (500ms / 25 筆批次緩衝佇列)"]
        Fallback["💾 LocalStorage + BroadcastChannel (離線容錯與展示通道)"]
    end

    subgraph DataLake["🔥 Firebase Firestore 雲端數據湖 (Cloud Data Lake)"]
        ColEvents[("📁 /telemetry_events\n(原始日誌串流 - Append Only)")]
        DocOverview[("📄 /aggregates/overview\n(全域大數據原子累加 KPI)")]
        DocMBTI[("📄 /aggregates/mbti_pool\n(全體使用者 MBTI 樣本庫)")]
        ColBenchmarks[("📁 /benchmarks\n(歷史基準測試報告)")]
    end

    subgraph RealTimeStream["⚡ 實時串流與視覺化 (Real-Time Visualization)"]
        SnapOverview["📡 onSnapshot (Overview)"] --> ExecKPI["👑 Executive KPI Cards (即時跳動)"]
        SnapMBTI["📡 onSnapshot (MBTI Pool)"] --> SeabornPlot["📊 Seaborn 1x3 全球散點雲"]
        SnapLive["📡 onSnapshot (Live Feed)"] --> LiveTicker["🌐 全球玩家即時動態牆"]
    end

    MultiClients --> Logger
    Logger --> Buffer
    Buffer -->|writeBatch| ColEvents
    Buffer -->|FieldValue.increment| DocOverview
    Buffer -->|arrayUnion| DocMBTI
    Buffer -.->|斷網降級| Fallback
    DocOverview --> SnapOverview
    DocMBTI --> SnapMBTI
    ColEvents --> SnapLive
```

---

## 2. 核心架構亮點與技術決策 (Key Architectural Pillars)

### 2.1 高吞吐智慧緩衝佇列 (Smart Event Batching & Throttling)
- **問題挑戰**：當執行 4 大 MBTI 批次模擬 (400 局) 或蒙地卡羅 A/B 實驗 (20,000 局) 時，若每局觸發獨立 HTTP/WebSocket 請求，將造成瀏覽器嚴重卡頓、頻寬耗盡並快速觸碰 Firestore 每秒寫入上限 (Rate Limit)。
- **解決方案**：
  - 設計 `pendingQueue` 緩衝區。
  - 當佇列累積達 **25 筆** 或 閒置超過 **500ms** 時，調用 Firestore `writeBatch` 執行原子提交。
  - 在前端大幅減少 96% 的網路請求次數，達成每秒破千次旋轉的平滑攝入。

### 2.2 全球大數據 O(1) 原子聚合 (Atomic Aggregation)
- **問題挑戰**：若儀表板每次載入需對百萬筆原始事件做 `count()` 或 `sum()`，查詢成本極高且延遲長達數秒。
- **解決方案**：
  - 在 `telemetry_events` 寫入的同一個 Batch 內，使用 Firestore `FieldValue.increment` 同步原子累加 `aggregates/overview` 文檔。
  - KPI 包括：`totalEvents`, `totalSpins`, `realUserSpins`, `botSpins`, `totalBets`, `totalWins`, `ggr`。
  - 全球任何使用者開啟儀表板，只需 **1 次讀取 (O(1) 複雜度)** 即刻獲取全網即時大數據！

### 2.3 雙軌運作與離線優雅降級 (Dual-Mode & Offline Resilience)
- **智慧展示模式 (Mock Cloud Lake)**：
  - 尚未設定 Firebase 憑證時，自動啟動本地展示數據湖。
  - 透過 HTML5 `BroadcastChannel` 實現**同瀏覽器多分頁即時聯動廣播**，完美展示多端同步效果。
- **真實雲端模式 (Live Firestore)**：
  - 填入 Firebase Config 後自動切換，支援 IndexedDB 離線快取與即時連線延遲 (Latency Ping) 監控。

---

## 3. 雲端數據模型 (Data Lake Schema Design)

### 3.1 原始事件集合 (`/telemetry_events/{eventId}`)
```json
{
  "eventId": "evt_1785413215958_k9a2",
  "timestamp": "2026-09-02T07:15:30.123Z",
  "sessionId": "sess_ms6tyywd_klche",
  "eventType": "SPIN_RESULT",
  "mbtiGroup": "ESTP",
  "variant": "CONTROL",
  "spinCount": 42,
  "balance": 1280,
  "betPerLine": 5,
  "totalBet": 100,
  "watermark": 280,
  "isBot": true,
  "payload": {
    "totalWin": 450,
    "winningLinesCount": 3,
    "nearMiss": false,
    "multiplier": 4.5
  },
  "serverReceivedAt": "Timestamp"
}
```

### 3.2 全域即時聚合指標 (`/aggregates/overview`)
```json
{
  "totalEvents": 84210,
  "totalSpins": 38400,
  "realUserSpins": 9200,
  "botSpins": 29200,
  "totalBets": 768000,
  "totalWins": 737280,
  "ggr": 30720,
  "systemRTP": 96.00,
  "activeSessionsCount": 128,
  "lastUpdated": "Timestamp"
}
```

---

## 4. 生產級安全規則 (`firestore.rules`)

1. **不可篡改日誌 (Append-Only / Immutable)**：
   - 原始事件只允許 `create`，嚴格禁止 `update` 與 `delete`，確保稽核紀錄完整性 (Audit Trail Integrity)。
2. **格式與型別強制校驗**：
   - 寫入前檢查必要欄位 (`timestamp`, `sessionId`, `eventType`, `balance`, `totalBet`) 及其數據型態。
3. **無個資洩漏 (GDPR / Privacy by Design)**：
   - 僅收集匿名化的 Session ID、設備解析度與遊戲行為指標，絕不記錄 IP 或個人識別資訊。

---

## 5. 面試與技術彙報重點 (Interview Pitch Points)

- **Q: 為什麼選擇在前端直接接入 Firestore 而非自建 Node.js API Gateway？**
  - *回答*：本專案為高效純靜態 Single-Page Application (可直接部署於 GitHub Pages / Cloudflare Pages / Vercel)。透過 Firestore Client SDK + Security Rules，實現零維運成本、內建全球 CDN 邊緣快取、高並發自動擴展與毫秒級 `onSnapshot` 雙向同步。
- **Q: 當模擬器每秒產生數百次下注時，如何避免觸發 Firestore 寫入限制與成本暴增？**
  - *回答*：採用自研的 `Smart Event Batching` 緩衝引擎，結合 500ms 時間視窗與 25 筆數量門檻進行 `writeBatch` 壓縮寫入，並透過 `FieldValue.increment` 實現 O(1) 聚合計算，有效降低 96% 以上之 API 請求次數與雲端費用。
