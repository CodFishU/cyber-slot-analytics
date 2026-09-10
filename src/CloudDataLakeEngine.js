/**
 * CloudDataLakeEngine.js - 雲端遙測數據湖核心引擎 (Cloud Telemetry & Data Lake Engine)
 * 支援 Firebase Firestore 即時 NoSQL 數據庫整合、高效事件緩衝批次上傳 (Smart Event Batching)、
 * 全域即時原子累加聚合 (Global Atomic Aggregation with FieldValue.increment)、
 * 跨裝置/跨分頁即時動態同步 (Real-time onSnapshot & BroadcastChannel) 與離線容錯降級。
 */

import { getFirebaseConfig, getCloudMode, setCloudMode, isCustomFirebaseConfigured } from './firebaseConfig.js';

export class CloudDataLakeEngine {
    constructor() {
        this.mode = getCloudMode(); // 'live' | 'mock'
        this.firebaseApp = null;
        this.db = null;
        this.isConnected = false;
        this.latencyMs = 0;
        this.totalUploadedEvents = 0;
        this.pendingQueue = [];
        this.flushTimer = null;
        this.flushIntervalMs = 500; // 500ms 緩衝
        this.batchThreshold = 25;   // 達 25 筆立即 flush
        
        this.overviewListeners = [];
        this.liveFeedListeners = [];
        this.mbtiPoolListeners = [];
        this.statusListeners = [];

        this.recentLiveFeed = [];
        this.cachedCloudOverview = null;

        // 跨分頁 Mock 廣播通道 (用於離線展示與無 Firebase Key 時之多端同步模擬)
        this.broadcastChannel = typeof BroadcastChannel !== 'undefined' 
            ? new BroadcastChannel('cyberslot_cloud_lake_sync') 
            : null;

        this.setupBroadcastChannel();
        this.init();
    }

    /**
     * 初始化 Firebase 連線或本地 Mock 數據湖
     */
    async init() {
        this.mode = getCloudMode();

        if (this.mode === 'live') {
            const success = await this.initFirebase();
            if (!success) {
                console.warn('[CloudDataLake] Firebase 初始化失敗或未配置憑證，自動降級為展示數據湖 (Mock Cloud Lake)');
                this.initMockMode();
            }
        } else {
            this.initMockMode();
        }

        this.notifyStatusChange();
    }

    /**
     * 初始化 Firebase SDK 與 Firestore 實例
     */
    async initFirebase() {
        try {
            if (typeof window === 'undefined' || !window.firebase) {
                console.warn('[CloudDataLake] 未偵測到 window.firebase SDK');
                return false;
            }

            const config = getFirebaseConfig();
            if (!config || !config.projectId || config.apiKey.includes('DEMO_KEY')) {
                // 尚未填寫真實 API Key
                return false;
            }

            // 初始化或復用 Firebase App
            if (!firebase.apps || firebase.apps.length === 0) {
                this.firebaseApp = firebase.initializeApp(config);
            } else {
                this.firebaseApp = firebase.apps[0];
            }

            this.db = firebase.firestore();

            // 啟用離線快取同步 (忽略已啟用之警告)
            try {
                await this.db.enablePersistence({ synchronizeTabs: true });
            } catch (err) {
                if (err.code !== 'failed-precondition' && err.code !== 'unimplemented') {
                    console.warn('[CloudDataLake] Firestore persistence warning:', err);
                }
            }

            this.isConnected = true;
            this.mode = 'live';
            console.log(`[CloudDataLake] 🔥 Firebase Firestore 數據湖已成功連接! Project: ${config.projectId}`);

            // 掛載即時監聽器
            this.setupFirestoreListeners();
            this.pingCloud();

            return true;
        } catch (e) {
            console.error('[CloudDataLake] Firebase 初始化異常:', e);
            this.isConnected = false;
            return false;
        }
    }

    /**
     * 初始化本地展示數據湖 (Mock Mode + BroadcastChannel 跨分頁同步)
     */
    initMockMode() {
        this.mode = 'mock';
        this.isConnected = true;
        this.cachedCloudOverview = this.loadMockOverview();
        this.recentLiveFeed = this.loadMockLiveFeed();
        console.log('[CloudDataLake] 🌐 智慧展示數據湖 (Mock Data Lake & Multi-Tab Broadcast) 已啟動');
    }

    /**
     * 設定跨分頁廣播監聽
     */
    setupBroadcastChannel() {
        if (!this.broadcastChannel) return;
        this.broadcastChannel.onmessage = (event) => {
            const data = event.data;
            if (!data || !data.type) return;

            if (data.type === 'CLOUD_EVENT_BATCH') {
                if (data.events && Array.isArray(data.events)) {
                    this.appendLiveFeed(data.events);
                }
                if (data.overview) {
                    this.cachedCloudOverview = data.overview;
                    this.notifyOverview(data.overview);
                }
            } else if (data.type === 'CLOUD_MBTI_SYNC') {
                if (data.records && Array.isArray(data.records)) {
                    this.notifyMBTIPool(data.records);
                }
            } else if (data.type === 'CLOUD_RESET') {
                this.cachedCloudOverview = data.overview;
                this.recentLiveFeed = [];
                this.pendingQueue = [];
                this.totalUploadedEvents = 0;
                this.notifyOverview(data.overview);
                this.notifyLiveFeed([]);
                this.notifyMBTIPool([]);
                this.notifyStatusChange();
            }
        };
    }

    /**
     * 掛載 Firestore Real-time Snapshot 監聽器
     */
    setupFirestoreListeners() {
        if (!this.db || this.mode !== 'live') return;

        // 1. 監聽全域 KPI 指標 (aggregates/overview)
        try {
            this.db.collection('aggregates').doc('overview').onSnapshot(doc => {
                if (doc.exists) {
                    const data = doc.data();
                    this.cachedCloudOverview = data;
                    this.notifyOverview(data);
                } else {
                    // 若文檔不存在則自動建立初始骨架
                    this.seedFirestoreOverview();
                }
            }, err => {
                console.warn('[CloudDataLake] Overview Snapshot Error:', err);
            });
        } catch (e) {
            console.error('[CloudDataLake] 監聽 aggregates/overview 失敗:', e);
        }

        // 2. 監聽最新即時重大事件串流 (限重要中獎、Gamble 與實驗事件)
        try {
            this.db.collection('telemetry_events')
                .orderBy('timestamp', 'desc')
                .limit(25)
                .onSnapshot(snapshot => {
                    const rawEvents = [];
                    snapshot.forEach(doc => rawEvents.push(doc.data()));
                    const filtered = rawEvents.filter(e => this.isSignificantLiveEvent(e)).slice(0, 15);
                    this.recentLiveFeed = filtered;
                    this.notifyLiveFeed(filtered);
                }, err => {
                    console.warn('[CloudDataLake] Live Feed Snapshot Error:', err);
                });
        } catch (e) {
            console.error('[CloudDataLake] 監聽 telemetry_events 失敗:', e);
        }

        // 3. 監聽 MBTI 全域大數據池 (aggregates/mbti_pool)
        try {
            this.db.collection('aggregates').doc('mbti_pool').onSnapshot(doc => {
                if (doc.exists) {
                    const data = doc.data();
                    if (data && Array.isArray(data.samples)) {
                        this.notifyMBTIPool(data.samples);
                    }
                }
            }, err => {
                console.warn('[CloudDataLake] MBTI Pool Snapshot Error:', err);
            });
        } catch (e) {
            console.error('[CloudDataLake] 監聽 aggregates/mbti_pool 失敗:', e);
        }
    }

    /**
     * 初始化 Firestore 全域大數據文檔骨架
     */
    async seedFirestoreOverview() {
        if (!this.db) return;
        try {
            const initial = {
                totalEvents: 0,
                totalSpins: 0,
                realUserSpins: 0,
                botSpins: 0,
                totalBets: 0,
                totalWins: 0,
                ggr: 0,
                systemRTP: 96.0,
                activeSessionsCount: 1,
                lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
            };
            await this.db.collection('aggregates').doc('overview').set(initial, { merge: true });
        } catch (e) {
            console.warn('[CloudDataLake] Seed Overview Error:', e);
        }
    }

    /**
     * 接收並緩衝 Telemetry 事件 (Smart Event Batching)
     * @param {object} eventRecord 
     */
    pushEvent(eventRecord) {
        if (!eventRecord) return;

        this.pendingQueue.push(eventRecord);

        // 如果佇列累積超過門檻，立即批次寫入；否則 500ms 內防抖寫入
        if (this.pendingQueue.length >= this.batchThreshold) {
            this.flush();
        } else {
            if (this.flushTimer) clearTimeout(this.flushTimer);
            this.flushTimer = setTimeout(() => this.flush(), this.flushIntervalMs);
        }
    }

    /**
     * 執行批次上傳 (Flush Event Queue)
     */
    async flush() {
        if (this.flushTimer) {
            clearTimeout(this.flushTimer);
            this.flushTimer = null;
        }

        if (this.pendingQueue.length === 0) return;

        const batchEvents = [...this.pendingQueue];
        this.pendingQueue = [];

        this.totalUploadedEvents += batchEvents.length;

        if (this.mode === 'live' && this.db && window.firebase) {
            await this.flushToFirebase(batchEvents);
        } else {
            this.flushToMock(batchEvents);
        }

        this.notifyStatusChange();
    }

    /**
     * 寫入 Firebase Firestore (使用 writeBatch + FieldValue.increment 原子累加)
     */
    async flushToFirebase(events) {
        try {
            const batch = this.db.batch();
            const eventsCol = this.db.collection('telemetry_events');

            let deltaBets = 0;
            let deltaWins = 0;
            let deltaSpins = 0;
            let deltaRealSpins = 0;
            let deltaBotSpins = 0;

            events.forEach(evt => {
                const docRef = eventsCol.doc(evt.eventId || ('evt_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6)));
                batch.set(docRef, {
                    ...evt,
                    serverReceivedAt: firebase.firestore.FieldValue.serverTimestamp()
                });

                if (evt.eventType === 'SPIN_RESULT') {
                    deltaSpins++;
                    const bet = (evt.payload && evt.payload.totalBet) || evt.totalBet || 0;
                    const win = (evt.payload && evt.payload.totalWin) || 0;
                    deltaBets += bet;
                    deltaWins += win;

                    if (evt.isBot || (evt.payload && evt.payload.isBot)) {
                        deltaBotSpins++;
                    } else {
                        deltaRealSpins++;
                    }
                }
            });

            // 原子更新 aggregates/overview 文檔
            const overviewRef = this.db.collection('aggregates').doc('overview');
            const inc = firebase.firestore.FieldValue.increment;

            batch.set(overviewRef, {
                totalEvents: inc(events.length),
                totalSpins: inc(deltaSpins),
                realUserSpins: inc(deltaRealSpins),
                botSpins: inc(deltaBotSpins),
                totalBets: inc(deltaBets),
                totalWins: inc(deltaWins),
                ggr: inc(deltaBets - deltaWins),
                lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
            }, { merge: true });

            await batch.commit();
        } catch (e) {
            console.error('[CloudDataLake] Firebase 批次寫入失敗，轉存本機快取:', e);
            this.flushToMock(events);
        }
    }

    /**
     * 寫入本地 Mock 數據湖與跨分頁廣播
     */
    flushToMock(events) {
        let overview = this.loadMockOverview();

        let deltaBets = 0;
        let deltaWins = 0;
        let deltaSpins = 0;
        let deltaRealSpins = 0;
        let deltaBotSpins = 0;

        events.forEach(evt => {
            if (evt.eventType === 'SPIN_RESULT') {
                deltaSpins++;
                const bet = (evt.payload && evt.payload.totalBet) || evt.totalBet || 0;
                const win = (evt.payload && evt.payload.totalWin) || 0;
                deltaBets += bet;
                deltaWins += win;

                if (evt.isBot || (evt.payload && evt.payload.isBot)) {
                    deltaBotSpins++;
                } else {
                    deltaRealSpins++;
                }
            }
        });

        overview.totalEvents = (overview.totalEvents || 0) + events.length;
        overview.totalSpins = (overview.totalSpins || 0) + deltaSpins;
        overview.realUserSpins = (overview.realUserSpins || 0) + deltaRealSpins;
        overview.botSpins = (overview.botSpins || 0) + deltaBotSpins;
        overview.totalBets = (overview.totalBets || 0) + deltaBets;
        overview.totalWins = (overview.totalWins || 0) + deltaWins;
        overview.ggr = (overview.ggr || 0) + (deltaBets - deltaWins);
        overview.systemRTP = overview.totalBets > 0 
            ? parseFloat(((overview.totalWins / overview.totalBets) * 100).toFixed(2)) 
            : 96.0;
        overview.lastUpdated = new Date().toISOString();

        this.saveMockOverview(overview);
        this.cachedCloudOverview = overview;

        this.appendLiveFeed(events);
        this.notifyOverview(overview);

        // 跨分頁廣播
        if (this.broadcastChannel) {
            try {
                this.broadcastChannel.postMessage({
                    type: 'CLOUD_EVENT_BATCH',
                    events,
                    overview
                });
            } catch (err) {
                // ignore
            }
        }
    }

    /**
     * 儲存與同步 MBTI 模擬數據池至雲端
     */
    async syncMBTIPoolToCloud(playerRecords) {
        if (!Array.isArray(playerRecords) || playerRecords.length === 0) return;

        // 排除非完整與手動離場數據
        const validRecords = playerRecords.filter(r => r && !r.isAbandoned && !r.isUnfinished && !r.excludedFromGlobalPool);
        if (validRecords.length === 0) return;

        if (this.mode === 'live' && this.db && window.firebase) {
            try {
                const poolRef = this.db.collection('aggregates').doc('mbti_pool');
                await poolRef.set({
                    samples: firebase.firestore.FieldValue.arrayUnion(...validRecords),
                    lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
                }, { merge: true });
                console.log(`[CloudDataLake] ☁️ 已成功同步 ${validRecords.length} 筆 MBTI 樣本至 Firestore 雲端大數據池`);
            } catch (e) {
                console.warn('[CloudDataLake] 同步 MBTI 數據至 Firestore 失敗，使用本地備援:', e);
                this.syncMockMBTIPool(validRecords);
            }
        } else {
            this.syncMockMBTIPool(validRecords);
        }
    }

    /**
     * 本地 Mock MBTI 數據池同步
     */
    syncMockMBTIPool(validRecords) {
        let pool = this.loadMockMBTIPool();
        pool = pool.concat(validRecords);
        if (pool.length > 5000) pool = pool.slice(-5000);
        localStorage.setItem('cyberslot_mock_cloud_mbti_pool', JSON.stringify(pool));
        this.notifyMBTIPool(pool);

        if (this.broadcastChannel) {
            this.broadcastChannel.postMessage({
                type: 'CLOUD_MBTI_SYNC',
                records: validRecords
            });
        }
    }

    /**
     * 載入雲端/本地 MBTI 數據池
     */
    async fetchCloudMBTIPool() {
        if (this.mode === 'live' && this.db) {
            try {
                const doc = await this.db.collection('aggregates').doc('mbti_pool').get();
                if (doc.exists && Array.isArray(doc.data().samples)) {
                    return doc.data().samples;
                }
            } catch (e) {
                console.warn('[CloudDataLake] 拉取 Firestore MBTI 數據池失敗:', e);
            }
        }
        return this.loadMockMBTIPool();
    }

    /**
     * 重置本地展示數據湖 (Reset Mock Lake - 僅影響本機離線展示與多分頁同步，絕不觸碰遠端 Firebase)
     */
    resetMockDataLake() {
        const zeroMockOverview = {
            totalEvents: 0,
            totalSpins: 0,
            realUserSpins: 0,
            botSpins: 0,
            totalBets: 0,
            totalWins: 0,
            ggr: 0,
            systemRTP: 96.0,
            activeSessionsCount: 1,
            lastUpdated: new Date().toISOString()
        };

        this.saveMockOverview(zeroMockOverview);
        this.cachedCloudOverview = zeroMockOverview;
        localStorage.setItem('cyberslot_mock_cloud_mbti_pool', JSON.stringify([]));
        this.recentLiveFeed = [];
        this.pendingQueue = [];
        this.totalUploadedEvents = 0;

        // 通知所有訂閱者更新
        this.notifyOverview(zeroMockOverview);
        this.notifyLiveFeed([]);
        this.notifyMBTIPool([]);
        this.notifyStatusChange();

        // 跨分頁 BroadcastChannel 同步重置
        if (this.broadcastChannel) {
            try {
                this.broadcastChannel.postMessage({
                    type: 'CLOUD_RESET',
                    overview: zeroMockOverview
                });
            } catch (err) {}
        }

        return {
            success: true,
            overview: zeroMockOverview
        };
    }

    /**
     * 測試雲端連線延遲 (Ping)
     */
    async pingCloud() {
        const start = Date.now();
        this.lastErrorReason = null;

        if (this.mode === 'live' && this.db) {
            try {
                const doc = await this.db.collection('aggregates').doc('overview').get();
                this.latencyMs = Math.max(5, Date.now() - start);
                this.isConnected = true;
                this.lastErrorReason = null;

                if (!doc.exists) {
                    await this.seedFirestoreOverview();
                }
            } catch (e) {
                console.warn('[CloudDataLake] Ping 失敗原因:', e);
                this.latencyMs = 0;
                this.isConnected = false;
                
                const errCode = e.code || '';
                const errMsg = e.message || '';

                if (errCode === 'not-found' || errMsg.includes('does not exist')) {
                    this.lastErrorReason = '尚未在 Firebase Console 建立 Firestore Database。請先點擊「建立資料庫」！';
                } else if (errCode === 'permission-denied' || errMsg.includes('Missing or insufficient permissions')) {
                    this.lastErrorReason = 'Firestore 安全規則阻擋讀取。請至 Firebase Console -> Rules 貼上 firestore.rules 或啟用測試模式！';
                } else if (errCode === 'unavailable' || errMsg.includes('offline')) {
                    this.lastErrorReason = '網路無法連線至 Google Firestore 伺服器，或資料庫剛建立仍在佈署中。';
                } else {
                    this.lastErrorReason = errMsg || '連線失敗';
                }
            }
        } else {
            this.latencyMs = 2; // 本地模擬延遲 ~2ms
            this.isConnected = true;
            this.lastErrorReason = null;
        }

        this.notifyStatusChange();
        return { isConnected: this.isConnected, latencyMs: this.latencyMs, error: this.lastErrorReason };
    }

    /**
     * 判斷是否為高價值重大營運/玩家事件 (過濾掉普通未中獎下注與繁雜底層埋點)
     */
    isSignificantLiveEvent(evt) {
        if (!evt) return false;
        const type = evt.eventType;
        const payload = evt.payload || {};

        if (type === 'SPIN_RESULT') {
            const win = payload.totalWin || 0;
            const nearMiss = payload.nearMiss;
            // 僅在中獎派彩 (Win > 0) 或 觸發聽牌近失 (Near-Miss) 時納入動態牆
            return win > 0 || !!nearMiss;
        }

        if (type === 'GAMBLE_DECISION') {
            return true; // 雙倍博弈翻倍與扣款
        }

        if (type === 'AB_EXPERIMENT_COMPLETED' || type === 'BENCHMARK_COMPLETED') {
            return true; // 蒙地卡羅 A/B 實驗或全系統基準測試完成
        }

        if (type === 'SIMULATION_COMPLETED') {
            return true;
        }

        return false;
    }

    /**
     * 加入最新重大 Live Feed (保留最新 15 筆高價值事件)
     */
    appendLiveFeed(newEvents) {
        if (!Array.isArray(newEvents) || newEvents.length === 0) return;
        const significant = newEvents.filter(e => this.isSignificantLiveEvent(e));
        if (significant.length === 0) return;

        const sorted = [...significant, ...this.recentLiveFeed].slice(0, 15);
        this.recentLiveFeed = sorted;
        this.notifyLiveFeed(sorted);
    }

    // ========== 訂閱與事件廣播 ==========

    subscribeOverview(listener) {
        if (typeof listener === 'function') {
            this.overviewListeners.push(listener);
            if (this.cachedCloudOverview) listener(this.cachedCloudOverview);
        }
    }

    subscribeLiveFeed(listener) {
        if (typeof listener === 'function') {
            this.liveFeedListeners.push(listener);
            if (this.recentLiveFeed.length > 0) listener(this.recentLiveFeed);
        }
    }

    subscribeMBTIPool(listener) {
        if (typeof listener === 'function') {
            this.mbtiPoolListeners.push(listener);
        }
    }

    subscribeStatus(listener) {
        if (typeof listener === 'function') {
            this.statusListeners.push(listener);
            listener(this.getConnectionStatus());
        }
    }

    notifyOverview(data) {
        this.overviewListeners.forEach(cb => {
            try { cb(data); } catch (e) { console.error(e); }
        });
    }

    notifyLiveFeed(events) {
        this.liveFeedListeners.forEach(cb => {
            try { cb(events); } catch (e) { console.error(e); }
        });
    }

    notifyMBTIPool(samples) {
        this.mbtiPoolListeners.forEach(cb => {
            try { cb(samples); } catch (e) { console.error(e); }
        });
    }

    notifyStatusChange() {
        const status = this.getConnectionStatus();
        this.statusListeners.forEach(cb => {
            try { cb(status); } catch (e) { console.error(e); }
        });
    }

    /**
     * 取得連線與數據湖狀態
     */
    getConnectionStatus() {
        const config = getFirebaseConfig();
        const isCustom = isCustomFirebaseConfigured();
        return {
            mode: this.mode, // 'live' | 'mock'
            isCustomConfig: isCustom,
            isConnected: this.isConnected,
            latencyMs: this.latencyMs,
            errorReason: this.lastErrorReason,
            pendingQueueCount: this.pendingQueue.length,
            totalUploaded: this.totalUploadedEvents,
            projectId: isCustom ? config.projectId : (config ? config.projectId : 'cyber-slot-analytics')
        };
    }

    // ========== 本地 Mock 數據輔助 ==========

    loadMockOverview() {
        try {
            const raw = localStorage.getItem('cyberslot_mock_cloud_overview');
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        return {
            totalEvents: 0,
            totalSpins: 0,
            realUserSpins: 0,
            botSpins: 0,
            totalBets: 0,
            totalWins: 0,
            ggr: 0,
            systemRTP: 96.0,
            activeSessionsCount: 1,
            lastUpdated: new Date().toISOString()
        };
    }

    saveMockOverview(overview) {
        try {
            localStorage.setItem('cyberslot_mock_cloud_overview', JSON.stringify(overview));
        } catch (e) {}
    }

    loadMockLiveFeed() {
        return [];
    }

    loadMockMBTIPool() {
        try {
            const raw = localStorage.getItem('cyberslot_mock_cloud_mbti_pool');
            if (raw) return JSON.parse(raw);
        } catch (e) {}
        return [];
    }
}
