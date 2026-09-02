/**
 * TelemetryLogger.js - 事件追蹤與數據持久化引擎
 * 支援 SESSION_START, SPIN_INITIATED, SPIN_RESULT, GAMBLE_DECISION, BET_CHANGE, BALANCE_RESET
 */

import { CloudDataLakeEngine } from './CloudDataLakeEngine.js';

export class TelemetryLogger {
    constructor(storageKey = 'cyberslot_telemetry_logs', cloudEngine = null) {
        this.storageKey = storageKey;
        this.cloudEngine = cloudEngine;
        this.sessionId = this.getOrCreateSessionId();
        this.sessionStartTime = Date.now();
        this.spinCount = 0;
        this.initialBalance = 1000;
        this.mbtiGroup = 'HUMAN';
        this.variant = 'CONTROL';
        this.listeners = [];

        // 初始化或載入現有日誌
        this.logs = this.loadLogs();
        
        // 校正 spinCount
        const spinEvents = this.logs.filter(l => l.eventType === 'SPIN_RESULT');
        this.spinCount = spinEvents.length;
    }

    /**
     * 設定雲端數據湖引擎
     */
    setCloudEngine(cloudEngine) {
        this.cloudEngine = cloudEngine;
    }

    /**
     * 取得或建立 Session ID
     */
    getOrCreateSessionId() {
        let sid = sessionStorage.getItem('cyberslot_session_id');
        if (!sid) {
            sid = 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
            sessionStorage.setItem('cyberslot_session_id', sid);
        }
        return sid;
    }

    /**
     * 載入 LocalStorage 中的日誌
     */
    loadLogs() {
        try {
            const raw = localStorage.getItem(this.storageKey);
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            console.error('Failed to load telemetry logs from localStorage:', e);
            return [];
        }
    }

    /**
     * 儲存日誌至 LocalStorage (自動上限限制 2,000 筆)
     */
    saveLogs() {
        try {
            // 容量維護：超過 2,000 筆時保留最新 2,000 筆
            if (this.logs.length > 2000) {
                this.logs = this.logs.slice(-2000);
            }
            localStorage.setItem(this.storageKey, JSON.stringify(this.logs));
        } catch (e) {
            console.error('Failed to save telemetry logs to localStorage:', e);
        }
    }

    /**
     * 設定當前 Player / Agent 屬性 (MBTI 與 A/B 分組)
     */
    setContext(mbtiGroup = 'HUMAN', variant = 'CONTROL') {
        this.mbtiGroup = mbtiGroup;
        this.variant = variant;
    }

    /**
     * 記錄一筆事件
     * @param {string} eventType 
     * @param {object} payload 
     * @param {object} gameState 包含 balance, betPerLine, totalBet
     */
    logEvent(eventType, payload = {}, gameState = {}) {
        const now = Date.now();
        const currentBalance = gameState.balance !== undefined ? gameState.balance : 1000;
        const betPerLine = gameState.betPerLine || 1;
        const totalBet = gameState.totalBet || 20;

        if (eventType === 'SPIN_RESULT') {
            this.spinCount++;
        }

        const watermark = currentBalance - this.initialBalance;

        const eventRecord = {
            eventId: 'evt_' + now + '_' + Math.random().toString(36).substring(2, 6),
            timestamp: new Date(now).toISOString(),
            timeOffsetMs: now - this.sessionStartTime,
            sessionId: this.sessionId,
            mbtiGroup: this.mbtiGroup,
            variant: this.variant,
            eventType,
            spinCount: this.spinCount,
            balance: currentBalance,
            betPerLine,
            totalBet,
            watermark,
            payload
        };

        this.logs.push(eventRecord);
        this.saveLogs();

        // 雲端遙測數據湖非同步批次緩衝
        if (this.cloudEngine && typeof this.cloudEngine.pushEvent === 'function') {
            this.cloudEngine.pushEvent(eventRecord);
        }

        // 廣播給訂閱者 (即時 UI 監控)
        this.notifyListeners(eventRecord);

        return eventRecord;
    }

    /**
     * 訂閱事件更新
     */
    subscribe(listener) {
        if (typeof listener === 'function') {
            this.listeners.push(listener);
        }
    }

    /**
     * 取消訂閱
     */
    unsubscribe(listener) {
        this.listeners = this.listeners.filter(l => l !== listener);
    }

    /**
     * 廣播事件
     */
    notifyListeners(eventRecord) {
        this.listeners.forEach(listener => {
            try {
                listener(eventRecord, this.logs);
            } catch (e) {
                console.error('Telemetry listener error:', e);
            }
        });
    }

    /**
     * 取得日誌 (支援條件篩選)
     */
    getLogs(filter = {}) {
        return this.logs.filter(log => {
            if (filter.eventType && filter.eventType !== 'ALL' && log.eventType !== filter.eventType) {
                return false;
            }
            if (filter.sessionId && log.sessionId !== filter.sessionId) {
                return false;
            }
            if (filter.mbtiGroup && log.mbtiGroup !== filter.mbtiGroup) {
                return false;
            }
            if (filter.search) {
                const keyword = filter.search.toLowerCase();
                const logStr = JSON.stringify(log).toLowerCase();
                if (!logStr.includes(keyword)) return false;
            }
            return true;
        });
    }

    /**
     * 取得系統統計摘要
     */
    getSummaryStats() {
        const totalEvents = this.logs.length;
        const totalSpins = this.logs.filter(l => l.eventType === 'SPIN_RESULT').length;
        const gambleEvents = this.logs.filter(l => l.eventType === 'GAMBLE_DECISION');
        const gambleWins = gambleEvents.filter(l => l.payload && l.payload.success).length;

        const latestLog = this.logs[this.logs.length - 1];
        const currentBalance = latestLog ? latestLog.balance : 1000;
        const watermark = currentBalance - this.initialBalance;

        // 計算 localStorage 使用容量 (KB)
        const bytes = new Blob([JSON.stringify(this.logs)]).size;
        const storageKB = (bytes / 1024).toFixed(2);

        return {
            totalEvents,
            totalSpins,
            gambleTotal: gambleEvents.length,
            gambleWins,
            currentBalance,
            watermark,
            storageKB
        };
    }

    /**
     * 清除日誌
     */
    clearLogs() {
        this.logs = [];
        this.spinCount = 0;
        localStorage.removeItem(this.storageKey);
        this.notifyListeners(null);
    }

    /**
     * 匯出成 JSON 檔案
     */
    exportJSON() {
        const dataStr = JSON.stringify(this.logs, null, 2);
        const blob = new Blob([dataStr], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const fileName = `telemetry_logs_${this.sessionId}_${Date.now()}.json`;
        
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
    }

    /**
     * 匯出成 CSV 檔案
     */
    exportCSV() {
        if (this.logs.length === 0) {
            alert('目前沒有 Telemetry 日誌可供匯出！');
            return;
        }

        const headers = [
            'Event ID',
            'Timestamp',
            'Session ID',
            'MBTI Group',
            'Variant',
            'Event Type',
            'Spin Count',
            'Balance',
            'Total Bet',
            'Watermark',
            'Payload Details'
        ];

        const rows = this.logs.map(log => {
            const payloadSummary = JSON.stringify(log.payload || {}).replace(/"/g, '""');
            return [
                log.eventId,
                log.timestamp,
                log.sessionId,
                log.mbtiGroup,
                log.variant,
                log.eventType,
                log.spinCount,
                log.balance,
                log.totalBet,
                log.watermark,
                `"${payloadSummary}"`
            ].join(',');
        });

        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\n'); // Add BOM for Excel UTF-8 support
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const fileName = `telemetry_logs_${this.sessionId}_${Date.now()}.csv`;

        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
    }
}
