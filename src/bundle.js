/**
 * firebaseConfig.js - Firebase 雲端數據湖連線配置與憑證管理器
 * 支援「自定義 Firebase 專案憑證 (LocalStorage 持久化)」與「展示/離線 Mock 數據湖模式」無縫切換。
 */

// 專案預設 Firebase 配置 (cyber-slot-analytics)
const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyAddl2P_U2pPQdOWJzU1QUz2VSlPaztOqM",
    authDomain: "cyber-slot-analytics.firebaseapp.com",
    projectId: "cyber-slot-analytics",
    storageBucket: "cyber-slot-analytics.firebasestorage.app",
    messagingSenderId: "208095963958",
    appId: "1:208095963958:web:e8af9224b0a0dcd41ae197",
    measurementId: "G-LPZQTQFN4N"
};

const STORAGE_KEY_FIREBASE_CONFIG = 'cyberslot_custom_firebase_config';
const STORAGE_KEY_CLOUD_MODE = 'cyberslot_cloud_mode'; // 'live' | 'mock'

/**
 * 取得當前使用的 Firebase 配置
 */
function getFirebaseConfig() {
    try {
        const custom = localStorage.getItem(STORAGE_KEY_FIREBASE_CONFIG);
        if (custom) {
            const parsed = JSON.parse(custom);
            if (parsed && parsed.projectId && parsed.apiKey) {
                return parsed;
            }
        }
    } catch (e) {
        console.warn('[FirebaseConfig] 無法讀取自定義配置，將使用預設示範設定:', e);
    }
    return DEFAULT_FIREBASE_CONFIG;
}

/**
 * 儲存自定義 Firebase 配置至 LocalStorage
 * @param {object|string} configObj 
 */
function saveFirebaseConfig(configObj) {
    try {
        let config = configObj;
        if (typeof configObj === 'string') {
            config = JSON.parse(configObj);
        }
        if (!config.projectId || !config.apiKey) {
            throw new Error('Firebase 配置缺少必要欄位 (projectId 或 apiKey)');
        }
        localStorage.setItem(STORAGE_KEY_FIREBASE_CONFIG, JSON.stringify(config, null, 2));
        setCloudMode('live');
        return { success: true, config };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

/**
 * 清除自定義 Firebase 配置，恢復預設
 */
function resetFirebaseConfig() {
    localStorage.removeItem(STORAGE_KEY_FIREBASE_CONFIG);
    setCloudMode('mock');
}

/**
 * 檢查是否已設定自定義的真實 Firebase 憑證
 */
function isCustomFirebaseConfigured() {
    try {
        const custom = localStorage.getItem(STORAGE_KEY_FIREBASE_CONFIG);
        if (custom) {
            const parsed = JSON.parse(custom);
            return !!(parsed && parsed.projectId && !parsed.apiKey.includes('DEMO_KEY'));
        }
    } catch (e) {
        return false;
    }
    return false;
}

/**
 * 取得當前雲端運行模式 ('live' | 'mock')
 */
function getCloudMode() {
    const saved = localStorage.getItem(STORAGE_KEY_CLOUD_MODE);
    if (saved === 'live' || saved === 'mock') {
        return saved;
    }
    return 'live';
}

/**
 * 設定雲端運行模式
 * @param {'live'|'mock'} mode 
 */
function setCloudMode(mode) {
    if (mode === 'live' || mode === 'mock') {
        localStorage.setItem(STORAGE_KEY_CLOUD_MODE, mode);
    }
}


/**
 * CloudDataLakeEngine.js - 雲端遙測數據湖核心引擎 (Cloud Telemetry & Data Lake Engine)
 * 支援 Firebase Firestore 即時 NoSQL 數據庫整合、高效事件緩衝批次上傳 (Smart Event Batching)、
 * 全域即時原子累加聚合 (Global Atomic Aggregation with FieldValue.increment)、
 * 跨裝置/跨分頁即時動態同步 (Real-time onSnapshot & BroadcastChannel) 與離線容錯降級。
 */


class CloudDataLakeEngine {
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


/**
 * SlotEngine.js - 工業級老虎機博弈數學與組合精算引擎 (Slot Math & PAR Sheet Engine)
 * 支援：
 * 1. 5 Reels x 3 Rows, 20 Paylines
 * 2. 5 軸虛擬輪帶 (Virtual Reel Strips) 與雙數值模型：
 *    - STANDARD_96 (標準平衡低波動模型：Exact Theoretical RTP = 96.00%, σ = 7.19, 高 Hit Rate / 高 LDW)
 *    - HIGH_VOLATILITY_96 (非對稱高波動大獎模型：Exact Theoretical RTP = 96.00%, σ = 13.47, 軸 3 咽喉控制 + 軸 4/5 Wild 加倍)
 * 3. Highest Win Per Line 原則 (Wild 純連線與替代連線取最大派彩)
 * 4. 精確組合數學 PAR Sheet 驗算器 (7^5 = 16,807 組合完整展開：理論 RTP、波動度 σ、Hit Rate、LDW 假贏率)
 * 5. 自然聽牌偵測 (Natural Near-Miss Detection) 與 LDW (Losses Disguised as Wins) 標記
 */

const SYMBOLS = {
    WILD:    { id: 'WILD',    name: 'Wild 萬能', icon: '🃏', weight: 4,  payout: [0, 0, 50, 200, 1000] },
    SEVEN:   { id: 'SEVEN',   name: '777 幸運星', icon: '7️⃣', weight: 8,  payout: [0, 0, 30, 100, 500] },
    DIAMOND: { id: 'DIAMOND', name: '鑽石',     icon: '💎', weight: 12, payout: [0, 0, 20, 80, 300] },
    BELL:    { id: 'BELL',    name: '金鈴鐺',   icon: '🔔', weight: 16, payout: [0, 0, 15, 50, 150] },
    CHERRY:  { id: 'CHERRY',  name: '櫻桃',     icon: '🍒', weight: 20, payout: [0, 0, 10, 30, 100] },
    LEMON:   { id: 'LEMON',   name: '檸檬',     icon: '🍋', weight: 20, payout: [0, 0, 5, 20, 50] },
    ORANGE:  { id: 'ORANGE',  name: '橘子',     icon: '🍊', weight: 20, payout: [0, 0, 5, 19, 40] }
};

const SYMBOL_KEYS = ['WILD', 'SEVEN', 'DIAMOND', 'BELL', 'CHERRY', 'LEMON', 'ORANGE'];

/**
 * 雙數值模型定義 (Equal-RTP 96.00% PAR Sheet Configurations)
 * 兩組模型的理論期望值 (Theoretical RTP) 嚴格鎖定於 96.00% (House Edge = 4.00%)，
 * 消除 A/B 測試中的 RTP 干擾變數 (Confounding Variable)，純粹比較波動度 (σ) 與獎項結構對玩家行為的影響。
 */
const MATH_MODELS = {
    STANDARD_96: {
        id: 'STANDARD_96',
        name: 'Standard 96.0% (低波動 / 高頻假贏 LDW 模型)',
        description: '5 軸對稱均勻輪帶，單線中獎率 5.50%，假贏率 (LDW) 佔比高，單線標準差 σ = 7.19，維持長線心流與高存活局數 (Time-on-Device)。',
        reelWeights: [
            // [WILD, SEVEN, DIAMOND, BELL, CHERRY, LEMON, ORANGE] (每軸總長 100 停點)
            [4, 8, 12, 16, 20, 20, 20],
            [4, 8, 12, 16, 20, 20, 20],
            [4, 8, 12, 16, 20, 20, 20],
            [4, 8, 12, 16, 20, 20, 20],
            [4, 8, 12, 16, 20, 20, 20]
        ],
        payouts: {
            WILD:    [0, 0, 50, 200, 1000],
            SEVEN:   [0, 0, 30, 100, 500],
            DIAMOND: [0, 0, 20, 80, 300],
            BELL:    [0, 0, 15, 50, 150],
            CHERRY:  [0, 0, 10, 30, 100],
            LEMON:   [0, 0, 5, 20, 50],
            ORANGE:  [0, 0, 5, 19, 40]
        }
    },
    HIGH_VOLATILITY_96: {
        id: 'HIGH_VOLATILITY_96',
        name: 'High Volatility 96.0% (高波動 / 非對稱咽喉輪帶 / 3000x 巨獎模型)',
        description: '理論 RTP 同為 96.00%，採用非對稱輪帶：第 1、2 軸高分符號密集製造自然聽牌 (Near-Miss)，第 3 軸咽喉收緊降低小獎率 (4.67%)，第 4、5 軸 Wild 權重加倍 (2x) 並將頭獎拉升至 3,000x，標準差倍增至 σ = 13.47。',
        reelWeights: [
            // [WILD, SEVEN, DIAMOND, BELL, CHERRY, LEMON, ORANGE] (每軸總長 100 停點)
            [3, 8, 12, 16, 28, 18, 15], // Reel 1: 高櫻桃與高分符號
            [3, 8, 12, 16, 12, 31, 18], // Reel 2: 錯位高檸檬，與軸 1 形成大量高分符號 2 連聽牌
            [3, 4,  6,  9, 13, 13, 52], // Reel 3: 咽喉軸 (Choke Reel)，收緊小獎與高分符號通過率
            [8, 8, 12, 14, 19, 19, 20], // Reel 4: Wild 權重翻倍 (8%)，一旦突破軸 3 極易連成 4~5 連大獎
            [8, 8, 12, 14, 19, 19, 20]  // Reel 5: Wild 權重翻倍 (8%)，支援極限尾盤爆分
        ],
        payouts: {
            WILD:    [0, 0, 120, 600, 3000],
            SEVEN:   [0, 0, 60,  300, 1500],
            DIAMOND: [0, 0, 35,  160, 800],
            BELL:    [0, 0, 21,  80,  350],
            CHERRY:  [0, 0, 6,   35,  140],
            LEMON:   [0, 0, 4,   22,  90],
            ORANGE:  [0, 0, 2,   11,  50]
        }
    }
};

// 20 條中獎線定義 (每條包含 5 個 Reels 的 Row 索引: 0=Top, 1=Middle, 2=Bottom)
const PAYLINES = [
    [1, 1, 1, 1, 1], // Line 1: 中間橫向
    [0, 0, 0, 0, 0], // Line 2: 頂部橫向
    [2, 2, 2, 2, 2], // Line 3: 底部橫向
    [0, 1, 2, 1, 0], // Line 4: V 字型
    [2, 1, 0, 1, 2], // Line 5: 倒 V 字型
    [1, 0, 0, 0, 1], // Line 6
    [1, 2, 2, 2, 1], // Line 7
    [0, 0, 1, 2, 2], // Line 8
    [2, 2, 1, 0, 0], // Line 9
    [1, 0, 1, 2, 1], // Line 10
    [1, 2, 1, 0, 1], // Line 11
    [0, 1, 0, 1, 0], // Line 12
    [2, 1, 2, 1, 2], // Line 13
    [0, 1, 1, 1, 0], // Line 14
    [2, 1, 1, 1, 2], // Line 15
    [1, 1, 0, 1, 1], // Line 16
    [1, 1, 2, 1, 1], // Line 17
    [0, 2, 0, 2, 0], // Line 18
    [2, 0, 2, 0, 2], // Line 19
    [0, 2, 2, 2, 0]  // Line 20
];

// 快取已計算過的 PAR Sheet 結果
const PAR_SHEET_CACHE = {};

class SlotEngine {
    /**
     * @param {number} initialBalance 初始本金
     * @param {object|string} options 數值模型設定 ('STANDARD_96' | 'HIGH_VOLATILITY_96' 或自訂參數物件)
     */
    constructor(initialBalance = 1000, options = 'STANDARD_96') {
        this.balance = initialBalance;
        this.betPerLine = 1;
        this.lineCount = 20;
        this.configureMathModel(options);
    }

    /**
     * 設定或切換機台底層博弈數學模型 (Virtual Reel Strips & Paytable)
     */
    configureMathModel(options = 'STANDARD_96') {
        let baseModelKey = 'STANDARD_96';
        let customWildBoost = 1.0;
        let customPayoutMultiplier = 1.0;

        if (typeof options === 'string') {
            baseModelKey = MATH_MODELS[options] ? options : 'STANDARD_96';
        } else if (options && typeof options === 'object') {
            if (options.mathModel && MATH_MODELS[options.mathModel]) {
                baseModelKey = options.mathModel;
            } else if (options.wildWeightBoost && options.wildWeightBoost > 1.2 && !options.useCustomMultiplierOnly) {
                baseModelKey = 'HIGH_VOLATILITY_96';
            }
            if (options.wildWeightBoost !== undefined && options.applyRawBoost) {
                customWildBoost = options.wildWeightBoost;
            }
            if (options.payoutMultiplier !== undefined && options.applyRawBoost) {
                customPayoutMultiplier = options.payoutMultiplier;
            }
        }

        const baseModel = MATH_MODELS[baseModelKey];
        this.mathModelId = baseModel.id;
        this.mathModelName = baseModel.name;

        // 複製並套用權重與賠率
        this.reelWeights = baseModel.reelWeights.map(reel => {
            const copy = [...reel];
            if (customWildBoost !== 1.0) {
                copy[0] = Math.max(1, Math.round(copy[0] * customWildBoost));
            }
            return copy;
        });

        this.payoutTable = {};
        SYMBOL_KEYS.forEach(k => {
            this.payoutTable[k] = baseModel.payouts[k].map(v => Math.round(v * customPayoutMultiplier));
        });

        // 建構 5 軸環狀虛擬輪帶 (Circular Virtual Reel Strips)
        // 使用黃金比例步進交錯排列 (Golden-Ratio Stride Interleaving)，避免稀有符號在同一軸連續堆疊
        this.reelStrips = this.reelWeights.map((weights, reelIdx) => {
            const rawList = [];
            SYMBOL_KEYS.forEach((symKey, sIdx) => {
                const count = weights[sIdx];
                for (let i = 0; i < count; i++) {
                    rawList.push(symKey);
                }
            });
            const len = rawList.length;
            const strip = new Array(len);
            const stride = 37 + reelIdx * 6; // 與 100 互質之步進值，確保環狀均勻分散
            for (let i = 0; i < len; i++) {
                strip[(i * stride) % len] = rawList[i];
            }
            return strip;
        });
    }

    /**
     * 依 5 軸環狀虛擬輪帶 (Virtual Reel Strips) 隨機抽取停輪位置，生成 5x3 盤面矩陣
     */
    generateMatrix() {
        const matrix = [];
        this.lastStopIndices = [];

        for (let reel = 0; reel < 5; reel++) {
            const strip = this.reelStrips[reel];
            const len = strip.length;
            const stopIdx = Math.floor(Math.random() * len);
            this.lastStopIndices.push(stopIdx);

            // 取環狀輪帶上連續 3 個停點 (Top, Middle, Bottom)
            const column = [
                strip[stopIdx],
                strip[(stopIdx + 1) % len],
                strip[(stopIdx + 2) % len]
            ];
            matrix.push(column);
        }
        return matrix;
    }

    /**
     * 評估單條中獎線從左至右的連線結果
     * 嚴格遵守博弈數學「最高派彩原則 (Highest Win Per Line Rule)」：
     * 同時計算「純 Wild 前綴連線」與「Wild 替代後符號連線」，取派彩倍數較高者。
     */
    evaluateLine(symbols, payoutTable = this.payoutTable) {
        // 1. 計算從第 1 軸開始連續純 WILD 的個數
        let pureWildCount = 0;
        for (let i = 0; i < symbols.length; i++) {
            if (symbols[i] === 'WILD') {
                pureWildCount++;
            } else {
                break;
            }
        }

        // 2. 找出第一個非 WILD 的目標符號並計算替代連線個數
        const firstNonWild = symbols.find(s => s !== 'WILD') || 'WILD';
        let subMatchCount = 0;
        for (let i = 0; i < symbols.length; i++) {
            const s = symbols[i];
            if (s === firstNonWild || s === 'WILD') {
                subMatchCount++;
            } else {
                break;
            }
        }

        const wildPayout = pureWildCount >= 3 ? (payoutTable.WILD[pureWildCount - 1] || 0) : 0;
        const subPayout = subMatchCount >= 3 ? (payoutTable[firstNonWild][subMatchCount - 1] || 0) : 0;

        // 取最高派彩 (Highest Win Per Line)
        if (wildPayout >= subPayout && pureWildCount >= 3) {
            return {
                symbolId: 'WILD',
                matchCount: pureWildCount,
                payoutMultiplier: wildPayout
            };
        }

        return {
            symbolId: firstNonWild,
            matchCount: subMatchCount,
            payoutMultiplier: subPayout
        };
    }

    /**
     * 偵測盤面是否觸發「自然聽牌期待效應 (Natural Near-Miss / Reel Anticipation)」
     * 條件：前 2 軸在任一支付線上形成 2 連線頭獎級符號 (WILD, SEVEN)，
     * 使得第 3~5 軸具備開出真實大獎 (True Win / Big Win) 之懸念。
     */
    detectNearMiss(matrix, winningLines) {
        const highValueSet = new Set(['WILD', 'SEVEN']);
        const nearMissLines = [];

        PAYLINES.forEach((line, lineIndex) => {
            const s0 = matrix[0][line[0]];
            const s1 = matrix[1][line[1]];
            const s2 = matrix[2][line[2]];

            // 檢查前兩軸是否配對成功
            const pairMatch = (s0 === s1) || (s0 === 'WILD') || (s1 === 'WILD');
            if (!pairMatch) return;

            const targetSymbol = s0 !== 'WILD' ? s0 : (s1 !== 'WILD' ? s1 : 'WILD');
            if (!highValueSet.has(targetSymbol)) return;

            // 前 2 軸已聽高價值符號！檢查第 3 軸是否擦身而過或繼續聽 4/5 連線
            const thirdMatches = (s2 === targetSymbol || s2 === 'WILD');
            nearMissLines.push({
                lineIndex,
                targetSymbol,
                isMissedOnReel3: !thirdMatches,
                coords: [line[0], line[1]]
            });
        });

        // 只要前 2 軸出現高價值符號連線潛力，即啟動第 3~5 軸聽牌減速 (Suspense Deceleration)
        const hasAnticipation = nearMissLines.length > 0;
        // 狹義 Near-Miss：前 2 軸聽高價值符號，但最終未中大獎 (或第 3 軸斷線)
        const isClassicNearMiss = hasAnticipation && nearMissLines.some(nl => nl.isMissedOnReel3);

        return {
            hasAnticipation,
            isNearMiss: isClassicNearMiss || hasAnticipation,
            nearMissCount: nearMissLines.length,
            primaryTargetSymbol: nearMissLines.length > 0 ? nearMissLines[0].targetSymbol : null,
            nearMissLines
        };
    }

    /**
     * 執行一次旋轉下注與結果評估
     */
    spin(betPerLine = this.betPerLine) {
        this.betPerLine = betPerLine;
        const totalBet = this.betPerLine * this.lineCount;
        const minTotalBet = this.lineCount * 1;

        if (this.balance < totalBet) {
            const isBankrupt = this.balance < minTotalBet;
            return {
                error: 'INSUFFICIENT_FUNDS',
                isBankrupt,
                minTotalBet,
                message: isBankrupt
                    ? `本金剩餘 $${this.balance}，已不足最低下注 ($${minTotalBet})！已觸發強制離場結算。`
                    : `本金 ($${this.balance}) 不足當前注碼 ($${totalBet})，請降低注碼或重設資金！`
            };
        }

        // 扣除本金
        this.balance -= totalBet;

        // 由 5 軸環狀輪帶生成盤面
        const matrix = this.generateMatrix();

        // 評估 20 條中獎線
        const winningLines = [];
        let totalWin = 0;

        PAYLINES.forEach((line, lineIndex) => {
            const lineSymbols = line.map((rowIdx, reelIdx) => matrix[reelIdx][rowIdx]);
            const matchResult = this.evaluateLine(lineSymbols);

            if (matchResult.matchCount >= 3 && matchResult.payoutMultiplier > 0) {
                const lineWinAmount = matchResult.payoutMultiplier * this.betPerLine;
                totalWin += lineWinAmount;

                const matchingCoords = line.slice(0, matchResult.matchCount);

                winningLines.push({
                    lineIndex,
                    lineCoords: line,
                    matchingCoords,
                    symbolId: matchResult.symbolId,
                    matchCount: matchResult.matchCount,
                    payoutMultiplier: matchResult.payoutMultiplier,
                    winAmount: lineWinAmount
                });
            }
        });

        // 偵測自然聽牌 (Near-Miss / Reel Anticipation)
        const nearMissInfo = this.detectNearMiss(matrix, winningLines);

        // 區分「真贏 (True Win: 派彩 >= 總押注)」與「假贏 (LDW - Losses Disguised as Wins: 0 < 派彩 < 總押注)」
        const isWin = totalWin > 0;
        const isLDW = totalWin > 0 && totalWin < totalBet;
        const isTrueWin = totalWin >= totalBet;

        // 增加贏得的派彩金額
        this.balance += totalWin;

        return {
            matrix,
            totalBet,
            totalWin,
            winningLines,
            netChange: totalWin - totalBet,
            currentBalance: this.balance,
            isWin,
            isLDW,
            isTrueWin,
            nearMiss: nearMissInfo.isNearMiss,
            hasAnticipation: nearMissInfo.hasAnticipation,
            nearMissSymbol: nearMissInfo.primaryTargetSymbol,
            nearMissLines: nearMissInfo.nearMissLines,
            mathModelId: this.mathModelId
        };
    }

    /**
     * Gamble 雙倍猜紅黑 50/50 機制
     */
    gambleDouble(currentWinAmount, choice) {
        if (currentWinAmount <= 0) return { error: 'INVALID_AMOUNT' };

        const isRed = Math.random() < 0.5;
        const actualColor = isRed ? 'RED' : 'BLACK';
        const cardDisplay = isRed ? '♥️ 紅心' : '♠️ 黑桃';
        const isSuccess = choice === actualColor;

        if (isSuccess) {
            const addedWin = currentWinAmount;
            this.balance += addedWin;
            return {
                success: true,
                newWinAmount: currentWinAmount * 2,
                cardDisplay,
                actualColor,
                currentBalance: this.balance
            };
        } else {
            this.balance -= currentWinAmount;
            return {
                success: false,
                newWinAmount: 0,
                cardDisplay,
                actualColor,
                currentBalance: this.balance
            };
        }
    }

    /**
     * 📐 精確組合數學 PAR Sheet 驗算器 (Exact Combinatorial PAR Sheet Verifier)
     * 直接展開 7^5 = 16,807 種符號序列與 5 軸輪帶停點機率，毫秒級精確計算：
     * - 理論總 RTP (Theoretical RTP %)
     * - 莊家優勢 (House Edge %)
     * - 單線標準差 (Line Volatility σ) 與 95% 波動度指標 (Volatility Index = 1.96σ)
     * - 單線中獎率 (Line Hit Rate)、假贏率 (LDW Rate: 派彩 < 20x 線注) 與真贏率 (True Win Rate: 派彩 >= 20x 線注)
     * - 各符號 RTP 貢獻佔比拆解 (Symbol RTP Breakdown)
     */
    static calculateTheoreticalPARSheet(modelKey = 'STANDARD_96') {
        if (typeof modelKey === 'string' && PAR_SHEET_CACHE[modelKey]) {
            return PAR_SHEET_CACHE[modelKey];
        }

        const model = (typeof modelKey === 'string' ? MATH_MODELS[modelKey] : modelKey) || MATH_MODELS.STANDARD_96;
        const rw = model.reelWeights;
        const pay = model.payouts;

        // 計算各軸各符號精確機率 p[reel][symIdx]
        const p = rw.map(reel => {
            const sum = reel.reduce((a, b) => a + b, 0);
            return reel.map(w => w / sum);
        });

        let ev = 0;
        let ev2 = 0;
        let lineHitProb = 0;
        let ldwLineProb = 0;     // 單線派彩 < 20 (小於 20 線總押注)
        let trueWinLineProb = 0; // 單線派彩 >= 20
        const symbolEV = {
            WILD: 0, SEVEN: 0, DIAMOND: 0, BELL: 0, CHERRY: 0, LEMON: 0, ORANGE: 0
        };

        // 完整遍歷 7^5 = 16,807 種單線組合
        for (let a = 0; a < 7; a++) {
            const pa = p[0][a];
            if (pa === 0) continue;
            for (let b = 0; b < 7; b++) {
                const pab = pa * p[1][b];
                if (pab === 0) continue;
                for (let c = 0; c < 7; c++) {
                    const pabc = pab * p[2][c];
                    if (pabc === 0) continue;
                    for (let d = 0; d < 7; d++) {
                        const pabcd = pabc * p[3][d];
                        if (pabcd === 0) continue;
                        for (let e = 0; e < 7; e++) {
                            const prob = pabcd * p[4][e];
                            if (prob === 0) continue;

                            const idxs = [a, b, c, d, e];

                            // 純 Wild 連線數
                            let wCount = 0;
                            for (let i = 0; i < 5; i++) {
                                if (idxs[i] === 0) wCount++;
                                else break;
                            }

                            // 第一個非 Wild 符號
                            let fnw = 0;
                            for (let i = 0; i < 5; i++) {
                                if (idxs[i] !== 0) {
                                    fnw = idxs[i];
                                    break;
                                }
                            }

                            // 替代連線數
                            let mCount = 0;
                            for (let i = 0; i < 5; i++) {
                                if (idxs[i] === fnw || idxs[i] === 0) mCount++;
                                else break;
                            }

                            const wSymKey = SYMBOL_KEYS[0];
                            const mSymKey = SYMBOL_KEYS[fnw];
                            const wPay = wCount >= 3 ? (pay[wSymKey][wCount - 1] || 0) : 0;
                            const mPay = mCount >= 3 ? (pay[mSymKey][mCount - 1] || 0) : 0;

                            let bestPay = 0;
                            let bestKey = wSymKey;
                            if (wPay >= mPay && wCount >= 3) {
                                bestPay = wPay;
                                bestKey = wSymKey;
                            } else if (mPay > 0) {
                                bestPay = mPay;
                                bestKey = mSymKey;
                            }

                            if (bestPay > 0) {
                                ev += prob * bestPay;
                                ev2 += prob * bestPay * bestPay;
                                lineHitProb += prob;
                                if (bestPay < 20) ldwLineProb += prob;
                                else trueWinLineProb += prob;
                                symbolEV[bestKey] += prob * bestPay;
                            }
                        }
                    }
                }
            }
        }

        const lineVariance = Math.max(0, ev2 - ev * ev);
        const lineStdDev = Math.sqrt(lineVariance);
        // 20 條支付線下，單次旋轉總押注倍數之標準差近似值 (考慮盤面共享符號之共變異係數校正)
        const spinStdDev = lineStdDev / Math.sqrt(20) * 1.65;
        const volatilityIndex = lineStdDev * 1.96;

        // 20 線綜合中獎機率估計 (至少中 1 線)
        const composite20LineHitRate = (1 - Math.pow(1 - lineHitProb, 20)) * 100;

        const symbolBreakdown = {};
        SYMBOL_KEYS.forEach(k => {
            symbolBreakdown[k] = parseFloat((symbolEV[k] * 100).toFixed(2));
        });

        const parReport = {
            modelId: model.id,
            modelName: model.name,
            theoreticalRTP: parseFloat((ev * 100).toFixed(2)),
            exactRTP: parseFloat((ev * 100).toFixed(4)),
            houseEdge: parseFloat((100 - ev * 100).toFixed(2)),
            lineHitRate: parseFloat((lineHitProb * 100).toFixed(2)),
            ldwLineRate: parseFloat((ldwLineProb * 100).toFixed(2)),
            trueWinLineRate: parseFloat((trueWinLineProb * 100).toFixed(2)),
            ldwShareOfHits: lineHitProb > 0 ? parseFloat(((ldwLineProb / lineHitProb) * 100).toFixed(1)) : 0,
            compositeHitFrequency: parseFloat(composite20LineHitRate.toFixed(1)),
            lineStdDev: parseFloat(lineStdDev.toFixed(2)),
            spinStdDev: parseFloat(spinStdDev.toFixed(2)),
            volatilityIndex: parseFloat(volatilityIndex.toFixed(2)),
            maxLineExposure: pay.WILD[4],
            symbolBreakdown,
            /**
             * 依據中央極限定理 (CLT) 計算 N 局後的 95% 理論 RTP 收斂區間
             */
            get95ConfidenceBounds: (nSpins = 1000) => {
                const n = Math.max(1, nSpins);
                const margin = 1.96 * (spinStdDev * 100) / Math.sqrt(n);
                return {
                    lower: parseFloat(Math.max(0, ev * 100 - margin).toFixed(2)),
                    upper: parseFloat((ev * 100 + margin).toFixed(2)),
                    margin: parseFloat(margin.toFixed(2))
                };
            }
        };

        if (typeof modelKey === 'string') {
            PAR_SHEET_CACHE[modelKey] = parReport;
        }
        return parReport;
    }
}


/**
 * TelemetryLogger.js - 事件追蹤與數據持久化引擎
 * 支援 SESSION_START, SPIN_INITIATED, SPIN_RESULT, GAMBLE_DECISION, BET_CHANGE, BALANCE_RESET
 */


class TelemetryLogger {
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


/**
 * MBTIPlayerAgent.js - MBTI 玩家 AI 代理人模組 (行為經濟學與前景理論決策矩陣)
 * 定義四大典型 MBTI 人格屬性、下注策略 (Martingale 追本 / Reverse Martingale 順勢 / Kelly 2% 動態比例)、
 * 雙倍 Gamble 博弈決策 (House Money Effect) 與思考推理日誌。
 */

const MBTI_PROFILES = {
    ESTP: {
        id: 'ESTP',
        name: '激進冒險型',
        title: '極限挑戰者 / 虧損追本玩家',
        avatar: '⚡',
        color: '#ff0055',
        description: '受前景理論「損失趨避與虧損風險尋求 (Risk-Seeking in Loss Domain)」驅動，連敗時觸發倍投追本，Gamble 觸發率高達 75%。',
        baseBet: 5,
        maxGambleAttempts: 3,
        gambleTriggerProb: 0.75,
        riskTolerance: 0.9,
        stopLossRatio: 0.95,   // 剩餘本金 < 5% (幾乎玩到破產清盤)
        takeProfitRatio: 3.0   // 本金達 300% 停利
    },
    ISTJ: {
        id: 'ISTJ',
        name: '嚴謹保守型',
        title: '紀律守護者 / 風控工程師',
        avatar: '🛡️',
        color: '#00f0ff',
        description: '恪守紀律，維持最小線注，原則上見好就收 (Take Win)，嚴格執行 20% 停損與 30% 停利離場。',
        baseBet: 1,
        maxGambleAttempts: 0,
        gambleTriggerProb: 0.0,
        riskTolerance: 0.1,
        stopLossRatio: 0.2,    // 虧損 20% 即停損
        takeProfitRatio: 1.3   // 獲利 30% 即停利
    },
    ENFP: {
        id: 'ENFP',
        name: '隨性追勝型',
        title: '直覺探索家 / 順勢加碼者',
        avatar: '🌊',
        color: '#ffb700',
        description: '受「熱手謬誤 (Hot-Hand Fallacy)」與「賭場錢效應 (House Money Effect)」影響，獲勝後順勢加碼 (Reverse Martingale)，Gamble 觸發率 50%。',
        baseBet: 2,
        maxGambleAttempts: 2,
        gambleTriggerProb: 0.50,
        riskTolerance: 0.6,
        stopLossRatio: 0.5,    // 虧損 50% 停損
        takeProfitRatio: 2.0   // 本金達 200% 停利
    },
    INTJ: {
        id: 'INTJ',
        name: '理性策略型',
        title: '冷酷戰略家 / 動態比率注碼',
        avatar: '🎯',
        color: '#a855f7',
        description: '根據當前總本金之 2% 動態調整線注 (Fractional Kelly 風控)，精算期望值，僅在低倍假贏 (LDW) 時以 15% 機率進行單次博弈。',
        baseBet: 2,
        maxGambleAttempts: 1,
        gambleTriggerProb: 0.15,
        riskTolerance: 0.4,
        stopLossRatio: 0.4,    // 虧損 40% 停損
        takeProfitRatio: 2.5   // 本金達 250% 停利
    }
};

class MBTIPlayerAgent {
    constructor(profileKey = 'ESTP', initialBalance = 1000) {
        this.profile = MBTI_PROFILES[profileKey] || MBTI_PROFILES.ESTP;
        this.id = `BOT_${this.profile.id}_${Math.random().toString(36).substr(2, 6)}`;
        this.initialBalance = initialBalance;
        this.currentBalance = initialBalance;
        this.consecutiveWins = 0;
        this.consecutiveLosses = 0;
        this.gambleCountThisTurn = 0;
        this.thoughtLogs = [];
    }

    /**
     * 重置 Agent 狀態
     */
    reset(initialBalance = 1000) {
        this.initialBalance = initialBalance;
        this.currentBalance = initialBalance;
        this.consecutiveWins = 0;
        this.consecutiveLosses = 0;
        this.gambleCountThisTurn = 0;
        this.thoughtLogs = [];
    }

    /**
     * 記錄 AI 內心思考日誌
     */
    addThought(thought) {
        const timestamp = new Date().toLocaleTimeString();
        const entry = `[${timestamp}] [${this.profile.id}] ${thought}`;
        this.thoughtLogs.push(entry);
        if (this.thoughtLogs.length > 50) {
            this.thoughtLogs.shift();
        }
        return entry;
    }

    /**
     * 決策 1：計算本局線注 (Bet Per Line)
     */
    decideBetPerLine(lineCount = 20) {
        let bet = this.profile.baseBet;

        switch (this.profile.id) {
            case 'ESTP':
                // 前景理論 (Prospect Theory)：處於虧損狀態或連敗時展現強烈風險尋求 (Risk-Seeking / Martingale 追本加碼)
                if (this.consecutiveLosses > 0) {
                    bet = Math.min(50, this.profile.baseBet + Math.min(5, this.consecutiveLosses) * 3);
                    this.addThought(`前景理論追本效應 (${this.consecutiveLosses} 連敗虧損中)！激進加碼線注至 $${bet} 力求翻本`);
                } else if (this.consecutiveWins > 0) {
                    bet = Math.min(50, this.profile.baseBet + this.consecutiveWins * 2);
                    this.addThought(`連勝氣勢 (${this.consecutiveWins} 連勝)！乘勝追擊提高線注至 $${bet}`);
                } else {
                    this.addThought(`維持高風險標準線注 $${bet}`);
                }
                break;

            case 'ISTJ':
                // 保守型：始終維持固定低線注
                bet = 1;
                this.addThought(`依據嚴格風控準則，固定下注最小線注 $${bet}`);
                break;

            case 'ENFP':
                // 隨性追勝型：獲勝後順勢加碼 (Reverse Martingale / Hot-Hand)
                if (this.consecutiveWins > 0) {
                    bet = Math.min(30, this.profile.baseBet * Math.pow(2, Math.min(3, this.consecutiveWins)));
                    this.addThought(`熱手效應觸發！順勢翻倍加碼線注至 $${bet}`);
                } else {
                    bet = this.profile.baseBet;
                    this.addThought(`歸零心態，回歸基本線注 $${bet}`);
                }
                break;

            case 'INTJ':
                // 理性策略型：以總本金的 2% 作為總下注額，動態縮放線注保護本金防止破產
                const targetTotalBet = Math.max(20, Math.floor(this.currentBalance * 0.02));
                bet = Math.max(1, Math.min(50, Math.floor(targetTotalBet / lineCount)));
                this.addThought(`2% 動態比例風控：依本金 $${this.currentBalance} 精算最優線注為 $${bet}`);
                break;
        }

        // 確保不超過剩餘本金
        const totalBetNeeded = bet * lineCount;
        if (totalBetNeeded > this.currentBalance) {
            bet = Math.max(1, Math.floor(this.currentBalance / lineCount));
            this.addThought(`⚠️ 本金不足原注碼，調降線注至可負擔上限 $${bet}`);
        }

        return bet;
    }

    /**
     * 決策 2：評估派彩後的 Gamble 雙倍翻倍博弈決策
     * @param {number} winAmount 當前贏得獎金
     * @param {number} totalBet 本局總下注額
     * @returns {Object} { choice: 'RED' | 'BLACK' | 'TAKE_WIN', reason: string }
     */
    decideGamble(winAmount, totalBet) {
        if (winAmount <= 0) {
            return { choice: 'TAKE_WIN', reason: '無贏得獎金' };
        }

        // 檢查是否已達到該性格的最大 Gamble 次數
        if (this.gambleCountThisTurn >= this.profile.maxGambleAttempts) {
            const reason = `已達到最高博弈次數上限 (${this.profile.maxGambleAttempts} 次)，見好就收`;
            this.addThought(`💰 見好就收：${reason}`);
            return { choice: 'TAKE_WIN', reason };
        }

        let choice = 'TAKE_WIN';
        let reason = '';

        switch (this.profile.id) {
            case 'ESTP':
                // 75% 觸發機率 (若本局處於假贏 LDW 狀態則觸發意願更高)
                if (Math.random() < this.profile.gambleTriggerProb) {
                    choice = Math.random() < 0.5 ? 'RED' : 'BLACK';
                    this.gambleCountThisTurn++;
                    reason = `追求極限翻倍刺激 (75% 傾向，第 ${this.gambleCountThisTurn} 次翻倍)！猜 ${choice === 'RED' ? '🔴 紅牌' : '⬛ 黑牌'}`;
                    this.addThought(`⚡ 決策：${reason}`);
                } else {
                    choice = 'TAKE_WIN';
                    reason = `本次選擇落袋為安 $${winAmount}，保留籌碼再戰`;
                    this.addThought(`⚡ 決策：${reason}`);
                }
                break;

            case 'ISTJ':
                // 絕對見好就收 (0% 觸發率)
                choice = 'TAKE_WIN';
                reason = '遵守嚴格零賭博紀律，直接領取派彩';
                this.addThought(`🛡️ 決策：${reason}`);
                break;

            case 'ENFP':
                // 賭場錢效應 (House Money Effect)：若贏得金額小於 5 倍總下注，以 50% 機率嘗試翻倍
                if (winAmount < totalBet * 5 && Math.random() < this.profile.gambleTriggerProb) {
                    choice = Math.random() < 0.5 ? 'RED' : 'BLACK';
                    this.gambleCountThisTurn++;
                    reason = `賭場錢效應：拿中小獎 $${winAmount} 試手氣！猜 ${choice === 'RED' ? '🔴 紅牌' : '⬛ 黑牌'}`;
                    this.addThought(`🌊 決策：${reason}`);
                } else {
                    choice = 'TAKE_WIN';
                    reason = `獎金 $${winAmount} 決定落袋為安`;
                    this.addThought(`🌊 決策：${reason}`);
                }
                break;

            case 'INTJ':
                // 僅在假贏 (LDW: winAmount < totalBet) 或小獎時以 15% 機率補償性單次博弈
                if (winAmount <= totalBet * 2 && this.gambleCountThisTurn === 0 && Math.random() < this.profile.gambleTriggerProb) {
                    choice = Math.random() < 0.5 ? 'RED' : 'BLACK';
                    this.gambleCountThisTurn++;
                    reason = `期望值評估：對低派彩/假贏 $${winAmount} 執行 15% 邊際風險嘗試，猜 ${choice === 'RED' ? '🔴 紅牌' : '⬛ 黑牌'}`;
                    this.addThought(`🎯 決策：${reason}`);
                } else {
                    choice = 'TAKE_WIN';
                    reason = `風險/回報比不符效益，終止 Gamble 操作`;
                    this.addThought(`🎯 決策：${reason}`);
                }
                break;
        }

        return { choice, reason };
    }

    /**
     * 更新局後狀態 (獲勝 / 虧損紀錄)
     * 注意：若派彩小於總下注 (LDW 假贏)，對理性與本金計算而言實質淨損益為負
     */
    updateRoundResult(winAmount, totalBet, finalBalance) {
        this.currentBalance = finalBalance;
        this.gambleCountThisTurn = 0; // 重置本局 gamble 計數

        if (winAmount >= totalBet) {
            this.consecutiveWins++;
            this.consecutiveLosses = 0;
        } else {
            this.consecutiveLosses++;
            this.consecutiveWins = 0;
        }
    }

    /**
     * 檢查停損 / 停利 離場條件
     */
    checkStopCondition() {
        // 破產判定 (本金不足全遊戲最低下注額 $20 即視為實質破產)
        const minTotalBet = 20;
        if (this.currentBalance < minTotalBet) {
            const reason = this.currentBalance <= 0
                ? '💥 資金已全數破產歸零 (Bankrupt)'
                : `💥 資金剩餘 $${this.currentBalance.toLocaleString()}，不足最低下注 ($${minTotalBet}) 宣告破產！`;
            this.addThought(reason);
            return { stop: true, reason };
        }

        // 停損條件
        const maxLoss = this.initialBalance * this.profile.stopLossRatio;
        if (this.initialBalance - this.currentBalance >= maxLoss) {
            const reason = `🛑 觸發停損點 (虧損達 ${(this.profile.stopLossRatio * 100).toFixed(0)}%)，停止遊戲`;
            this.addThought(reason);
            return { stop: true, reason };
        }

        // 停利條件
        if (this.currentBalance >= this.initialBalance * this.profile.takeProfitRatio) {
            const reason = `🎉 達標停利目標 (本金達到 ${(this.profile.takeProfitRatio * 100).toFixed(0)}%)，完美獲利離場！`;
            this.addThought(reason);
            return { stop: true, reason };
        }

        return { stop: false, reason: '' };
    }
}


/**
 * SimulationEngine.js - 模擬控制引擎
 * 支援單一 Bot 實時運轉播放 (Live Simulation) 與 多 Bot 高速批次模擬 (Fast Batch Simulation)，
 * 並與 TelemetryLogger 全面整合埋點。
 */


class SimulationEngine {
    constructor(telemetryLogger) {
        this.telemetry = telemetryLogger;
        this.currentAgent = new MBTIPlayerAgent('ESTP', 1000);
        this.engine = new SlotEngine(1000);
        this.isRunning = false;
        this.isPaused = false;
        this.timer = null;
        this.speedMs = 400; // 實時播放間隔 (毫秒)
        this.targetSpins = 100;
        this.completedSpins = 0;
        this.listeners = [];
    }

    /**
     * 訂閱模擬器狀態更新
     */
    subscribe(callback) {
        this.listeners.push(callback);
    }

    notify(data = {}) {
        this.listeners.forEach(cb => cb(data));
    }

    /**
     * 設定當前運作的 Bot 人格與初始本金
     */
    setAgent(profileKey = 'ESTP', initialBalance = 1000) {
        this.stopLive();
        this.currentAgent = new MBTIPlayerAgent(profileKey, initialBalance);
        this.engine = new SlotEngine(initialBalance);
        this.completedSpins = 0;
        this.notify({ type: 'AGENT_CHANGED', agent: this.currentAgent });
    }

    /**
     * 啟動實時動態模擬 (Live Play)
     */
    startLive(onStepCallback) {
        if (this.isRunning) return;

        this.isRunning = true;
        this.isPaused = false;
        this.completedSpins = 0;

        // 記錄 SESSION_START - BOT
        this.telemetry.logEvent('SESSION_START', {
            isBot: true,
            botId: this.currentAgent.id,
            mbtiType: this.currentAgent.profile.id,
            initialBalance: this.currentAgent.initialBalance,
            targetSpins: this.targetSpins
        }, {
            balance: this.engine.balance,
            betPerLine: this.currentAgent.profile.baseBet,
            totalBet: this.currentAgent.profile.baseBet * 20
        });

        const step = () => {
            if (!this.isRunning || this.isPaused) return;

            // 1. 檢查停止條件 (達到目標局數或停損停利/破產)
            if (this.completedSpins >= this.targetSpins) {
                const reason = '已完成指定目標局數';
                this.stopLive(reason);
                if (onStepCallback) {
                    onStepCallback({
                        completedSpins: this.completedSpins,
                        targetSpins: this.targetSpins,
                        matrix: this.engine.generateMatrix(),
                        winningLines: [],
                        currentWin: 0,
                        balance: this.engine.balance,
                        agent: this.currentAgent,
                        isStopped: true,
                        stopReason: reason
                    });
                }
                return;
            }

            const stopCheck = this.currentAgent.checkStopCondition();
            if (stopCheck.stop) {
                this.stopLive(stopCheck.reason);
                if (onStepCallback) {
                    onStepCallback({
                        completedSpins: this.completedSpins,
                        targetSpins: this.targetSpins,
                        matrix: this.engine.generateMatrix(),
                        winningLines: [],
                        currentWin: 0,
                        balance: this.engine.balance,
                        agent: this.currentAgent,
                        isStopped: true,
                        stopReason: stopCheck.reason
                    });
                }
                return;
            }

            // 2. 決策下注額
            let betPerLine = this.currentAgent.decideBetPerLine(this.engine.lineCount);
            let totalBet = betPerLine * this.engine.lineCount;
            const minTotalBet = this.engine.lineCount * 1;

            if (this.engine.balance < totalBet) {
                if (this.engine.balance < minTotalBet) {
                    const reason = `💥 本金剩餘 $${this.engine.balance}，不足最低下注 ($${minTotalBet}) 破產離場！`;
                    this.stopLive(reason);
                    if (onStepCallback) {
                        onStepCallback({
                            completedSpins: this.completedSpins,
                            targetSpins: this.targetSpins,
                            matrix: this.engine.generateMatrix(),
                            winningLines: [],
                            currentWin: 0,
                            balance: this.engine.balance,
                            agent: this.currentAgent,
                            isStopped: true,
                            stopReason: reason
                        });
                    }
                    return;
                } else {
                    // 若大於最低注碼但不足原高額注碼，自動調降至可承擔最大線注繼續博弈
                    const maxAffordable = Math.floor(this.engine.balance / this.engine.lineCount);
                    betPerLine = maxAffordable;
                    totalBet = betPerLine * this.engine.lineCount;
                    this.currentAgent.addThought(`⚠️ 資金不足原注碼，自動調降線注為 $${betPerLine} (總注 $${totalBet}) 繼續博弈`);
                }
            }

            // 3. 記錄 SPIN_INITIATED
            this.telemetry.logEvent('SPIN_INITIATED', {
                isBot: true,
                botId: this.currentAgent.id,
                mbtiType: this.currentAgent.profile.id,
                betPerLine,
                totalBet
            }, {
                balance: this.engine.balance,
                betPerLine,
                totalBet
            });

            // 4. 執行 Spin
            const spinRes = this.engine.spin(betPerLine);
            this.completedSpins++;

            // 5. 記錄 SPIN_RESULT
            this.telemetry.logEvent('SPIN_RESULT', {
                isBot: true,
                botId: this.currentAgent.id,
                mbtiType: this.currentAgent.profile.id,
                totalBet: spinRes.totalBet,
                totalWin: spinRes.totalWin,
                netChange: spinRes.netChange,
                winningLinesCount: spinRes.winningLines.length,
                isLDW: spinRes.isLDW,
                isTrueWin: spinRes.isTrueWin,
                nearMiss: spinRes.nearMiss,
                nearMissSymbol: spinRes.nearMissSymbol
            }, {
                balance: spinRes.currentBalance,
                betPerLine,
                totalBet: spinRes.totalBet
            });

            let currentWin = spinRes.totalWin;

            // 6. Gamble 決策迴圈
            if (currentWin > 0) {
                let keepGambling = true;
                while (keepGambling && currentWin > 0) {
                    const gambleDecision = this.currentAgent.decideGamble(currentWin, spinRes.totalBet);
                    if (gambleDecision.choice === 'TAKE_WIN') {
                        this.telemetry.logEvent('GAMBLE_DECISION', {
                            isBot: true,
                            botId: this.currentAgent.id,
                            mbtiType: this.currentAgent.profile.id,
                            choice: 'TAKE_WIN',
                            winAmount: currentWin,
                            reason: gambleDecision.reason
                        }, {
                            balance: this.engine.balance,
                            betPerLine,
                            totalBet: spinRes.totalBet
                        });
                        keepGambling = false;
                    } else {
                        const oldWin = currentWin;
                        const gRes = this.engine.gambleDouble(currentWin, gambleDecision.choice);

                        this.telemetry.logEvent('GAMBLE_DECISION', {
                            isBot: true,
                            botId: this.currentAgent.id,
                            mbtiType: this.currentAgent.profile.id,
                            choice: gambleDecision.choice,
                            success: gRes.success,
                            cardDisplay: gRes.cardDisplay,
                            previousWinAmount: oldWin,
                            newWinAmount: gRes.newWinAmount,
                            reason: gambleDecision.reason
                        }, {
                            balance: gRes.currentBalance,
                            betPerLine,
                            totalBet: spinRes.totalBet
                        });

                        if (gRes.success) {
                            currentWin = gRes.newWinAmount;
                        } else {
                            currentWin = 0;
                            keepGambling = false;
                        }
                    }
                }
            }

            // 7. 更新 Agent 紀錄
            this.currentAgent.updateRoundResult(currentWin, spinRes.totalBet, this.engine.balance);

            // 回調 UI
            if (onStepCallback) {
                onStepCallback({
                    completedSpins: this.completedSpins,
                    targetSpins: this.targetSpins,
                    matrix: spinRes.matrix,
                    winningLines: spinRes.winningLines,
                    currentWin,
                    balance: this.engine.balance,
                    agent: this.currentAgent
                });
            }

            this.notify({ type: 'STEP', completedSpins: this.completedSpins });

            // 下一局計時
            if (this.isRunning && !this.isPaused) {
                this.timer = setTimeout(step, this.speedMs);
            }
        };

        step();
    }

    pauseLive() {
        this.isPaused = true;
        clearTimeout(this.timer);
        this.notify({ type: 'PAUSED' });
    }

    resumeLive(onStepCallback) {
        if (!this.isRunning) return;
        this.isPaused = false;
        this.startLive(onStepCallback);
    }

    stopLive(reason = '') {
        this.isRunning = false;
        this.isPaused = false;
        clearTimeout(this.timer);
        if (reason) {
            this.currentAgent.addThought(`🛑 模擬中止：${reason}`);
        }
        this.notify({ type: 'STOPPED', reason });
    }

    /**
     * 執行單一 Bot 高速批次模擬 (Fast Batch Run)
     * @param {string} profileKey MBTI 人格
     * @param {number} totalSpins 目標局數 (預設 100)
     * @param {number} initialBalance 初始本金
     */
    runBatch(profileKey = 'ESTP', totalSpins = 100, initialBalance = 1000) {
        const agent = new MBTIPlayerAgent(profileKey, initialBalance);
        const engine = new SlotEngine(initialBalance);

        let winsCount = 0;
        let ldwCount = 0;
        let trueWinCount = 0;
        let nearMissCount = 0;
        let totalWinAmount = 0;
        let totalBetAmount = 0;
        let gambleCount = 0;
        let gambleWins = 0;
        let maxBalance = initialBalance;
        let minBalance = initialBalance;
        let stopReason = '完成指定局數';

        // 記錄 SESSION_START - BOT BATCH
        this.telemetry.logEvent('SESSION_START', {
            isBot: true,
            isBatch: true,
            botId: agent.id,
            mbtiType: agent.profile.id,
            initialBalance,
            targetSpins: totalSpins
        }, {
            balance: initialBalance,
            betPerLine: agent.profile.baseBet,
            totalBet: agent.profile.baseBet * 20
        });

        let spinsExecuted = 0;
        for (let i = 0; i < totalSpins; i++) {
            const stopCheck = agent.checkStopCondition();
            if (stopCheck.stop) {
                stopReason = stopCheck.reason;
                break;
            }

            let betPerLine = agent.decideBetPerLine(engine.lineCount);
            let totalBet = betPerLine * engine.lineCount;
            const minTotalBet = engine.lineCount * 1;

            if (engine.balance < totalBet) {
                if (engine.balance < minTotalBet) {
                    stopReason = `💥 資金不足最低下注 ($${minTotalBet}) 破產 (Bankrupt)`;
                    break;
                } else {
                    const maxAffordable = Math.floor(engine.balance / engine.lineCount);
                    betPerLine = maxAffordable;
                    totalBet = betPerLine * engine.lineCount;
                }
            }

            // 記錄 SPIN_INITIATED
            this.telemetry.logEvent('SPIN_INITIATED', {
                isBot: true,
                isBatch: true,
                botId: agent.id,
                mbtiType: agent.profile.id,
                betPerLine,
                totalBet
            }, {
                balance: engine.balance,
                betPerLine,
                totalBet
            });

            const spinRes = engine.spin(betPerLine);
            spinsExecuted++;
            totalBetAmount += spinRes.totalBet;

            if (spinRes.totalWin > 0) {
                winsCount++;
                if (spinRes.isLDW) ldwCount++;
                if (spinRes.isTrueWin) trueWinCount++;
            }
            if (spinRes.nearMiss) {
                nearMissCount++;
            }

            let currentWin = spinRes.totalWin;

            // Gamble 邏輯
            if (currentWin > 0) {
                let keepGambling = true;
                while (keepGambling && currentWin > 0) {
                    const gDecision = agent.decideGamble(currentWin, spinRes.totalBet);
                    if (gDecision.choice === 'TAKE_WIN') {
                        this.telemetry.logEvent('GAMBLE_DECISION', {
                            isBot: true,
                            isBatch: true,
                            botId: agent.id,
                            mbtiType: agent.profile.id,
                            choice: 'TAKE_WIN',
                            winAmount: currentWin
                        }, {
                            balance: engine.balance,
                            betPerLine,
                            totalBet: spinRes.totalBet
                        });
                        keepGambling = false;
                    } else {
                        gambleCount++;
                        const oldWin = currentWin;
                        const gRes = engine.gambleDouble(currentWin, gDecision.choice);

                        this.telemetry.logEvent('GAMBLE_DECISION', {
                            isBot: true,
                            isBatch: true,
                            botId: agent.id,
                            mbtiType: agent.profile.id,
                            choice: gDecision.choice,
                            success: gRes.success,
                            cardDisplay: gRes.cardDisplay,
                            previousWinAmount: oldWin,
                            newWinAmount: gRes.newWinAmount
                        }, {
                            balance: gRes.currentBalance,
                            betPerLine,
                            totalBet: spinRes.totalBet
                        });

                        if (gRes.success) {
                            gambleWins++;
                            currentWin = gRes.newWinAmount;
                        } else {
                            currentWin = 0;
                            keepGambling = false;
                        }
                    }
                }
            }

            totalWinAmount += currentWin;
            agent.updateRoundResult(currentWin, spinRes.totalBet, engine.balance);

            if (engine.balance > maxBalance) maxBalance = engine.balance;
            if (engine.balance < minBalance) minBalance = engine.balance;

            // 記錄 SPIN_RESULT
            this.telemetry.logEvent('SPIN_RESULT', {
                isBot: true,
                isBatch: true,
                botId: agent.id,
                mbtiType: agent.profile.id,
                totalBet: spinRes.totalBet,
                totalWin: currentWin,
                netChange: currentWin - spinRes.totalBet,
                winningLinesCount: spinRes.winningLines.length,
                isLDW: spinRes.isLDW,
                isTrueWin: spinRes.isTrueWin,
                nearMiss: spinRes.nearMiss
            }, {
                balance: engine.balance,
                betPerLine,
                totalBet: spinRes.totalBet
            });
        }

        const netProfit = engine.balance - initialBalance;
        const roi = ((netProfit / initialBalance) * 100).toFixed(1);
        const winRate = spinsExecuted > 0 ? ((winsCount / spinsExecuted) * 100).toFixed(1) : '0.0';
        const ldwRate = spinsExecuted > 0 ? ((ldwCount / spinsExecuted) * 100).toFixed(1) : '0.0';
        const trueWinRate = spinsExecuted > 0 ? ((trueWinCount / spinsExecuted) * 100).toFixed(1) : '0.0';
        const gambleWinRate = gambleCount > 0 ? ((gambleWins / gambleCount) * 100).toFixed(1) : '0.0';

        return {
            mbtiType: agent.profile.id,
            profileName: agent.profile.name,
            avatar: agent.profile.avatar,
            color: agent.profile.color,
            spinsExecuted,
            initialBalance,
            finalBalance: engine.balance,
            netProfit,
            roi,
            winRate,
            ldwCount,
            ldwRate,
            trueWinCount,
            trueWinRate,
            nearMissCount,
            totalBetAmount,
            totalWinAmount,
            gambleCount,
            gambleWins,
            gambleWinRate,
            maxBalance,
            minBalance,
            stopReason
        };
    }

    /**
     * 一鍵對比四大 MBTI 人格高效率批次模擬
     */
    runMultiBotComparison(totalSpins = 100, initialBalance = 1000) {
        const results = {};
        Object.keys(MBTI_PROFILES).forEach(mbtiKey => {
            results[mbtiKey] = this.runBatch(mbtiKey, totalSpins, initialBalance);
        });
        return results;
    }
}


/**
 * ABTestingEngine.js - A/B 測試與蒙地卡羅大數據模擬引擎 (Slot Math Edition)
 * 支援 Variant A (Control) vs Variant B (Treatment) 雙組平行對比、
 * 控制等理論 RTP (96.00%) 下之波動度 (Volatility σ) 與假贏率 (LDW) 歸因分析、
 * 統計假說檢定 (Welch's t-test 含 Welch–Satterthwaite 自由度校正, 雙比例 Z 檢定) 與自動決策診斷。
 */


// 預設實驗範本設定
const AB_EXPERIMENT_PRESETS = {
    RTP_VOLATILITY: {
        id: 'RTP_VOLATILITY',
        title: '🎰 實驗 1：等 RTP (96.0%) 下之低波動 vs 高波動輪帶模型比較 (Iso-RTP Volatility Test)',
        desc: '嚴格控制兩組理論 RTP 皆為 96.00% (消除莊家抽水干擾變數)：對照組採用高 Hit Rate / 高假贏 (LDW) 之對稱低波動輪帶 (σ=7.19)；實驗組採用第 3 軸咽喉收緊 + 第 4/5 軸 Wild 翻倍 + 3000x 巨獎之高波動輪帶 (σ=13.47)，檢定對存活局數 (Time-on-Device) 與清盤率 (Risk of Ruin) 之影響。',
        variantA: {
            name: 'A 組 (96.0% RTP 低波動 / 高 LDW 標準輪帶, σ=7.19)',
            mathModel: 'STANDARD_96',
            mbtiGroup: ['ESTP', 'ISTJ', 'ENFP', 'INTJ'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (96.0% RTP 高波動 / 3000x 巨獎輪帶, σ=13.47)',
            mathModel: 'HIGH_VOLATILITY_96',
            mbtiGroup: ['ESTP', 'ISTJ', 'ENFP', 'INTJ'],
            wildWeightBoost: 2.0,     // 對應軸 4/5 Wild 權重翻倍 (8% vs 4%)
            payoutMultiplier: 1.0,    // 維持精算賠率表 (理論 RTP 嚴格鎖定 96.00%)
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        }
    },
    GAMBLE_RISK: {
        id: 'GAMBLE_RISK',
        title: '⚡ 實驗 2：Gamble 雙倍翻倍 (2x) vs 三倍極限博弈 (3x) 機制比較',
        desc: '兩組底層皆為 96.00% RTP 且期望值 ΔEV = 0：對照組採用標準 2 倍 (50% 勝率) 紅黑猜牌；實驗組引入 3 倍高回報 (33.3% 勝率) 極限博弈機制。',
        variantA: {
            name: 'A 組 (標準 2x / 50% 勝率 Gamble)',
            mathModel: 'STANDARD_96',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (高風險 3x / 33.3% 勝率 Gamble)',
            mathModel: 'STANDARD_96',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 3.0,
            gambleWinProb: 0.3333
        }
    },
    MBTI_COHORT: {
        id: 'MBTI_COHORT',
        title: '🤖 實驗 3：MBTI 人格族群競爭實驗 (激進追本族群 vs 紀律風控族群)',
        desc: '在相同 96.00% RTP 機台下，對照組包含激進派族群 (ESTP + ENFP)；實驗組包含保守風控族群 (ISTJ + INTJ)，檢定行為策略對存活局數與破產風險之顯著差異。',
        variantA: {
            name: 'A 組 (激進冒險族群: ESTP + ENFP)',
            mathModel: 'STANDARD_96',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (保守理智族群: ISTJ + INTJ)',
            mathModel: 'STANDARD_96',
            mbtiGroup: ['ISTJ', 'INTJ'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        }
    }
};

class ABTestingEngine {
    constructor(telemetryLogger = null) {
        this.telemetry = telemetryLogger;
    }

    /**
     * 標準常態分配 CDF 逼近函數 Φ(z) (Abramowitz & Stegun 26.2.17, 誤差 < 7.5e-8)
     */
    normalCDF(z) {
        const t = 1 / (1 + 0.2316419 * Math.abs(z));
        const d = 0.3989423 * Math.exp(-z * z / 2);
        const prob = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
        return z > 0 ? 1 - prob : prob;
    }

    /**
     * 計算雙尾 p-value
     * 若傳入自由度 df (Welch–Satterthwaite 自由度 ν)，則採用 Hill (1970) / Peizer–Pratt 精確 Student's t 轉換，
     * 確保小樣本與不對等變異數下的 t 分佈尾部機率精確無誤。
     */
    calcTwoTailedPValue(statValue, df = null) {
        const absVal = Math.abs(statValue);
        if (absVal === 0) return 1.0;

        let zEquivalent = absVal;
        if (df !== null && df > 0 && isFinite(df)) {
            const nu = Math.max(1, df);
            // Hill's Student-t to Standard Normal quantile transformation
            zEquivalent = Math.sqrt(nu * Math.log(1 + (absVal * absVal) / nu)) * (1 - 1 / (4 * nu) + 1 / (24 * nu * nu));
        }

        const p = 2 * (1 - this.normalCDF(zEquivalent));
        return Math.max(0.0001, Math.min(1.0, p));
    }

    /**
     * 計算 Welch's Two-Sample t-test (不預設等變異數之雙樣本 t 檢定)
     */
    calcWelchTTest(sampleA, sampleB) {
        const nA = sampleA.length;
        const nB = sampleB.length;

        if (nA < 2 || nB < 2) {
            return { tStat: 0, df: 1, pValue: 1.0, isSignificant: false };
        }

        const meanA = sampleA.reduce((sum, v) => sum + v, 0) / nA;
        const meanB = sampleB.reduce((sum, v) => sum + v, 0) / nB;

        const varA = sampleA.reduce((sum, v) => sum + Math.pow(v - meanA, 2), 0) / (nA - 1);
        const varB = sampleB.reduce((sum, v) => sum + Math.pow(v - meanB, 2), 0) / (nB - 1);

        const seA = varA / nA;
        const seB = varB / nB;
        const seDiff = Math.sqrt(seA + seB);

        if (seDiff === 0) {
            return { tStat: 0, df: nA + nB - 2, pValue: 1.0, isSignificant: false };
        }

        const tStat = (meanA - meanB) / seDiff;

        // Welch–Satterthwaite 自由度公式
        const dfNumerator = Math.pow(seA + seB, 2);
        const dfDenominator = (Math.pow(seA, 2) / (nA - 1)) + (Math.pow(seB, 2) / (nB - 1));
        const df = dfDenominator > 0 ? dfNumerator / dfDenominator : (nA + nB - 2);

        const pValue = this.calcTwoTailedPValue(tStat, df);

        return {
            tStat: parseFloat(tStat.toFixed(3)),
            df: parseFloat(df.toFixed(1)),
            pValue: parseFloat(pValue.toFixed(4)),
            isSignificant: pValue < 0.05
        };
    }

    /**
     * 計算雙比例 Z 檢定 (Two-Proportion Z-Test) (針對破產率 Risk of Ruin / 中獎率)
     */
    calcTwoProportionZTest(countA, nA, countB, nB) {
        if (nA <= 0 || nB <= 0) return { zStat: 0, pValue: 1.0, isSignificant: false };

        const pA = countA / nA;
        const pB = countB / nB;

        const pPool = (countA + countB) / (nA + nB);
        const sePool = Math.sqrt(pPool * (1 - pPool) * ((1 / nA) + (1 / nB)));

        if (sePool === 0) {
            return { zStat: 0, pValue: 1.0, isSignificant: false };
        }

        const zStat = (pA - pB) / sePool;
        const pValue = this.calcTwoTailedPValue(zStat);

        return {
            zStat: parseFloat(zStat.toFixed(3)),
            pValue: parseFloat(pValue.toFixed(4)),
            isSignificant: pValue < 0.05
        };
    }

    /**
     * 執行單一 Variant 的蒙地卡羅玩家群模擬 (非阻塞 Async)
     */
    async simulateVariantGroupAsync(variantConfig, playerCount = 50, targetSpins = 300, initialBalance = 1000, onProgress = null) {
        const playerResults = [];
        const balanceHistoryMatrix = [];
        let totalGroupWagered = 0;
        let totalGroupPayout = 0;
        let totalGroupSpinsExecuted = 0;
        let totalGroupWins = 0;
        let totalGroupLDW = 0;
        let totalGroupTrueWins = 0;
        let totalGroupNearMiss = 0;

        const mathModelKey = variantConfig.mathModel || (variantConfig.wildWeightBoost > 1.2 ? 'HIGH_VOLATILITY_96' : 'STANDARD_96');
        const parSheet = SlotEngine.calculateTheoreticalPARSheet(mathModelKey);

        for (let i = 0; i < playerCount; i++) {
            if (i > 0 && i % 5 === 0) {
                if (onProgress) onProgress(Math.round((i / playerCount) * 100));
                await new Promise(r => setTimeout(r, 0));
            }

            const mbtiList = variantConfig.mbtiGroup || ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
            const profileKey = mbtiList[i % mbtiList.length];

            const agent = new MBTIPlayerAgent(profileKey, initialBalance);
            const engine = new SlotEngine(initialBalance, {
                mathModel: mathModelKey,
                wildWeightBoost: variantConfig.wildWeightBoost,
                payoutMultiplier: variantConfig.payoutMultiplier,
                applyRawBoost: !variantConfig.mathModel && (variantConfig.wildWeightBoost !== 1.0 || variantConfig.payoutMultiplier !== 1.0)
            });

            const history = [initialBalance];
            let peakBalance = initialBalance;
            let maxDrawdownVal = 0;
            let spinsExecuted = 0;
            let totalWagered = 0;
            let totalPayout = 0;
            let totalWinsCount = 0;
            let ldwCount = 0;
            let trueWinCount = 0;
            let nearMissCount = 0;
            let gambleOptInCount = 0;
            let gambleWinCount = 0;
            let isBankrupt = false;

            const minTotalBet = engine.lineCount * 1;

            for (let spin = 1; spin <= targetSpins; spin++) {
                if (agent.currentBalance < minTotalBet) {
                    isBankrupt = true;
                    break;
                }

                let betPerLine = agent.decideBetPerLine(engine.lineCount);
                let totalBet = betPerLine * engine.lineCount;

                if (agent.currentBalance < totalBet) {
                    if (agent.currentBalance < minTotalBet) {
                        isBankrupt = true;
                        break;
                    } else {
                        const maxAffordable = Math.floor(agent.currentBalance / engine.lineCount);
                        betPerLine = maxAffordable;
                        totalBet = betPerLine * engine.lineCount;
                    }
                }

                spinsExecuted++;
                totalWagered += totalBet;

                const result = engine.spin(betPerLine);
                let currentSpinWin = result.totalWin;

                if (currentSpinWin > 0) {
                    totalWinsCount++;
                    if (result.isLDW) ldwCount++;
                    if (result.isTrueWin) trueWinCount++;
                }
                if (result.nearMiss) {
                    nearMissCount++;
                }

                if (currentSpinWin > 0) {
                    let gambleDecision = agent.decideGamble(currentSpinWin, totalBet);

                    while ((gambleDecision.choice === 'RED' || gambleDecision.choice === 'BLACK') && currentSpinWin > 0) {
                        gambleOptInCount++;
                        const winProb = variantConfig.gambleWinProb !== undefined ? variantConfig.gambleWinProb : 0.50;
                        const mult = variantConfig.gambleMultiplier || 2.0;
                        const isWin = Math.random() < winProb;

                        if (isWin) {
                            gambleWinCount++;
                            const added = Math.floor(currentSpinWin * (mult - 1.0));
                            currentSpinWin = currentSpinWin + added;
                            engine.balance += added;
                            agent.currentBalance = engine.balance;
                        } else {
                            engine.balance -= currentSpinWin;
                            agent.currentBalance = engine.balance;
                            currentSpinWin = 0;
                            break;
                        }

                        if (engine.balance <= 0) break;
                        gambleDecision = agent.decideGamble(currentSpinWin, totalBet);
                    }
                }

                totalPayout += currentSpinWin;
                agent.updateRoundResult(currentSpinWin, totalBet, engine.balance);

                const currentBal = Math.max(0, engine.balance);
                history.push(currentBal);

                if (currentBal > peakBalance) peakBalance = currentBal;
                const drawdown = peakBalance > 0 ? (peakBalance - currentBal) / peakBalance : 0;
                if (drawdown > maxDrawdownVal) maxDrawdownVal = drawdown;

                const stopCheck = agent.checkStopCondition();
                if (stopCheck.stop) {
                    if (agent.currentBalance < minTotalBet) isBankrupt = true;
                    break;
                }
            }

            totalGroupWagered += totalWagered;
            totalGroupPayout += totalPayout;
            totalGroupSpinsExecuted += spinsExecuted;
            totalGroupWins += totalWinsCount;
            totalGroupLDW += ldwCount;
            totalGroupTrueWins += trueWinCount;
            totalGroupNearMiss += nearMissCount;

            const finalBal = Math.max(0, agent.currentBalance);
            if (finalBal < minTotalBet) isBankrupt = true;
            while (history.length <= targetSpins) {
                history.push(finalBal);
            }
            balanceHistoryMatrix.push(history);

            const roi = ((finalBal - initialBalance) / initialBalance) * 100;
            playerResults.push({
                profileKey,
                initialBalance,
                finalBalance: finalBal,
                roi,
                spinsExecuted,
                isBankrupt,
                maxDrawdown: maxDrawdownVal * 100,
                winRate: spinsExecuted > 0 ? (totalWinsCount / spinsExecuted) * 100 : 0,
                ldwRate: spinsExecuted > 0 ? (ldwCount / spinsExecuted) * 100 : 0,
                gambleOptInCount,
                gambleWinCount
            });
        }

        const avgTrajectory = [];
        for (let s = 0; s <= targetSpins; s++) {
            let sumBal = 0;
            for (let p = 0; p < playerCount; p++) {
                sumBal += balanceHistoryMatrix[p][s];
            }
            avgTrajectory.push(Math.round(sumBal / playerCount));
        }

        const finalBalances = playerResults.map(p => p.finalBalance);
        const roiValues = playerResults.map(p => p.roi);
        const sessionSpinsList = playerResults.map(p => p.spinsExecuted);
        const bankruptCount = playerResults.filter(p => p.isBankrupt).length;

        const avgFinalBalance = Math.round(finalBalances.reduce((a, b) => a + b, 0) / (playerCount || 1));
        const sortedBal = [...finalBalances].sort((a, b) => a - b);
        const medianFinalBalance = sortedBal[Math.floor(playerCount / 2)] || 0;
        const rtp = totalGroupWagered > 0 ? (totalGroupPayout / totalGroupWagered) * 100 : 0;
        const bankruptRate = (bankruptCount / playerCount) * 100;
        const avgROI = (roiValues.reduce((a, b) => a + b, 0) / (playerCount || 1));
        const avgMaxDrawdown = playerResults.reduce((a, b) => a + b.maxDrawdown, 0) / (playerCount || 1);
        const avgSessionSpins = Math.round(totalGroupSpinsExecuted / (playerCount || 1));

        const hitFrequency = totalGroupSpinsExecuted > 0 ? (totalGroupWins / totalGroupSpinsExecuted) * 100 : 0;
        const ldwRate = totalGroupSpinsExecuted > 0 ? (totalGroupLDW / totalGroupSpinsExecuted) * 100 : 0;
        const trueWinRate = totalGroupSpinsExecuted > 0 ? (totalGroupTrueWins / totalGroupSpinsExecuted) * 100 : 0;
        const nearMissRate = totalGroupSpinsExecuted > 0 ? (totalGroupNearMiss / totalGroupSpinsExecuted) * 100 : 0;

        return {
            variantName: variantConfig.name,
            mathModelId: mathModelKey,
            theoreticalRTP: parSheet.theoreticalRTP,
            volatilitySigma: parSheet.lineStdDev,
            volatilityIndex: parSheet.volatilityIndex,
            playerCount,
            totalGroupSpinsExecuted,
            totalGroupWagered,
            totalGroupPayout,
            rtp: parseFloat(rtp.toFixed(2)),
            houseEdge: parseFloat((100 - rtp).toFixed(2)),
            hitFrequency: parseFloat(hitFrequency.toFixed(1)),
            ldwRate: parseFloat(ldwRate.toFixed(1)),
            trueWinRate: parseFloat(trueWinRate.toFixed(1)),
            nearMissRate: parseFloat(nearMissRate.toFixed(1)),
            avgFinalBalance,
            medianFinalBalance,
            bankruptCount,
            bankruptRate: parseFloat(bankruptRate.toFixed(1)),
            avgROI: parseFloat(avgROI.toFixed(2)),
            avgMaxDrawdown: parseFloat(avgMaxDrawdown.toFixed(1)),
            avgSessionSpins,
            finalBalances,
            roiValues,
            sessionSpinsList,
            avgTrajectory
        };
    }

    /**
     * 同步單一 Variant 蒙地卡羅玩家群模擬
     */
    simulateVariantGroup(variantConfig, playerCount = 50, targetSpins = 300, initialBalance = 1000) {
        const playerResults = [];
        const balanceHistoryMatrix = [];
        let totalGroupWagered = 0;
        let totalGroupPayout = 0;
        let totalGroupSpinsExecuted = 0;
        let totalGroupWins = 0;
        let totalGroupLDW = 0;
        let totalGroupTrueWins = 0;

        const mathModelKey = variantConfig.mathModel || (variantConfig.wildWeightBoost > 1.2 ? 'HIGH_VOLATILITY_96' : 'STANDARD_96');
        const parSheet = SlotEngine.calculateTheoreticalPARSheet(mathModelKey);

        for (let i = 0; i < playerCount; i++) {
            const mbtiList = variantConfig.mbtiGroup || ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
            const profileKey = mbtiList[i % mbtiList.length];

            const agent = new MBTIPlayerAgent(profileKey, initialBalance);
            const engine = new SlotEngine(initialBalance, {
                mathModel: mathModelKey,
                wildWeightBoost: variantConfig.wildWeightBoost,
                payoutMultiplier: variantConfig.payoutMultiplier,
                applyRawBoost: !variantConfig.mathModel && (variantConfig.wildWeightBoost !== 1.0 || variantConfig.payoutMultiplier !== 1.0)
            });

            const history = [initialBalance];
            let peakBalance = initialBalance;
            let maxDrawdownVal = 0;
            let spinsExecuted = 0;
            let totalWagered = 0;
            let totalPayout = 0;
            let totalWinsCount = 0;
            let ldwCount = 0;
            let trueWinCount = 0;
            let gambleOptInCount = 0;
            let gambleWinCount = 0;
            let isBankrupt = false;

            const minTotalBet = engine.lineCount * 1;

            for (let spin = 1; spin <= targetSpins; spin++) {
                if (agent.currentBalance < minTotalBet) {
                    isBankrupt = true;
                    break;
                }

                let betPerLine = agent.decideBetPerLine(engine.lineCount);
                let totalBet = betPerLine * engine.lineCount;

                if (agent.currentBalance < totalBet) {
                    if (agent.currentBalance < minTotalBet) {
                        isBankrupt = true;
                        break;
                    } else {
                        const maxAffordable = Math.floor(agent.currentBalance / engine.lineCount);
                        betPerLine = maxAffordable;
                        totalBet = betPerLine * engine.lineCount;
                    }
                }

                spinsExecuted++;
                totalWagered += totalBet;

                const result = engine.spin(betPerLine);
                let currentSpinWin = result.totalWin;

                if (currentSpinWin > 0) {
                    totalWinsCount++;
                    if (result.isLDW) ldwCount++;
                    if (result.isTrueWin) trueWinCount++;
                }

                if (currentSpinWin > 0) {
                    let gambleDecision = agent.decideGamble(currentSpinWin, totalBet);

                    while ((gambleDecision.choice === 'RED' || gambleDecision.choice === 'BLACK') && currentSpinWin > 0) {
                        gambleOptInCount++;
                        const winProb = variantConfig.gambleWinProb !== undefined ? variantConfig.gambleWinProb : 0.50;
                        const mult = variantConfig.gambleMultiplier || 2.0;
                        const isWin = Math.random() < winProb;

                        if (isWin) {
                            gambleWinCount++;
                            const added = Math.floor(currentSpinWin * (mult - 1.0));
                            currentSpinWin = currentSpinWin + added;
                            engine.balance += added;
                            agent.currentBalance = engine.balance;
                        } else {
                            engine.balance -= currentSpinWin;
                            agent.currentBalance = engine.balance;
                            currentSpinWin = 0;
                            break;
                        }

                        if (engine.balance <= 0) break;
                        gambleDecision = agent.decideGamble(currentSpinWin, totalBet);
                    }
                }

                totalPayout += currentSpinWin;
                agent.updateRoundResult(currentSpinWin, totalBet, engine.balance);

                const currentBal = Math.max(0, engine.balance);
                history.push(currentBal);

                if (currentBal > peakBalance) peakBalance = currentBal;
                const drawdown = peakBalance > 0 ? (peakBalance - currentBal) / peakBalance : 0;
                if (drawdown > maxDrawdownVal) maxDrawdownVal = drawdown;

                const stopCheck = agent.checkStopCondition();
                if (stopCheck.stop) {
                    if (agent.currentBalance < minTotalBet) isBankrupt = true;
                    break;
                }
            }

            totalGroupWagered += totalWagered;
            totalGroupPayout += totalPayout;
            totalGroupSpinsExecuted += spinsExecuted;
            totalGroupWins += totalWinsCount;
            totalGroupLDW += ldwCount;
            totalGroupTrueWins += trueWinCount;

            const finalBal = Math.max(0, agent.currentBalance);
            if (finalBal < minTotalBet) isBankrupt = true;
            while (history.length <= targetSpins) {
                history.push(finalBal);
            }
            balanceHistoryMatrix.push(history);

            const roi = ((finalBal - initialBalance) / initialBalance) * 100;
            playerResults.push({
                profileKey,
                initialBalance,
                finalBalance: finalBal,
                roi,
                spinsExecuted,
                isBankrupt,
                maxDrawdown: maxDrawdownVal * 100,
                winRate: spinsExecuted > 0 ? (totalWinsCount / spinsExecuted) * 100 : 0,
                gambleOptInCount,
                gambleWinCount
            });
        }

        const avgTrajectory = [];
        for (let s = 0; s <= targetSpins; s++) {
            let sumBal = 0;
            for (let p = 0; p < playerCount; p++) {
                sumBal += balanceHistoryMatrix[p][s];
            }
            avgTrajectory.push(Math.round(sumBal / playerCount));
        }

        const finalBalances = playerResults.map(p => p.finalBalance);
        const roiValues = playerResults.map(p => p.roi);
        const sessionSpinsList = playerResults.map(p => p.spinsExecuted);
        const bankruptCount = playerResults.filter(p => p.isBankrupt).length;

        const avgFinalBalance = Math.round(finalBalances.reduce((a, b) => a + b, 0) / playerCount);
        const sortedBal = [...finalBalances].sort((a, b) => a - b);
        const medianFinalBalance = sortedBal[Math.floor(playerCount / 2)];

        const rtp = totalGroupWagered > 0 ? (totalGroupPayout / totalGroupWagered) * 100 : 0;
        const bankruptRate = (bankruptCount / playerCount) * 100;
        const avgROI = (roiValues.reduce((a, b) => a + b, 0) / playerCount);
        const avgMaxDrawdown = playerResults.reduce((a, b) => a + b.maxDrawdown, 0) / playerCount;
        const avgSessionSpins = Math.round(totalGroupSpinsExecuted / playerCount);
        const hitFrequency = totalGroupSpinsExecuted > 0 ? (totalGroupWins / totalGroupSpinsExecuted) * 100 : 0;
        const ldwRate = totalGroupSpinsExecuted > 0 ? (totalGroupLDW / totalGroupSpinsExecuted) * 100 : 0;
        const trueWinRate = totalGroupSpinsExecuted > 0 ? (totalGroupTrueWins / totalGroupSpinsExecuted) * 100 : 0;

        return {
            variantName: variantConfig.name,
            mathModelId: mathModelKey,
            theoreticalRTP: parSheet.theoreticalRTP,
            volatilitySigma: parSheet.lineStdDev,
            volatilityIndex: parSheet.volatilityIndex,
            playerCount,
            totalGroupSpinsExecuted,
            totalGroupWagered,
            totalGroupPayout,
            rtp: parseFloat(rtp.toFixed(2)),
            houseEdge: parseFloat((100 - rtp).toFixed(2)),
            hitFrequency: parseFloat(hitFrequency.toFixed(1)),
            ldwRate: parseFloat(ldwRate.toFixed(1)),
            trueWinRate: parseFloat(trueWinRate.toFixed(1)),
            avgFinalBalance,
            medianFinalBalance,
            bankruptCount,
            bankruptRate: parseFloat(bankruptRate.toFixed(1)),
            avgROI: parseFloat(avgROI.toFixed(2)),
            avgMaxDrawdown: parseFloat(avgMaxDrawdown.toFixed(1)),
            avgSessionSpins,
            finalBalances,
            roiValues,
            sessionSpinsList,
            avgTrajectory
        };
    }

    /**
     * 執行非阻塞雙組 A/B 測試蒙地卡羅模擬
     */
    async runExperiment(experimentConfig, playerCount = 50, targetSpins = 300, initialBalance = 1000, onProgress = null) {
        if (this.telemetry) {
            this.telemetry.logEvent('AB_EXPERIMENT_INITIATED', {
                experimentId: experimentConfig.id || 'CUSTOM',
                playerCount,
                targetSpins,
                initialBalance
            });
        }

        if (onProgress) onProgress(10, '刻劃對照組 (Variant A) 蒙地卡羅軌跡...');
        await new Promise(r => setTimeout(r, 40));

        const resA = await this.simulateVariantGroupAsync(
            experimentConfig.variantA,
            playerCount,
            targetSpins,
            initialBalance,
            (p) => {
                if (onProgress) onProgress(10 + Math.round(p * 0.38), `[Variant A 模擬] 進度 ${p}%...`);
            }
        );

        if (onProgress) onProgress(50, '刻劃實驗組 (Variant B) 蒙地卡羅軌跡...');
        await new Promise(r => setTimeout(r, 40));

        const resB = await this.simulateVariantGroupAsync(
            experimentConfig.variantB,
            playerCount,
            targetSpins,
            initialBalance,
            (p) => {
                if (onProgress) onProgress(50 + Math.round(p * 0.38), `[Variant B 模擬] 進度 ${p}%...`);
            }
        );

        if (onProgress) onProgress(90, '執行 Welch\'s t-test (含自由度校正) 與雙比例 Z 檢定...');
        await new Promise(r => setTimeout(r, 40));

        // 統計檢定 (包含本金、ROI、破產率 Z 檢定與存活局數 Time-on-Device Welch's t-test)
        const balanceTTest = this.calcWelchTTest(resA.finalBalances, resB.finalBalances);
        const roiTTest = this.calcWelchTTest(resA.roiValues, resB.roiValues);
        const spinsTTest = this.calcWelchTTest(resA.sessionSpinsList || [], resB.sessionSpinsList || []);
        const bankruptZTest = this.calcTwoProportionZTest(resA.bankruptCount, playerCount, resB.bankruptCount, playerCount);

        // Delta 計算 (B vs A)
        const deltas = {
            rtp: parseFloat((resB.rtp - resA.rtp).toFixed(2)),
            volatilitySigma: parseFloat(((resB.volatilitySigma || 0) - (resA.volatilitySigma || 0)).toFixed(2)),
            hitFrequency: parseFloat(((resB.hitFrequency || 0) - (resA.hitFrequency || 0)).toFixed(1)),
            ldwRate: parseFloat(((resB.ldwRate || 0) - (resA.ldwRate || 0)).toFixed(1)),
            avgBalance: resB.avgFinalBalance - resA.avgFinalBalance,
            bankruptRate: parseFloat((resB.bankruptRate - resA.bankruptRate).toFixed(1)),
            avgROI: parseFloat((resB.avgROI - resA.avgROI).toFixed(2)),
            maxDrawdown: parseFloat((resB.avgMaxDrawdown - resA.avgMaxDrawdown).toFixed(1)),
            avgSessionSpins: resB.avgSessionSpins - resA.avgSessionSpins
        };

        // 自動診斷與勝者判定
        let winner = 'DRAW';
        let winnerReason = '';

        const anySig = balanceTTest.isSignificant || bankruptZTest.isSignificant || spinsTTest.isSignificant;
        if (anySig) {
            if (deltas.bankruptRate < 0 || (deltas.avgSessionSpins > 0 && deltas.avgROI >= 0)) {
                winner = 'VARIANT_B';
                winnerReason = `在同為 96.0% 理論 RTP 下，Variant B 在破產率控制 (${resB.bankruptRate}% vs ${resA.bankruptRate}%) 或資本留存上展現統計顯著優勢 (Welch's p = ${balanceTTest.pValue}, Z-p = ${bankruptZTest.pValue})。`;
            } else if (deltas.bankruptRate > 0 || deltas.avgSessionSpins < 0 || deltas.avgROI < 0) {
                winner = 'VARIANT_A';
                winnerReason = `在同為 96.0% 理論 RTP 下，Variant A (低波動高 LDW) 在延長玩家存活局數 (${resA.avgSessionSpins} 局 vs ${resB.avgSessionSpins} 局) 與降低清盤率 (${resA.bankruptRate}%) 上顯著優於高波動組 (p = ${Math.min(balanceTTest.pValue, bankruptZTest.pValue, spinsTTest.pValue)})。`;
            } else {
                winner = 'VARIANT_B';
                winnerReason = `兩組展現統計顯著行為分佈差異 (Welch's p = ${balanceTTest.pValue})。`;
            }
        } else {
            winner = 'INCONCLUSIVE';
            winnerReason = `在相同 96.0% 理論 RTP 下，兩組終值差異尚未達顯著水準 (Welch's p = ${balanceTTest.pValue} ≥ 0.05, 破產率 Z-p = ${bankruptZTest.pValue})，建議擴大玩家樣本數或延長目標局數以觀測尾端高波動分化。`;
        }

        const report = {
            timestamp: new Date().toISOString(),
            presetId: experimentConfig.id || 'CUSTOM',
            presetTitle: experimentConfig.title || '自訂 A/B 實驗',
            playerCount,
            targetSpins,
            initialBalance,
            variantA: resA,
            variantB: resB,
            stats: {
                balanceTTest,
                roiTTest,
                spinsTTest,
                bankruptZTest
            },
            deltas,
            winner,
            winnerReason
        };

        if (this.telemetry) {
            this.telemetry.logEvent('AB_EXPERIMENT_COMPLETED', {
                presetId: report.presetId,
                winner,
                pValue: balanceTTest.pValue,
                deltaRTP: deltas.rtp,
                deltaBankruptRate: deltas.bankruptRate
            });
        }

        if (onProgress) onProgress(100, 'A/B 蒙地卡羅實驗完成！');
        return report;
    }
}


/**
 * ABChartRenderer.js - A/B 測試數據圖表 Canvas 渲染引擎
 * 支援純 Vanilla JS + Canvas 繪製 High-DPI 賽博極客風格折線圖與條形圖。
 */

class ABChartRenderer {
    /**
     * 初始化 Canvas 並處理 High-DPI (Retina) 縮放機制
     */
    static setupCanvas(canvas) {
        if (!canvas) return null;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        
        const width = rect.width || canvas.clientWidth || 400;
        const height = rect.height || canvas.clientHeight || 260;

        canvas.width = width * dpr;
        canvas.height = height * dpr;

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        return { ctx, width, height };
    }

    /**
     * 繪製 A/B 兩組平均本金走勢圖 (Cumulative Balance Trajectory Line Chart)
     */
    static renderLineChart(canvas, trajectoryA, trajectoryB, nameA = 'Variant A', nameB = 'Variant B') {
        if (!canvas) return;

        const { ctx, width, height } = this.setupCanvas(canvas);
        ctx.clearRect(0, 0, width, height);

        const padding = { top: 40, right: 30, bottom: 40, left: 60 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        // 計算 Y 軸數值範圍
        const allVals = [...(trajectoryA || []), ...(trajectoryB || [])];
        if (allVals.length === 0) return;

        let minVal = Math.min(...allVals);
        let maxVal = Math.max(...allVals);

        if (minVal === maxVal) {
            minVal -= 100;
            maxVal += 100;
        }

        // 添加 10% 上下 padding 邊界
        const valRange = maxVal - minVal;
        minVal = Math.max(0, minVal - valRange * 0.1);
        maxVal = maxVal + valRange * 0.1;

        const maxPoints = Math.max(trajectoryA.length, trajectoryB.length);

        // 繪製背景網格與 Y 軸刻度
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#a0aec0';
        ctx.font = '11px "Fira Code", monospace';

        const yTicks = 5;
        for (let i = 0; i <= yTicks; i++) {
            const yRatio = i / yTicks;
            const yPos = padding.top + chartH * (1 - yRatio);
            const val = minVal + (maxVal - minVal) * yRatio;

            ctx.beginPath();
            ctx.moveTo(padding.left, yPos);
            ctx.lineTo(width - padding.right, yPos);
            ctx.stroke();

            ctx.textAlign = 'right';
            ctx.fillText(`$${Math.round(val)}`, padding.left - 8, yPos + 4);
        }

        // 繪製 X 軸刻度 (Spins)
        const xTicks = 6;
        for (let i = 0; i <= xTicks; i++) {
            const xRatio = i / xTicks;
            const xPos = padding.left + chartW * xRatio;
            const spinVal = Math.round((maxPoints - 1) * xRatio);

            ctx.beginPath();
            ctx.moveTo(xPos, padding.top);
            ctx.lineTo(xPos, height - padding.bottom);
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.fillText(`#${spinVal}`, xPos, height - padding.bottom + 18);
        }

        // 輔助點位轉換
        const getPoint = (idx, val) => {
            const x = padding.left + (idx / (maxPoints - 1)) * chartW;
            const y = padding.top + chartH * (1 - (val - minVal) / (maxVal - minVal));
            return { x, y };
        };

        // 繪製折線與陰影填滿函數
        const drawTrajectoryLine = (data, strokeColor, fillColor) => {
            if (!data || data.length === 0) return;

            // 繪製區域漸層陰影
            const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
            gradient.addColorStop(0, fillColor);
            gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');

            ctx.beginPath();
            const firstPt = getPoint(0, data[0]);
            ctx.moveTo(firstPt.x, firstPt.y);

            for (let i = 1; i < data.length; i++) {
                const pt = getPoint(i, data[i]);
                ctx.lineTo(pt.x, pt.y);
            }

            ctx.lineTo(padding.left + chartW, padding.top + chartH);
            ctx.lineTo(padding.left, padding.top + chartH);
            ctx.closePath();

            ctx.fillStyle = gradient;
            ctx.fill();

            // 繪製主要線條
            ctx.beginPath();
            ctx.moveTo(firstPt.x, firstPt.y);
            for (let i = 1; i < data.length; i++) {
                const pt = getPoint(i, data[i]);
                ctx.lineTo(pt.x, pt.y);
            }

            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 2.5;
            ctx.shadowColor = strokeColor;
            ctx.shadowBlur = 8;
            ctx.stroke();
            ctx.shadowBlur = 0; // 重置光暈
        };

        // 渲染 A 組 (青藍) 與 B 組 (霓虹粉)
        drawTrajectoryLine(trajectoryA, '#00f3ff', 'rgba(0, 243, 255, 0.15)');
        drawTrajectoryLine(trajectoryB, '#ff0055', 'rgba(255, 0, 85, 0.15)');

        // 繪製頂部圖例 (Legend)
        const legendY = 20;
        
        // Legend A
        ctx.fillStyle = '#00f3ff';
        ctx.fillRect(padding.left, legendY - 8, 14, 8);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(nameA, padding.left + 20, legendY);

        // Legend B
        ctx.fillStyle = '#ff0055';
        ctx.fillRect(padding.left + 180, legendY - 8, 14, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(nameB, padding.left + 200, legendY);
    }

    /**
     * 繪製 A/B 指標對比條形圖 (Bar Chart)
     */
    static renderBarChart(canvas, metricsData) {
        if (!canvas || !metricsData) return;

        const { ctx, width, height } = this.setupCanvas(canvas);
        ctx.clearRect(0, 0, width, height);

        const padding = { top: 40, right: 30, bottom: 40, left: 50 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        // metricsData: [ { label: 'RTP %', valA: 96.2, valB: 98.4 }, ... ]
        const categories = metricsData.map(m => m.label);
        const groupCount = categories.length;
        if (groupCount === 0) return;

        const groupWidth = chartW / groupCount;
        const barWidth = Math.min(24, groupWidth * 0.3);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;

        // X 軸基準線
        ctx.beginPath();
        ctx.moveTo(padding.left, height - padding.bottom);
        ctx.lineTo(width - padding.right, height - padding.bottom);
        ctx.stroke();

        metricsData.forEach((m, idx) => {
            const groupCenterX = padding.left + idx * groupWidth + groupWidth / 2;
            const barAX = groupCenterX - barWidth - 4;
            const barBX = groupCenterX + 4;

            const maxMetricVal = Math.max(Math.abs(m.valA), Math.abs(m.valB), 10);
            const hA = Math.min(chartH - 20, (Math.abs(m.valA) / (maxMetricVal * 1.2)) * chartH);
            const hB = Math.min(chartH - 20, (Math.abs(m.valB) / (maxMetricVal * 1.2)) * chartH);

            const yA = height - padding.bottom - hA;
            const yB = height - padding.bottom - hB;

            // 繪製 Bar A (Cyan)
            ctx.fillStyle = '#00f3ff';
            ctx.fillRect(barAX, yA, barWidth, hA);
            ctx.fillStyle = '#ffffff';
            ctx.font = '10px "Fira Code", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`${m.valA}${m.unit || ''}`, barAX + barWidth / 2, yA - 4);

            // 繪製 Bar B (Pink)
            ctx.fillStyle = '#ff0055';
            ctx.fillRect(barBX, yB, barWidth, hB);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(`${m.valB}${m.unit || ''}`, barBX + barWidth / 2, yB - 4);

            // X 軸標籤
            ctx.fillStyle = '#a0aec0';
            ctx.font = '11px "Noto Sans TC", sans-serif';
            ctx.fillText(m.label, groupCenterX, height - padding.bottom + 18);
        });
    }
}


/**
 * ExecutiveEngine.js - 高階決策與全系統整合引擎
 * 彙聯 TelemetryLogger、SimulationEngine 與 ABTestingEngine，
 * 提供全系統大數據指標調閱、一鍵全系統基準測試 (System Benchmark) 與 Executive 報告生成機制。
 */


class ExecutiveEngine {
    /**
     * @param {TelemetryLogger} telemetryLogger 
     * @param {SimulationEngine} simEngine 
     * @param {ABTestingEngine} abTestingEngine 
     * @param {CloudDataLakeEngine} cloudEngine 
     */
    constructor(telemetryLogger, simEngine, abTestingEngine, cloudEngine = null) {
        this.telemetry = telemetryLogger;
        this.simEngine = simEngine;
        this.abTestingEngine = abTestingEngine;
        this.cloudEngine = cloudEngine;
        this.dataSource = 'cloud'; // 'cloud' | 'local'
        this.lastBenchmarkReport = this.loadLastBenchmarkReport();
        this.globalPool = this.loadGlobalPool();

        // 監聽雲端大數據池同步
        if (this.cloudEngine && typeof this.cloudEngine.subscribeMBTIPool === 'function') {
            this.cloudEngine.subscribeMBTIPool((cloudSamples) => {
                if (Array.isArray(cloudSamples) && cloudSamples.length > 0) {
                    this.mergeCloudSamples(cloudSamples);
                }
            });
        }
    }

    setCloudEngine(cloudEngine) {
        this.cloudEngine = cloudEngine;
        if (this.cloudEngine && typeof this.cloudEngine.subscribeMBTIPool === 'function') {
            this.cloudEngine.subscribeMBTIPool((cloudSamples) => {
                if (Array.isArray(cloudSamples) && cloudSamples.length > 0) {
                    this.mergeCloudSamples(cloudSamples);
                }
            });
        }
    }

    setDataSource(source = 'cloud') {
        this.dataSource = source;
    }

    mergeCloudSamples(cloudSamples) {
        const existingKeys = new Set(this.globalPool.map(s => `${s.timestamp}_${s.profileKey}_${s.roi}`));
        let added = 0;
        cloudSamples.forEach(sample => {
            const key = `${sample.timestamp}_${sample.profileKey}_${sample.roi}`;
            if (!existingKeys.has(key)) {
                this.globalPool.push(sample);
                existingKeys.add(key);
                added++;
            }
        });
        if (added > 0) {
            this.saveGlobalPool();
            console.log(`[ExecutiveEngine] 已從雲端數據湖同步合流 ${added} 筆 MBTI 樣本，當前池總數: ${this.globalPool.length}`);
        }
    }

    loadLastBenchmarkReport() {
        try {
            const raw = localStorage.getItem('cyberslot_last_benchmark_report');
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            console.error('Failed to load last benchmark report from localStorage:', e);
            return null;
        }
    }

    saveLastBenchmarkReport() {
        try {
            if (this.lastBenchmarkReport) {
                localStorage.setItem('cyberslot_last_benchmark_report', JSON.stringify(this.lastBenchmarkReport));
            }
        } catch (e) {
            console.error('Failed to save last benchmark report to localStorage:', e);
        }
    }

    /**
     * 載入或初始化全系統 MBTI 模擬數據池 (Global Data Pool)
     */
    loadGlobalPool() {
        try {
            const raw = localStorage.getItem('cyberslot_mbti_global_pool');
            if (raw !== null) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    return parsed;
                }
            }
        } catch (e) {
            console.error('Failed to load global pool from localStorage:', e);
        }
        return [];
    }

    saveGlobalPool() {
        try {
            if (this.globalPool.length > 5000) {
                this.globalPool = this.globalPool.slice(-5000);
            }
            localStorage.setItem('cyberslot_mbti_global_pool', JSON.stringify(this.globalPool));
        } catch (e) {
            console.error('Failed to save global pool to localStorage:', e);
        }
    }

    recordPlayerSimulations(playerRecords) {
        if (!Array.isArray(playerRecords)) return;
        const validRecords = [];
        playerRecords.forEach(rec => {
            if (!rec) return;
            // 🛑 核心過濾：凡標記為中途離場(isAbandoned)、未完成(isUnfinished)或標記排除(excludedFromGlobalPool)的數據，一律不納入大數據池！
            if (rec.isAbandoned || rec.isUnfinished || rec.excludedFromGlobalPool) {
                console.log('[Global Pool Filter] 已過濾非完整/離場數據，不納入數據池統計:', rec);
                return;
            }
            if (rec.profileKey || rec.mbtiType) {
                const key = rec.profileKey || rec.mbtiType;
                const item = {
                    timestamp: new Date().toISOString(),
                    profileKey: key,
                    roi: parseFloat(rec.roi || 0),
                    finalBalance: rec.finalBalance !== undefined ? rec.finalBalance : 1000,
                    isBankrupt: !!rec.isBankrupt || rec.finalBalance < 20,
                    gambleWinRate: parseFloat(rec.gambleWinRate || 50),
                    spinsExecuted: rec.spinsExecuted || 100
                };
                this.globalPool.push(item);
                validRecords.push(item);
            }
        });
        this.saveGlobalPool();

        // 同步推送至雲端數據湖
        if (this.cloudEngine && typeof this.cloudEngine.syncMBTIPoolToCloud === 'function' && validRecords.length > 0) {
            this.cloudEngine.syncMBTIPoolToCloud(validRecords);
        }
    }

    clearGlobalPool() {
        this.globalPool = [];
        this.lastBenchmarkReport = null;
        localStorage.setItem('cyberslot_mbti_global_pool', JSON.stringify([]));
        localStorage.removeItem('cyberslot_last_benchmark_report');
    }

    /**
     * 🛡️ 重置本機模擬與遙測數據 (安全隔離版)
     * 僅清除當前瀏覽器的 LocalStorage 快取，絕不呼叫遠端 Firebase 刪除指令：
     * 1. 本地 Telemetry 事件日誌 (LocalStorage: cyberslot_telemetry_logs)
     * 2. 本地 MBTI 樣本池與基準報告 (LocalStorage: cyberslot_mbti_global_pool, cyberslot_last_benchmark_report)
     * 3. 若處於 Mock 展示模式，重置本地 Mock 數據湖緩存
     */
    clearLocalSystemData() {
        // 1. 清空本機 Telemetry 日誌
        this.telemetry.clearLogs();

        // 2. 清空全系統 MBTI 樣本池與基準報告快取
        this.clearGlobalPool();

        // 3. 若處於 Mock 模式，重置本地 Mock 展示數據湖
        if (this.cloudEngine && typeof this.cloudEngine.resetMockDataLake === 'function') {
            this.cloudEngine.resetMockDataLake();
        }

        console.log('[ExecutiveEngine] 🛡️ 本機模擬數據快取已安全清空 (遠端 Firebase 保持鎖定受保護)！');

        return {
            success: true,
            clearedAt: new Date().toISOString()
        };
    }

    generateSeedGlobalPool() {
        const seeds = [];
        const profiles = ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];

        profiles.forEach(pKey => {
            for (let i = 0; i < 15; i++) {
                let roi = 0;
                let isBankrupt = false;
                let gambleWinRate = 50;

                if (pKey === 'ESTP') {
                    roi = -60 + Math.random() * 140;
                    isBankrupt = Math.random() < 0.35;
                    gambleWinRate = 42 + Math.random() * 16;
                } else if (pKey === 'ISTJ') {
                    roi = -15 + Math.random() * 30;
                    isBankrupt = Math.random() < 0.05;
                    gambleWinRate = 50;
                } else if (pKey === 'ENFP') {
                    roi = -40 + Math.random() * 90;
                    isBankrupt = Math.random() < 0.20;
                    gambleWinRate = 45 + Math.random() * 12;
                } else if (pKey === 'INTJ') {
                    roi = -10 + Math.random() * 45;
                    isBankrupt = Math.random() < 0.10;
                    gambleWinRate = 48 + Math.random() * 10;
                }

                const finalBalance = Math.max(0, Math.round(1000 * (1 + roi / 100)));
                seeds.push({
                    timestamp: new Date().toISOString(),
                    profileKey: pKey,
                    roi: parseFloat(roi.toFixed(1)),
                    finalBalance,
                    isBankrupt,
                    gambleWinRate: parseFloat(gambleWinRate.toFixed(1)),
                    spinsExecuted: Math.floor(80 + Math.random() * 120)
                });
            }
        });
        return seeds;
    }

    /**
     * 取得全系統即時大數據指標 (包含手動試玩 + Bot 模擬 + A/B 實驗埋點，支援雲端全域聚合)
     */
    getSystemOverviewStats() {
        const logs = this.telemetry.logs || [];
        const summaryStats = this.telemetry.getSummaryStats();

        let totalBets = 0;
        let totalWins = 0;
        let totalSpins = 0;
        let realUserSpins = 0;
        let botSpins = 0;
        let ldwSpins = 0;
        let trueWinSpins = 0;
        let nearMissSpins = 0;

        const parSheet = SlotEngine.calculateTheoreticalPARSheet('STANDARD_96');

        const sessionSet = new Set();
        const mbtiStats = {
            ESTP: { spins: 0, winCount: 0, bet: 0, win: 0 },
            ISTJ: { spins: 0, winCount: 0, bet: 0, win: 0 },
            ENFP: { spins: 0, winCount: 0, bet: 0, win: 0 },
            INTJ: { spins: 0, winCount: 0, bet: 0, win: 0 }
        };

        logs.forEach(log => {
            if (log.sessionId) sessionSet.add(log.sessionId);

            if (log.eventType === 'SPIN_RESULT') {
                totalSpins++;
                const payload = log.payload || {};
                const bet = payload.totalBet || log.totalBet || 20;
                const win = payload.totalWin || 0;

                totalBets += bet;
                totalWins += win;

                if (win > 0 && win < bet) ldwSpins++;
                if (win >= bet) trueWinSpins++;
                if (payload.nearMiss) nearMissSpins++;

                if (log.isBot || payload.isBot) {
                    botSpins++;
                    const botType = payload.botType || payload.mbtiType;
                    if (botType && mbtiStats[botType]) {
                        mbtiStats[botType].spins++;
                        mbtiStats[botType].bet += bet;
                        mbtiStats[botType].win += win;
                        if (win > 0) mbtiStats[botType].winCount++;
                    }
                } else {
                    realUserSpins++;
                }
            }
        });

        const ldwRate = totalSpins > 0 ? parseFloat(((ldwSpins / totalSpins) * 100).toFixed(1)) : 0;
        const trueWinRate = totalSpins > 0 ? parseFloat(((trueWinSpins / totalSpins) * 100).toFixed(1)) : 0;
        const hitFrequency = totalSpins > 0 ? parseFloat((((ldwSpins + trueWinSpins) / totalSpins) * 100).toFixed(1)) : parSheet.compositeHitFrequency;

        // 若啟用雲端大數據模式且雲端有全域累積數據，將雲端跨裝置大數據注入
        if (this.dataSource === 'cloud' && this.cloudEngine && this.cloudEngine.cachedCloudOverview) {
            const cloud = this.cloudEngine.cachedCloudOverview;
            const combinedEvents = Math.max(summaryStats.totalEvents, cloud.totalEvents || 0);
            const combinedSpins = Math.max(totalSpins, cloud.totalSpins || 0);
            const combinedBets = Math.max(totalBets, cloud.totalBets || 0);
            const combinedWins = Math.max(totalWins, cloud.totalWins || 0);
            const ggr = combinedBets - combinedWins;
            const systemRTP = combinedBets > 0 ? ((combinedWins / combinedBets) * 100).toFixed(2) : parSheet.theoreticalRTP.toFixed(2);
            const cltBounds = parSheet.get95ConfidenceBounds(combinedSpins || 100);

            return {
                totalEvents: combinedEvents,
                totalSpins: combinedSpins,
                realUserSpins: Math.max(realUserSpins, cloud.realUserSpins || 0),
                botSpins: Math.max(botSpins, cloud.botSpins || 0),
                totalBets: combinedBets,
                totalWins: combinedWins,
                ggr,
                systemRTP: parseFloat(systemRTP),
                theoreticalRTP: parSheet.theoreticalRTP,
                volatilitySigma: parSheet.lineStdDev,
                hitFrequency,
                ldwRate,
                trueWinRate,
                nearMissSpins,
                cltBounds,
                parSheet,
                activeSessions: Math.max(sessionSet.size, cloud.activeSessionsCount || 1),
                storageKB: summaryStats.storageKB,
                isCloudAggregated: true,
                mbtiStats
            };
        }

        const ggr = totalBets - totalWins;
        const systemRTP = totalBets > 0 ? ((totalWins / totalBets) * 100).toFixed(2) : parSheet.theoreticalRTP.toFixed(2);
        const cltBounds = parSheet.get95ConfidenceBounds(totalSpins || 100);

        return {
            totalEvents: summaryStats.totalEvents,
            totalSpins,
            realUserSpins,
            botSpins,
            totalBets,
            totalWins,
            ggr,
            systemRTP: parseFloat(systemRTP),
            theoreticalRTP: parSheet.theoreticalRTP,
            volatilitySigma: parSheet.lineStdDev,
            hitFrequency,
            ldwRate,
            trueWinRate,
            nearMissSpins,
            cltBounds,
            parSheet,
            activeSessions: sessionSet.size,
            storageKB: summaryStats.storageKB,
            isCloudAggregated: false,
            mbtiStats
        };
    }

    /**
     * 取得 MBTI 四大人格全累積大數據分佈矩陣 (計算自全系統 Global Data Pool)
     */
    getMBTIReturnAndProfitMatrix(multiBotResults = null) {
        if (multiBotResults) {
            const recordsToRecord = [];
            Object.keys(multiBotResults).forEach(k => {
                const res = multiBotResults[k];
                recordsToRecord.push({
                    profileKey: k,
                    roi: res.roi,
                    finalBalance: res.finalBalance,
                    isBankrupt: res.finalBalance < 20,
                    gambleWinRate: res.gambleWinRate,
                    spinsExecuted: res.spinsExecuted
                });
            });
            this.recordPlayerSimulations(recordsToRecord);
        }

        const keys = ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];

        return keys.map(key => {
            const profile = MBTI_PROFILES[key];
            const samples = this.globalPool.filter(s => s.profileKey === key);
            const n = samples.length;

            if (n === 0) {
                return {
                    mbtiType: key,
                    name: profile.name,
                    avatar: profile.avatar,
                    sampleCount: 0,
                    spinsExecuted: 0,
                    finalBalance: 1000,
                    roi: '0.0',
                    winRate: '0.0',
                    gambleWinRate: '0.0',
                    gambleWins: 0,
                    gambleCount: 0,
                    stopReason: '大數據池無數據',
                    bankrupt: false,
                    bankruptRate: 0,
                    roiArray: [0],
                    gambleWinRateArray: [50],
                    q1ROI: 0, medianROI: 0, q3ROI: 0,
                    ci95Lower: 0, ci95Upper: 0, ci95Margin: 0
                };
            }

            const roiArray = samples.map(s => s.roi).sort((a, b) => a - b);
            const meanROI = roiArray.reduce((a, b) => a + b, 0) / n;
            const medianROI = roiArray[Math.floor(n / 2)];
            const q1ROI = roiArray[Math.floor(n * 0.25)];
            const q3ROI = roiArray[Math.floor(n * 0.75)];

            const bankruptCount = samples.filter(s => s.isBankrupt).length;
            const bankruptRate = (bankruptCount / n) * 100;
            const p = bankruptCount / n;
            const se = Math.sqrt((p * (1 - p)) / n);
            const ci95Margin = (1.96 * se) * 100;
            const ci95Lower = Math.max(0, bankruptRate - ci95Margin);
            const ci95Upper = Math.min(100, bankruptRate + ci95Margin);

            const gambleWinRateArray = samples.map(s => s.gambleWinRate).sort((a, b) => a - b);
            const meanGambleWinRate = gambleWinRateArray.reduce((a, b) => a + b, 0) / n;
            const medianGambleWinRate = gambleWinRateArray[Math.floor(n / 2)];

            const avgFinalBalance = Math.round(samples.reduce((a, b) => a + (b.finalBalance || 0), 0) / n);
            const avgSpins = Math.round(samples.reduce((a, b) => a + (b.spinsExecuted || 100), 0) / n);

            const latestRun = (multiBotResults && multiBotResults[key]) ? {
                roi: parseFloat(multiBotResults[key].roi),
                finalBalance: multiBotResults[key].finalBalance,
                isBankrupt: multiBotResults[key].finalBalance < 20,
                gambleWinRate: parseFloat(multiBotResults[key].gambleWinRate),
                spinsExecuted: multiBotResults[key].spinsExecuted
            } : (samples.length > 0 ? {
                roi: samples[samples.length - 1].roi,
                finalBalance: samples[samples.length - 1].finalBalance,
                isBankrupt: samples[samples.length - 1].isBankrupt,
                gambleWinRate: samples[samples.length - 1].gambleWinRate,
                spinsExecuted: samples[samples.length - 1].spinsExecuted
            } : null);

            return {
                mbtiType: key,
                name: profile.name,
                avatar: profile.avatar,
                sampleCount: n,
                spinsExecuted: avgSpins,
                finalBalance: avgFinalBalance,
                roi: meanROI.toFixed(1),
                winRate: (100 - bankruptRate).toFixed(1),
                gambleWinRate: meanGambleWinRate.toFixed(1),
                gambleWins: Math.round(n * (meanGambleWinRate / 100)),
                gambleCount: n,
                stopReason: `大數據池累積 N=${n} 樣本`,
                bankrupt: bankruptRate > 50,
                bankruptRate: parseFloat(bankruptRate.toFixed(1)),
                roiArray,
                gambleWinRateArray,
                q1ROI: parseFloat(q1ROI.toFixed(1)),
                medianROI: parseFloat(medianROI.toFixed(1)),
                q3ROI: parseFloat(q3ROI.toFixed(1)),
                ci95Margin: parseFloat(ci95Margin.toFixed(1)),
                ci95Lower: parseFloat(ci95Lower.toFixed(1)),
                ci95Upper: parseFloat(ci95Upper.toFixed(1)),
                meanGambleWinRate: parseFloat(meanGambleWinRate.toFixed(1)),
                medianGambleWinRate: parseFloat(medianGambleWinRate.toFixed(1)),
                latestRun,
                historicalSamples: samples
            };
        });
    }

    /**
     * ⚡ 執行一鍵全系統基準測試 (One-Click System Benchmark)
     * 會依次觸發 4 大 MBTI 人格批次測試 + 蒙地卡羅 A/B 實驗試算
     */
    async runSystemBenchmark(onProgress = null) {
        const updateProgress = (percent, msg) => {
            if (onProgress) onProgress(percent, msg);
        };

        updateProgress(5, '正在初始化全系統基準測試與 Telemetry 埋點...');

        // 1. 記錄 AB_EXPERIMENT_INITIATED Telemetry
        this.telemetry.logEvent('AB_EXPERIMENT_INITIATED', {
            experimentType: 'FULL_SYSTEM_BENCHMARK',
            preset: 'RTP_VOLATILITY',
            botProfiles: ['ESTP', 'ISTJ', 'ENFP', 'INTJ']
        }, {
            balance: 1000,
            betPerLine: 1,
            totalBet: 20
        });

        // 2. 執行 4 大 MBTI 批次模擬 (各 100 局)
        updateProgress(20, '正在執行 4 大 MBTI 人格全自動對比測試 (各 100 局)...');
        await new Promise(r => setTimeout(r, 200)); // 小微延遲讓 UI 渲染
        const mbtiResults = this.simEngine.runMultiBotComparison(100, 1000);
        const mbtiMatrix = this.getMBTIReturnAndProfitMatrix(mbtiResults);

        // 3. 執行 A/B 蒙地卡羅平行模擬 (50 玩家 x 200 局)
        updateProgress(50, '正在發起雙組蒙地卡羅 (Monte Carlo) 平行模擬測試 (100 位玩家)...');
        const preset = AB_EXPERIMENT_PRESETS.RTP_VOLATILITY;

        const abReport = await this.abTestingEngine.runExperiment(
            preset,
            50,   // 每組 50 位玩家
            200,  // 每人 200 局
            1000, // 初始本金 $1000
            (p, msg) => {
                const scaledP = 50 + Math.round(p * 0.45); // 50% 到 95%
                updateProgress(scaledP, `[A/B Engine] ${msg}`);
            }
        );

        updateProgress(96, '正在匯總大數據指標並構建 Executive Analytics Brief...');

        // 4. 記錄 AB_EXPERIMENT_COMPLETED Telemetry
        this.telemetry.logEvent('AB_EXPERIMENT_COMPLETED', {
            experimentType: 'FULL_SYSTEM_BENCHMARK',
            winner: abReport.winner,
            pValue: abReport.stats.balanceTTest.pValue,
            isSignificant: abReport.stats.balanceTTest.isSignificant
        }, {
            balance: 1000,
            betPerLine: 1,
            totalBet: 20
        });

        // 5. 計算 Top MBTI 人格與決策建議
        const overview = this.getSystemOverviewStats();
        const topMBTI = [...mbtiMatrix].sort((a, b) => parseFloat(b.roi) - parseFloat(a.roi))[0];
        const takeaways = this.generateExecutiveTakeaways(overview, mbtiMatrix, abReport, topMBTI);

        const benchmarkReport = {
            timestamp: new Date().toISOString(),
            overview,
            mbtiMatrix,
            topMBTI,
            abReport,
            takeaways
        };

        this.lastBenchmarkReport = benchmarkReport;
        this.saveLastBenchmarkReport();
        updateProgress(100, '✅ 全系統基準測試順利完成！');

        return benchmarkReport;
    }

    /**
     * 生成高階決策建議與診斷摘要 (Executive Takeaways)
     */
    generateExecutiveTakeaways(overview, mbtiMatrix, abReport, topMBTI) {
        const takeaways = [];

        // 1. MBTI 收益策略評定
        if (topMBTI) {
            takeaways.push({
                type: 'TOP_PERFORMER',
                title: `🏆 最佳營收表現人格：${topMBTI.avatar} ${topMBTI.mbtiType} (${topMBTI.name})`,
                desc: `在 100 局基準測試中展現最佳淨 ROI (${topMBTI.roi}%)，最終本金 $${topMBTI.finalBalance.toLocaleString()}。${
                    topMBTI.mbtiType === 'INTJ' ? '證明 2% 動態風控模型在高局數中具有優秀風險防禦力。' :
                    topMBTI.mbtiType === 'ESTP' ? '激進 Gamble 連勝策略創造了極高派彩上限。' :
                    '策略性控籌展現穩定留存。'
                }`
            });
        }

        // 2. A/B 實驗顯著性結論
        const abWinner = abReport.winner;
        const pVal = abReport.stats.balanceTTest.pValue;
        const isSig = abReport.stats.balanceTTest.isSignificant;

        if (isSig) {
            takeaways.push({
                type: 'AB_WINNER',
                title: `📊 A/B 測試結果：${abReport.winnerReason.split('。')[0]}`,
                desc: `Welch's t-test p-value = ${pVal} (p < 0.05 達顯著水準)。建議即刻推行 Variant B (${abReport.variantB.variantName}) 設定檔至正式生產環境。`
            });
        } else {
            takeaways.push({
                type: 'AB_DRAW',
                title: `⚖️ A/B 測試結果：兩組無統計顯著差異 (p = ${pVal})`,
                desc: `目前樣本數或波動度不足以證明 Variant B 具有明顯優勢，建議擴大樣本數或調整 Wild 權重參數。`
            });
        }

        // 3. 風險與 RTP 水位監控
        const rtpDiff = (overview.systemRTP - 96.0).toFixed(2);
        takeaways.push({
            type: 'SYSTEM_RTP',
            title: `🎰 系統總體 RTP 水位：${overview.systemRTP}% (基準 96.00%)`,
            desc: Math.abs(rtpDiff) < 2
                ? '系統總派彩回報率符合數值企劃標準模型 (約 96%)，莊家毛利 (GGR) 穩定拉開。'
                : `整體派彩呈現 ${rtpDiff > 0 ? '偏高 (大獎頻出)' : '偏低 (風控收緊)'} 趨勢 (偏差 Δ ${rtpDiff}%)。`
        });

        return takeaways;
    }

    /**
     * 生成 Executive Brief 報告文字 (Markdown 格式)
     */
    generateExecutiveReportMarkdown(report = this.lastBenchmarkReport) {
        if (!report) return '⚠️ 尚未執行全系統基準測試。請點擊「⚡ 執行一鍵全系統基準測試」。';

        const { timestamp, overview, mbtiMatrix, topMBTI, abReport, takeaways } = report;
        const dateStr = new Date(timestamp).toLocaleString();

        let md = `# 👑 CYBER SLOT Executive Analytics Brief (高階決策總覽報告)\n`;
        md += `**報告產出時間**：${dateStr}  \n`;
        md += `**系統版本**：v1.0 (Monte Carlo Engine & MBTI Bot Multi-Agent)\n\n`;

        md += `---\n\n`;

        md += `## 1. 📊 核心大數據營收與 PAR Sheet 數學指標 (System KPIs & PAR Sheet Metrics)\n\n`;
        md += `| 數據指標 (Metric) | 數據值 (Value) | 備註說明 |\n`;
        md += `| :--- | :--- | :--- |\n`;
        md += `| **全系統總追蹤事件** | \`${overview.totalEvents.toLocaleString()}\` Events | 包含手動試玩, Bot 模擬與 A/B 實驗埋點 |\n`;
        md += `| **總旋轉局數 (Total Spins)** | \`${overview.totalSpins.toLocaleString()}\` 局 | 玩家試玩 (${overview.realUserSpins}) + Bot (${overview.botSpins}) |\n`;
        md += `| **總下注額 (Total Handle)** | \`$${overview.totalBets.toLocaleString()}\` | 全系統歷史玩家投入之總金額 |\n`;
        md += `| **總派彩額 (Total Payout)** | \`$${overview.totalWins.toLocaleString()}\` | 全系統中獎與 Gamble 總發放獎金 |\n`;
        md += `| **莊家毛利 (GGR)** | \`$${overview.ggr.toLocaleString()}\` | System Gross Gaming Revenue |\n`;
        md += `| **理論精算 RTP vs 實測 RTP** | 理論 \`96.00%\` / 實測 \`${overview.systemRTP}%\` | 95% CLT 收斂區間: \`[${overview.cltBounds ? overview.cltBounds.lower : 90}% ~ ${overview.cltBounds ? overview.cltBounds.upper : 102}%]\` |\n`;
        md += `| **單線波動度 (Volatility σ)** | \`σ = ${overview.volatilitySigma || 7.19}\` | 高波動模型為 \`σ = 13.47\` |\n`;
        md += `| **實測中獎率 (HF%) / 假贏率 (LDW%)** | HF \`${overview.hitFrequency || 0}%\` (LDW \`${overview.ldwRate || 0}%\` / 真贏 \`${overview.trueWinRate || 0}%\`) | LDW 為派彩小於總押注 ($20) 之假贏局 |\n\n`;

        md += `## 2. 🤖 MBTI 玩家行為與獲利對比 (Persona Benchmark Matrix)\n\n`;
        md += `| MBTI 人格 | 測試局數 | 最終本金 | 淨 ROI % | 基礎勝率 | Gamble 成功率 | 離場狀態 |\n`;
        md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;
        mbtiMatrix.forEach(r => {
            md += `| **${r.avatar} ${r.mbtiType} (${r.name})** | ${r.spinsExecuted} 局 | $${r.finalBalance.toLocaleString()} | **${r.roi}%** | ${r.winRate}% | ${r.gambleWinRate}% (${r.gambleWins}/${r.gambleCount}) | ${r.stopReason} |\n`;
        });
        md += `\n`;

        md += `## 3. 📈 A/B 實驗蒙地卡羅勝者診斷 (A/B Winner & Statistical Diagnostics)\n\n`;
        md += `- **實驗名稱**：${abReport.presetTitle}\n`;
        md += `- **樣本規模**：雙組計 ${abReport.variantA.playerCount + abReport.variantB.playerCount} 位玩家 (目標每人 ${abReport.targetSpins} 局)\n`;
        md += `- **Variant A (對照組)**：RTP = \`${abReport.variantA.rtp}%\` | 破產率 = \`${abReport.variantA.bankruptRate}%\` | 平均本金 = \`$${abReport.variantA.avgFinalBalance}\`\n`;
        md += `- **Variant B (實驗組)**：RTP = \`${abReport.variantB.rtp}%\` | 破產率 = \`${abReport.variantB.bankruptRate}%\` | 平均本金 = \`$${abReport.variantB.avgFinalBalance}\`\n`;
        md += `- **統計檢定 p-value**：Welch's t-test p = \`${abReport.stats.balanceTTest.pValue}\` (${abReport.stats.balanceTTest.isSignificant ? '統計上顯著 p < 0.05' : '未達顯著 p ≥ 0.05'})\n`;
        md += `- **勝者宣告**：**${abReport.winner === 'VARIANT_B' ? 'Variant B (實驗組優勝)' : abReport.winner === 'VARIANT_A' ? 'Variant A (對照組優勝)' : '兩組平手 / 無顯著差異'}**\n\n`;

        md += `## 4. 💡 專家決策建議與行動指南 (Executive Actionable Insights)\n\n`;
        takeaways.forEach((t, i) => {
            md += `### ${i + 1}. ${t.title}\n`;
            md += `${t.desc}\n\n`;
        });

        return md;
    }

    /**
     * 匯出完整綜合數據包 (JSON)
     */
    exportSystemDataBundleJSON(report = this.lastBenchmarkReport) {
        const bundle = {
            exportTime: new Date().toISOString(),
            systemOverview: this.getSystemOverviewStats(),
            telemetryLogs: this.telemetry.logs,
            lastBenchmarkReport: report
        };

        const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(bundle, null, 2));
        const dlAnchor = document.createElement('a');
        dlAnchor.setAttribute("href", dataStr);
        dlAnchor.setAttribute("download", `CyberSlot_Executive_DataBundle_${Date.now()}.json`);
        document.body.appendChild(dlAnchor);
        dlAnchor.click();
        dlAnchor.remove();
    }

    /**
     * 匯出綜合報表 (CSV Bundle)
     */
    exportSystemDataBundleCSV(report = this.lastBenchmarkReport) {
        const overview = this.getSystemOverviewStats();
        const csvRows = [];

        csvRows.push(['=== Executive System Overview ===']);
        csvRows.push(['Metric', 'Value']);
        csvRows.push(['Total Events', overview.totalEvents]);
        csvRows.push(['Total Spins', overview.totalSpins]);
        csvRows.push(['Real User Spins', overview.realUserSpins]);
        csvRows.push(['Bot Spins', overview.botSpins]);
        csvRows.push(['Total Bets ($)', overview.totalBets]);
        csvRows.push(['Total Wins ($)', overview.totalWins]);
        csvRows.push(['GGR ($)', overview.ggr]);
        csvRows.push(['System RTP %', overview.systemRTP]);
        csvRows.push([]);

        if (report && report.mbtiMatrix) {
            csvRows.push(['=== MBTI Persona Benchmark Matrix ===']);
            csvRows.push(['MBTI Type', 'Spins Executed', 'Final Balance', 'Net ROI %', 'Win Rate %', 'Gamble Win Rate %', 'Stop Reason']);
            report.mbtiMatrix.forEach(r => {
                csvRows.push([r.mbtiType, r.spinsExecuted, r.finalBalance, r.roi, r.winRate, r.gambleWinRate, r.stopReason]);
            });
            csvRows.push([]);
        }

        if (report && report.abReport) {
            const { variantA, variantB, deltas } = report.abReport;
            csvRows.push(['=== A/B Monte Carlo Benchmark Report ===']);
            csvRows.push(['Metric', 'Variant A', 'Variant B', 'Delta']);
            csvRows.push(['RTP %', variantA.rtp, variantB.rtp, deltas.rtp]);
            csvRows.push(['Bankrupt Rate %', variantA.bankruptRate, variantB.bankruptRate, deltas.bankruptRate]);
            csvRows.push(['Avg Final Balance', variantA.avgFinalBalance, variantB.avgFinalBalance, deltas.avgBalance]);
            csvRows.push(['Net ROI %', variantA.avgROI, variantB.avgROI, deltas.avgROI]);
            csvRows.push(['p-value (Welch t-test)', report.abReport.stats.balanceTTest.pValue, '', '']);
            csvRows.push(['Winner', report.abReport.winner, report.abReport.winnerReason, '']);
        }

        const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + csvRows.map(e => e.join(",")).join("\n");
        const encodedUri = encodeURI(csvContent);
        const link = document.createElement("a");
        link.setAttribute("href", encodedUri);
        link.setAttribute("download", `CyberSlot_Executive_Summary_${Date.now()}.csv`);
        document.body.appendChild(link);
        link.click();
        link.remove();
    }
}


/**
 * ExecutiveChartRenderer.js - Executive Dashboard 高階圖表 Canvas 渲染引擎
 * 支援 High-DPI (Retina) Canvas 2D 繪製 MBTI 四大人格全方位對比直方圖與全系統營收累積走勢圖。
 */

class ExecutiveChartRenderer {
    /**
     * 初始化 Canvas 並處理 High-DPI 縮放機制
     */
    static setupCanvas(canvas) {
        if (!canvas) return null;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();

        const width = rect.width || canvas.clientWidth || 400;
        const height = rect.height || canvas.clientHeight || 260;

        canvas.width = width * dpr;
        canvas.height = height * dpr;

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        return { ctx, width, height };
    }

    /**
     * 繪製 4 大 MBTI 人格全方位統計圖 (1x3 Subplots Layout, 參考 Seaborn 統計視覺化)
     * 支援 Layered Dot Plot (相同半徑 dot plot + 歷史灰點背景雲 + 前景霓虹發光焦點)
     * Subplot 1: 莊家淨收益率 % (House Net Margin % 分佈與中位數)
     * Subplot 2: 玩家籌碼清盤率 % (Player Depletion Rate, 95% CI 風控區間)
     * Subplot 3: Gamble 莊家勝率 % (House Gamble Win Rate 分佈與期望值)
     */
    static renderMBTIRadarBarChart(canvas, mbtiMatrix, viewMode = 'all') {
        const setup = this.setupCanvas(canvas);
        if (!setup) return;
        const { ctx, width, height } = setup;

        ctx.clearRect(0, 0, width, height);

        const hasData = mbtiMatrix && mbtiMatrix.some(m => (m.sampleCount && m.sampleCount > 0) || m.latestRun);
        if (!hasData) {
            ctx.fillStyle = '#8a99ad';
            ctx.font = '14px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('📊 尚無 MBTI 模擬數據（數據池已清空）。請執行「⚡ 執行一鍵全系統基準測試」或「🤖 MBTI 模擬」。', width / 2, height / 2);
            return;
        }

        // 定義 Seaborn 風格專屬調色盤 (ESTP: #FF1744, ISTJ: #00E5FF, ENFP: #00E676, INTJ: #D500F9)
        const palette = {
            ESTP: { color: '#FF1744', name: 'ESTP 激進', glow: 'rgba(255, 23, 68, 0.6)' },
            ISTJ: { color: '#00E5FF', name: 'ISTJ 嚴謹', glow: 'rgba(0, 229, 255, 0.6)' },
            ENFP: { color: '#00E676', name: 'ENFP 隨性', glow: 'rgba(0, 230, 118, 0.6)' },
            INTJ: { color: '#D500F9', name: 'INTJ 理性', glow: 'rgba(213, 0, 249, 0.6)' }
        };

        const botKeys = ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
        const dotRadius = 3.5; // 固定相同半徑，遵循視覺編碼單一原則

        // Layout: 1x3 獨立子圖佈局
        const outerPadding = { top: 40, right: 20, bottom: 45, left: 45 };
        const gap = 35;
        const totalW = width - outerPadding.left - outerPadding.right;
        const subplotW = Math.max(100, (totalW - gap * 2) / 3);
        const subplotH = height - outerPadding.top - outerPadding.bottom;

        const subplots = [
            { id: 'houseMargin', title: '1. 莊家淨收益率 % 分佈 (House Net Margin %)', yLabel: '莊家收益 %', minY: -100, maxY: 100, zeroLine: true },
            { id: 'bankrupt', title: '2. 玩家籌碼清盤率 % (Player Depletion Rate, 95% CI)', yLabel: '清盤率 %', minY: 0, maxY: 100, refLine: 50 },
            { id: 'gamble', title: '3. Gamble 莊家勝率 % (House Gamble Win Rate)', yLabel: '莊家勝率 %', minY: 0, maxY: 100, refLine: 50 }
        ];

        subplots.forEach((sp, spIdx) => {
            const spLeft = outerPadding.left + spIdx * (subplotW + gap);
            const spTop = outerPadding.top;
            const spRight = spLeft + subplotW;
            const spBottom = spTop + subplotH;

            // 1. 子圖底色背景與框線
            ctx.fillStyle = 'rgba(15, 23, 42, 0.4)';
            ctx.fillRect(spLeft, spTop, subplotW, subplotH);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
            ctx.lineWidth = 1;
            ctx.strokeRect(spLeft, spTop, subplotW, subplotH);

            // 2. 子圖頂部標題
            ctx.fillStyle = '#f1f5f9';
            ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(sp.title, spLeft + subplotW / 2, spTop - 12);

            // 3. Y 軸刻度線與數值
            const ySteps = 4;
            ctx.font = '10px "Fira Code", monospace';
            ctx.fillStyle = '#64748b';
            for (let i = 0; i <= ySteps; i++) {
                const ratio = i / ySteps;
                const yVal = sp.minY + (sp.maxY - sp.minY) * ratio;
                const yPos = spBottom - ratio * subplotH;

                ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
                ctx.beginPath();
                ctx.moveTo(spLeft, yPos);
                ctx.lineTo(spRight, yPos);
                ctx.stroke();

                if (spIdx === 0 || i % 2 === 0) {
                    ctx.textAlign = 'right';
                    const txt = `${Math.round(yVal)}%`;
                    ctx.fillText(txt, spLeft - 6, yPos + 3);
                }
            }

            // 4. 基準水平虛線
            if (sp.zeroLine) {
                const zeroY = spBottom - ((0 - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(spLeft, zeroY);
                ctx.lineTo(spRight, zeroY);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            if (sp.refLine !== undefined) {
                const refY = spBottom - ((sp.refLine - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(spLeft, refY);
                ctx.lineTo(spRight, refY);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // 5. 繪製 4 大 MBTI 人格數據項目
            const botStep = subplotW / botKeys.length;
            botKeys.forEach((key, bIdx) => {
                const xCenter = spLeft + bIdx * botStep + botStep / 2;
                const item = mbtiMatrix.find(m => m.mbtiType === key) || {};
                const pColor = palette[key] ? palette[key].color : '#ffffff';
                const pGlow = palette[key] ? palette[key].glow : 'rgba(255,255,255,0.2)';
                const samples = item.historicalSamples || [];

                // X 軸標籤 (人格 Key)
                ctx.fillStyle = pColor;
                ctx.font = 'bold 11px "Fira Code", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(key, xCenter, spBottom + 18);

                if (sp.id === 'houseMargin') {
                    // --- Subplot 1: 莊家淨收益率 % (House Margin = - Player ROI) ---
                    const zeroY = spBottom - ((0 - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // A. 歷史大數據散點雲 (Historical Dot Cloud) - 半徑相同，低飽和淡灰
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const val = -parseFloat(s.roi || 0);
                            const valClamped = Math.max(sp.minY, Math.min(sp.maxY, val));
                            const yDot = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitter = Math.sin(sIdx * 13.37 + bIdx * 42.19) * (botStep * 0.35);

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitter, yDot, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });

                        // 歷史中位數標記線 (Median Bar)
                        const medianVal = -parseFloat(item.medianROI || item.roi || 0);
                        const yMedian = spBottom - ((Math.max(sp.minY, Math.min(sp.maxY, medianVal)) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
                        ctx.lineWidth = 1.5;
                        ctx.setLineDash([3, 3]);
                        ctx.beginPath();
                        ctx.moveTo(xCenter - 10, yMedian);
                        ctx.lineTo(xCenter + 10, yMedian);
                        ctx.stroke();
                        ctx.setLineDash([]);
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑，高飽和霓虹外發光 + 頂層渲染
                    if (viewMode === 'all' || viewMode === 'current') {
                        const latestVal = item.latestRun ? -parseFloat(item.latestRun.roi) : -parseFloat(item.roi || 0);
                        const valClamped = Math.max(sp.minY, Math.min(sp.maxY, latestVal));
                        const yPos = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                        // 霓虹發光外圈
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.fillStyle = pColor;
                        ctx.beginPath();
                        ctx.arc(xCenter, yPos, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yPos, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 數值標籤
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        const sign = latestVal >= 0 ? '+' : '';
                        ctx.fillText(`${sign}${Math.round(latestVal)}%`, xCenter, yPos < zeroY ? yPos - 8 : yPos + 14);
                    }

                } else if (sp.id === 'bankrupt') {
                    // --- Subplot 2: 玩家籌碼清盤率 PointPlot + 95% CI 風控棒 ---
                    let bankruptRate = item.bankruptRate !== undefined ? item.bankruptRate : (item.finalBalance <= 0 ? 100 : 0);
                    const bClamped = Math.max(sp.minY, Math.min(sp.maxY, bankruptRate));
                    const yPoint = spBottom - ((bClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // 95% CI 誤差垂直線 (自 Global Pool 樣本計算之確切信賴區間)
                    const ciLower = item.ci95Lower !== undefined ? item.ci95Lower : Math.max(0, bankruptRate - 12);
                    const ciUpper = item.ci95Upper !== undefined ? item.ci95Upper : Math.min(100, bankruptRate + 12);

                    const yCiTop = spBottom - ((Math.min(100, ciUpper) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                    const yCiBot = spBottom - ((Math.max(0, ciLower) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    ctx.strokeStyle = pColor;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(xCenter, yCiTop);
                    ctx.lineTo(xCenter, yCiBot);
                    ctx.stroke();

                    // 帽子 (Cap Size 0.1)
                    const capW = 5;
                    ctx.beginPath();
                    ctx.moveTo(xCenter - capW, yCiTop);
                    ctx.lineTo(xCenter + capW, yCiTop);
                    ctx.moveTo(xCenter - capW, yCiBot);
                    ctx.lineTo(xCenter + capW, yCiBot);
                    ctx.stroke();

                    // A. 歷史大數據散點雲 (Historical Dot Cloud)
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const depVal = s.isBankrupt ? 100 : 0;
                            const yDot = spBottom - ((depVal - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitterX = Math.sin(sIdx * 11.19 + bIdx * 37.81) * (botStep * 0.3);
                            const jitterY = Math.cos(sIdx * 7.7) * 3;

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitterX, yDot + jitterY, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑 + 霓虹發光
                    if (viewMode === 'all' || viewMode === 'current') {
                        ctx.fillStyle = pColor;
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.beginPath();
                        ctx.arc(xCenter, yPoint, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yPoint, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 數值標記
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        ctx.fillText(`${Math.round(bankruptRate)}%`, xCenter, yCiTop - 6);
                    }

                } else if (sp.id === 'gamble') {
                    // --- Subplot 3: Gamble 莊家勝率 (House Gamble Win Rate = 100 - Player Win Rate) ---
                    const playerWinRate = parseFloat(item.gambleWinRate !== undefined ? item.gambleWinRate : (item.gambleWins ? (item.gambleWins / item.gambleCount * 100) : 50));
                    const houseWinRate = 100 - playerWinRate;
                    const wClamped = Math.max(sp.minY, Math.min(sp.maxY, houseWinRate));
                    const yCenter = spBottom - ((wClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // 箱形圖 (Box)
                    const boxW = botStep * 0.45;
                    const boxH = 22;
                    const boxY = yCenter - boxH / 2;

                    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
                    ctx.lineWidth = 1;
                    ctx.fillRect(xCenter - boxW / 2, boxY, boxW, boxH);
                    ctx.strokeRect(xCenter - boxW / 2, boxY, boxW, boxH);

                    // 中位線 (Median Line)
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    ctx.moveTo(xCenter - boxW / 2, yCenter);
                    ctx.lineTo(xCenter + boxW / 2, yCenter);
                    ctx.stroke();

                    // A. 歷史大數據散點雲 (Historical Dot Cloud)
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const gRate = 100 - parseFloat(s.gambleWinRate !== undefined ? s.gambleWinRate : 50);
                            const valClamped = Math.max(sp.minY, Math.min(sp.maxY, gRate));
                            const yDot = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitter = Math.sin(sIdx * 14.83 + bIdx * 51.13) * (botStep * 0.32);

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitter, yDot, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑 + 霓虹發光
                    if (viewMode === 'all' || viewMode === 'current') {
                        const latestGamble = item.latestRun ? (100 - parseFloat(item.latestRun.gambleWinRate || 50)) : houseWinRate;
                        const yLatest = spBottom - ((Math.max(sp.minY, Math.min(sp.maxY, latestGamble)) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                        ctx.fillStyle = pColor;
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.beginPath();
                        ctx.arc(xCenter, yLatest, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yLatest, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 均值標記菱形 (Diamond Mean Marker)
                        ctx.fillStyle = '#ffd700';
                        ctx.beginPath();
                        ctx.moveTo(xCenter, yLatest - 4);
                        ctx.lineTo(xCenter + 4, yLatest);
                        ctx.lineTo(xCenter, yLatest + 4);
                        ctx.lineTo(xCenter - 4, yLatest);
                        ctx.closePath();
                        ctx.fill();

                        // 數值標記
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        ctx.fillText(`${Math.round(latestGamble)}%`, xCenter, boxY - 6);
                    }
                }
            });
        });
    }

    /**
     * 繪製全系統累積 Net GGR 與水位走勢圖 (System Revenue Stream Chart)
     */
    static renderSystemRevenueStream(canvas, telemetryLogs) {
        const setup = this.setupCanvas(canvas);
        if (!setup) return;
        const { ctx, width, height } = setup;

        ctx.clearRect(0, 0, width, height);

        // 提取 Spin 相關事件的 watermark 水位
        const spinLogs = (telemetryLogs || []).filter(l => l.eventType === 'SPIN_RESULT' || l.eventType === 'GAMBLE_DECISION');

        if (spinLogs.length === 0) {
            ctx.fillStyle = '#8a99ad';
            ctx.font = '14px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('尚無 Telemetry 旋轉數據。請進行「🎮 玩家試玩」或「🤖 MBTI 模擬」。', width / 2, height / 2);
            return;
        }

        const trajectory = spinLogs.map(l => l.watermark || 0);

        const padding = { top: 40, right: 30, bottom: 40, left: 60 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        let minVal = Math.min(...trajectory);
        let maxVal = Math.max(...trajectory);

        if (minVal === maxVal) {
            minVal -= 100;
            maxVal += 100;
        }

        const range = maxVal - minVal;
        minVal -= range * 0.1;
        maxVal += range * 0.1;

        // 背景網格
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#8a99ad';
        ctx.font = '11px "Fira Code", monospace';

        const yTicks = 5;
        for (let i = 0; i <= yTicks; i++) {
            const ratio = i / yTicks;
            const yPos = padding.top + chartH * (1 - ratio);
            const val = minVal + (maxVal - minVal) * ratio;

            ctx.beginPath();
            ctx.moveTo(padding.left, yPos);
            ctx.lineTo(width - padding.right, yPos);
            ctx.stroke();

            ctx.textAlign = 'right';
            const sign = val >= 0 ? '+' : '';
            ctx.fillText(`${sign}$${Math.round(val)}`, padding.left - 8, yPos + 4);
        }

        // X 軸 (Spins / Events)
        const totalPoints = trajectory.length;
        const xTicks = 5;
        for (let i = 0; i <= xTicks; i++) {
            const ratio = i / xTicks;
            const xPos = padding.left + chartW * ratio;
            const evtIdx = Math.round((totalPoints - 1) * ratio);

            ctx.beginPath();
            ctx.moveTo(xPos, padding.top);
            ctx.lineTo(xPos, height - padding.bottom);
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.fillText(`#${evtIdx + 1}`, xPos, height - padding.bottom + 18);
        }

        // $0 軸
        const zeroY = padding.top + chartH * (1 - (0 - minVal) / (maxVal - minVal));
        ctx.strokeStyle = 'rgba(255, 215, 0, 0.4)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padding.left, zeroY);
        ctx.lineTo(width - padding.right, zeroY);
        ctx.stroke();
        ctx.setLineDash([]);

        // 轉換座標點
        const getPoint = (idx, val) => {
            const x = padding.left + (idx / Math.max(1, totalPoints - 1)) * chartW;
            const y = padding.top + chartH * (1 - (val - minVal) / (maxVal - minVal));
            return { x, y };
        };

        // 漸層填滿
        const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
        gradient.addColorStop(0, 'rgba(0, 240, 255, 0.35)');
        gradient.addColorStop(1, 'rgba(0, 240, 255, 0.0)');

        ctx.beginPath();
        const startP = getPoint(0, trajectory[0]);
        ctx.moveTo(startP.x, zeroY);

        trajectory.forEach((val, i) => {
            const p = getPoint(i, val);
            ctx.lineTo(p.x, p.y);
        });

        const endP = getPoint(trajectory.length - 1, trajectory[trajectory.length - 1]);
        ctx.lineTo(endP.x, zeroY);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();

        // 繪製主連線 (螢光青)
        ctx.beginPath();
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = 'rgba(0, 240, 255, 0.6)';
        ctx.shadowBlur = 8;

        trajectory.forEach((val, i) => {
            const p = getPoint(i, val);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        ctx.shadowBlur = 0;

        // 繪製最新亮點 (Pulse Point)
        if (trajectory.length > 0) {
            const lastVal = trajectory[trajectory.length - 1];
            const lastP = getPoint(trajectory.length - 1, lastVal);

            ctx.fillStyle = '#ffd700';
            ctx.beginPath();
            ctx.arc(lastP.x, lastP.y, 5, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 11px "Fira Code", monospace';
            ctx.textAlign = 'right';
            const valSign = lastVal >= 0 ? '+' : '';
            ctx.fillText(`當前水位: ${valSign}$${lastVal}`, lastP.x - 8, lastP.y - 8);
        }
    }
}



// 初始化雲端遙測數據湖與遊戲引擎
const cloudEngine = new CloudDataLakeEngine();
const telemetry = new TelemetryLogger('cyberslot_telemetry_logs', cloudEngine);
const engine = new SlotEngine(1000);
const simEngine = new SimulationEngine(telemetry);
const abEngine = new ABTestingEngine(telemetry);
const execEngine = new ExecutiveEngine(telemetry, simEngine, abEngine, cloudEngine);

// DOM 元素引用 - 導覽與分頁
const tabExec = document.getElementById('tab-exec');
const tabGame = document.getElementById('tab-game');
const tabTelemetry = document.getElementById('tab-telemetry');
const tabSim = document.getElementById('tab-sim');
const tabAb = document.getElementById('tab-ab');
const execSection = document.getElementById('exec-section');
const slotSection = document.getElementById('slot-section');
const telemetrySection = document.getElementById('telemetry-section');
const simSection = document.getElementById('sim-section');
const abSection = document.getElementById('ab-section');

// DOM 元素引用 - 遊戲介面
const displayBalance = document.getElementById('display-balance');
const displayBet = document.getElementById('display-bet');
const displayWin = document.getElementById('display-win');
const displayBetPerLine = document.getElementById('display-bet-per-line');
const messageBanner = document.getElementById('message-banner');

const btnSpin = document.getElementById('btn-spin');
const btnBetPlus = document.getElementById('btn-bet-plus');
const btnBetMinus = document.getElementById('btn-bet-minus');
const btnAutoSpin = document.getElementById('btn-autospin');
const btnReset = document.getElementById('btn-reset');

const reelColumns = document.querySelectorAll('.reel-column');

// Gamble 雙倍博弈面板 DOM
const gamblePanel = document.getElementById('gamble-panel');
const gambleCurrentWin = document.getElementById('gamble-current-win');
const gambleNextWin = document.getElementById('gamble-next-win');
const btnGambleRed = document.getElementById('btn-gamble-red');
const btnGambleBlack = document.getElementById('btn-gamble-black');
const btnGambleTake = document.getElementById('btn-gamble-take');

// Modal 彈窗 DOM
const paytableModal = document.getElementById('paytable-modal');
const btnPaytableModal = document.getElementById('btn-paytable-modal');
const btnCloseModal = document.getElementById('btn-close-modal');

// 離場結算 Modal DOM
const exitSummaryModal = document.getElementById('exit-summary-modal');
const btnCloseExitModal = document.getElementById('btn-close-exit-modal');
const btnExitRestart = document.getElementById('btn-exit-restart');
const btnExitViewTelemetry = document.getElementById('btn-exit-view-telemetry');
const btnExitGame = document.getElementById('btn-exit-game');
const exitValBalance = document.getElementById('exit-val-balance');
const exitValRoi = document.getElementById('exit-val-roi');
const exitValSpins = document.getElementById('exit-val-spins');

// Telemetry 監控面板 DOM
const statEvents = document.getElementById('telemetry-stat-events');
const statSpins = document.getElementById('telemetry-stat-spins');
const statWatermark = document.getElementById('telemetry-stat-watermark');
const statStorage = document.getElementById('telemetry-stat-storage');
const filterTypeSelect = document.getElementById('telemetry-filter-type');
const searchInput = document.getElementById('telemetry-search');
const btnExportCSV = document.getElementById('btn-export-csv');
const btnExportJSON = document.getElementById('btn-export-json');
const btnClearTelemetry = document.getElementById('btn-clear-telemetry');
const telemetryTableBody = document.getElementById('telemetry-table-body');

// Telemetry JSON Inspector Modal DOM
const jsonModal = document.getElementById('json-modal');
const jsonModalContent = document.getElementById('json-modal-content');
const btnCloseJsonModal = document.getElementById('btn-close-json-modal');

let currentBetPerLine = 1;
let isAutoSpinning = false;
let autoSpinTimer = null;
let isSpinning = false;
let currentWinAmount = 0;
let execChartViewMode = 'all'; // 'all' | 'current' | 'history'

// 記錄 SESSION_START
telemetry.logEvent('SESSION_START', {
    userAgent: navigator.userAgent,
    screenResolution: `${window.innerWidth}x${window.innerHeight}`
}, {
    balance: engine.balance,
    betPerLine: currentBetPerLine,
    totalBet: currentBetPerLine * engine.lineCount
});

// 更新遊戲 UI 數據顯示
function updateUI(winAmount = currentWinAmount) {
    displayBalance.textContent = engine.balance.toLocaleString();
    displayBetPerLine.textContent = currentBetPerLine;
    displayBet.textContent = (currentBetPerLine * engine.lineCount).toLocaleString();
    displayWin.textContent = winAmount.toLocaleString();
}

// 渲染盤面符號
function renderMatrix(matrix, winningLines = []) {
    document.querySelectorAll('.symbol-slot').forEach(slot => {
        slot.classList.remove('winning');
    });

    matrix.forEach((column, reelIdx) => {
        const slots = reelColumns[reelIdx].querySelectorAll('.symbol-slot');
        column.forEach((symbolId, rowIdx) => {
            const symbolObj = SYMBOLS[symbolId];
            slots[rowIdx].textContent = symbolObj ? symbolObj.icon : '🎰';
            slots[rowIdx].title = symbolObj ? symbolObj.name : '';
            slots[rowIdx].dataset.symbol = symbolId;
        });
    });

    if (winningLines.length > 0) {
        winningLines.forEach(line => {
            const coordsToHighlight = line.matchingCoords || line.lineCoords;
            coordsToHighlight.forEach((rowIdx, reelIdx) => {
                const slots = reelColumns[reelIdx].querySelectorAll('.symbol-slot');
                slots[rowIdx].classList.add('winning');
            });
        });
    }
}

// 顯示 / 隱藏 Gamble 面板 (與公告欄平滑替換，確保底座 SPIN 按鈕 100% 固定不跳動)
function showGamblePanel(winAmount) {
    currentWinAmount = winAmount;
    if (winAmount > 0) {
        gambleCurrentWin.textContent = winAmount.toLocaleString();
        gambleNextWin.textContent = (winAmount * 2).toLocaleString();
        gamblePanel.classList.remove('hidden');
        if (messageBanner) messageBanner.style.display = 'none';
    } else {
        hideGamblePanel();
    }
}

function hideGamblePanel() {
    gamblePanel.classList.add('hidden');
    if (messageBanner) messageBanner.style.display = 'flex';
}

// 根據玩家試玩歷程的下注與雙倍博弈 (Gamble) 行為特徵，自動歸類最接近之 MBTI 代理人型態
function inferHumanSessionMBTI(sessionId = telemetry.sessionId) {
    const logs = (telemetry.logs || []).filter(l => !sessionId || l.sessionId === sessionId);
    let winSpins = 0;
    let gambleAttempts = 0;
    let gambleWins = 0;
    let betChanges = 0;

    logs.forEach(l => {
        if (l.eventType === 'SPIN_RESULT' && (l.payload?.totalWin || 0) > 0) winSpins++;
        if (l.eventType === 'GAMBLE_DECISION' && l.payload?.action === 'GAMBLE_DOUBLE') {
            gambleAttempts++;
            if (l.payload?.success) gambleWins++;
        }
        if (l.eventType === 'BET_CHANGE') betChanges++;
    });

    const gambleRate = winSpins > 0 ? gambleAttempts / winSpins : 0;
    const gambleWinRate = gambleAttempts > 0 ? parseFloat(((gambleWins / gambleAttempts) * 100).toFixed(1)) : 50;

    let profileKey = 'ISTJ';
    if (gambleRate >= 0.45) {
        profileKey = 'ESTP';
    } else if (gambleRate >= 0.20) {
        profileKey = 'ENFP';
    } else if (betChanges >= 2 || gambleAttempts > 0) {
        profileKey = 'INTJ';
    } else {
        profileKey = 'ISTJ';
    }

    return { profileKey, gambleWinRate, gambleAttempts };
}

// 自動回溯救援：若歷史 Telemetry 日誌中已有手動玩到破產 (isBankrupt: true) 之完整遊戲歷程，自動解除排除標記並納入大數據池
(function rescueCompletedHumanBankruptcySessions() {
    try {
        const logs = telemetry.logs || [];
        let updatedLogs = false;
        const rescuedRecords = [];

        logs.forEach(l => {
            if (l.eventType === 'PLAYER_EXITED' && l.payload && (l.payload.isBankrupt || l.payload.spinsExecuted >= 30)) {
                const { profileKey, gambleWinRate } = inferHumanSessionMBTI(l.sessionId);
                if (l.payload.excludedFromGlobalPool) {
                    l.payload.excludedFromGlobalPool = false;
                    l.payload.inferredMBTI = profileKey;
                    updatedLogs = true;
                }
                const alreadyInPool = (execEngine.globalPool || []).some(
                    s => s.spinsExecuted === l.payload.spinsExecuted && Math.abs(s.roi - l.payload.roi) < 0.05
                );
                if (!alreadyInPool && l.payload.spinsExecuted > 0) {
                    rescuedRecords.push({
                        profileKey: l.payload.inferredMBTI || profileKey,
                        roi: l.payload.roi,
                        finalBalance: l.payload.finalBalance,
                        isBankrupt: !!l.payload.isBankrupt,
                        gambleWinRate,
                        spinsExecuted: l.payload.spinsExecuted,
                        isAbandoned: false,
                        excludedFromGlobalPool: false,
                        isHumanSession: true
                    });
                }
            }
        });

        if (updatedLogs && typeof telemetry.saveLogs === 'function') {
            telemetry.saveLogs();
        }
        if (rescuedRecords.length > 0) {
            execEngine.recordPlayerSimulations(rescuedRecords);
        }
    } catch (e) {
        console.warn('Rescue human bankruptcy sessions warning:', e);
    }
})();

// 觸發玩家退場結算 (自願離場 VOLUNTARY_EXIT 或資金不足破產強制退場 BANKRUPTCY)
function triggerPlayerExit(reason = 'VOLUNTARY_EXIT', extra = {}) {
    stopAutoSpin();
    hideGamblePanel();

    const minTotalBet = engine.lineCount * 1;
    const finalBal = Math.max(0, engine.balance);
    const netProfit = finalBal - 1000;
    const roiVal = parseFloat(((netProfit / 1000) * 100).toFixed(1));
    const spinsExecuted = telemetry.spinCount;
    const isBankrupt = reason === 'BANKRUPTCY';

    // 判定是否為「完整遊戲歷程」：玩到破產 (isBankrupt) 或有效局數達 30 局以上，皆屬完整歷程並納入大數據池！
    const isCompleteLifecycle = isBankrupt || spinsExecuted >= 30;
    const { profileKey: inferredMBTI, gambleWinRate } = inferHumanSessionMBTI(telemetry.sessionId);

    // 記錄 PLAYER_EXITED Telemetry 事件
    telemetry.logEvent('PLAYER_EXITED', {
        exitReason: reason,
        isBankrupt,
        forced: isBankrupt,
        finalBalance: finalBal,
        netProfit,
        roi: roiVal,
        spinsExecuted,
        inferredMBTI: isCompleteLifecycle ? inferredMBTI : null,
        isAbandoned: !isCompleteLifecycle,
        excludedFromGlobalPool: !isCompleteLifecycle,
        details: extra.reasonText || (isBankrupt ? `本金不足最低下注額 ($${minTotalBet})，完成破產歷程結算離場` : '自願確定離場')
    }, {
        balance: finalBal,
        betPerLine: currentBetPerLine,
        totalBet: currentBetPerLine * engine.lineCount
    });

    // 若為完整遊戲歷程 (如試玩至破產)，正式寫入全系統大數據池
    if (isCompleteLifecycle && spinsExecuted > 0) {
        execEngine.recordPlayerSimulations([{
            profileKey: inferredMBTI,
            roi: roiVal,
            finalBalance: finalBal,
            isBankrupt,
            gambleWinRate,
            spinsExecuted,
            isAbandoned: false,
            excludedFromGlobalPool: false,
            isHumanSession: true
        }]);
    }

    const modalTitle = document.getElementById('exit-modal-title');
    const statusBadge = document.getElementById('exit-status-badge');
    const modalDesc = document.getElementById('exit-modal-desc');
    const exitValPoolStatus = document.getElementById('exit-val-pool-status');

    if (modalTitle) {
        modalTitle.textContent = isBankrupt 
            ? '💥 玩家試玩資金耗盡強制退場報告 (Bankrupt Exit)' 
            : '🚪 玩家試玩離場結算報告 (Session Exit)';
    }

    if (statusBadge) {
        if (isBankrupt) {
            statusBadge.textContent = '狀態：本金不足強制退場 (BANKRUPTCY)';
            statusBadge.className = 'badge-event badge-exit';
        } else {
            statusBadge.textContent = '狀態：自願確定離場 (VOLUNTARY_EXIT)';
            statusBadge.className = 'badge-event badge-session';
        }
    }

    if (exitValBalance) exitValBalance.textContent = `$${finalBal.toLocaleString()}`;
    if (exitValRoi) {
        const sign = netProfit >= 0 ? '+' : '';
        exitValRoi.textContent = `${sign}$${netProfit.toLocaleString()} (${sign}${roiVal}%)`;
        exitValRoi.style.color = netProfit >= 0 ? 'var(--accent-gold)' : 'var(--accent-neon-pink)';
    }
    if (exitValSpins) exitValSpins.textContent = `${spinsExecuted} 局`;

    if (exitValPoolStatus) {
        if (isCompleteLifecycle) {
            exitValPoolStatus.textContent = `✅ 已納入統計 (歸類: ${inferredMBTI})`;
            exitValPoolStatus.style.color = 'var(--accent-neon-green)';
        } else {
            exitValPoolStatus.textContent = '已標記排除 (未滿 30 局試玩)';
            exitValPoolStatus.style.color = 'var(--accent-gold)';
        }
    }

    if (modalDesc) {
        if (isBankrupt) {
            modalDesc.innerHTML = `✅ <b>完整破產歷程已納入統計</b>：您的本金剩餘 <b>$${finalBal.toLocaleString()}</b>，已低於單次旋轉最低下注門檻 ($${minTotalBet})。由於您完成了 <b>${spinsExecuted} 局</b> 完整破產歷程，系統已將此筆數據納入大數據池（行為歸類：<b>${MBTI_PROFILES[inferredMBTI]?.name || inferredMBTI}</b>）！`;
        } else if (isCompleteLifecycle) {
            modalDesc.innerHTML = `✅ <b>完整試玩歷程已納入統計</b>：您已完成 <b>${spinsExecuted} 局</b> 有效遊戲歷程，系統已依您的下注與博弈行為歸類為 <b>${MBTI_PROFILES[inferredMBTI]?.name || inferredMBTI}</b> 並納入大數據池統計！`;
        } else {
            modalDesc.innerHTML = `ℹ️ 提示：由於本次試玩僅執行 <b>${spinsExecuted} 局</b>（未滿 30 局且未達破產終局），為避免短局測試影響分佈，已標記排除於 MBTI 大數據池之外。`;
        }
    }

    if (isBankrupt) {
        btnSpin.disabled = true;
        btnSpin.classList.add('disabled');
        messageBanner.textContent = `💥 本金剩餘 $${finalBal.toLocaleString()}，已不足最低下注 ($${minTotalBet})！系統已強制退場結算，請點擊「重設本金」。`;
        messageBanner.style.color = '#ff0055';
    } else {
        messageBanner.textContent = `🚪 您已完成試玩結算並確定離場！本金: $${finalBal.toLocaleString()} (淨損益: ${netProfit >= 0 ? '+' : ''}$${netProfit})`;
        messageBanner.style.color = 'var(--accent-gold)';
    }

    // 顯示離場結算 Modal
    if (exitSummaryModal) exitSummaryModal.classList.remove('hidden');
}

// 執行 Spin 旋轉手續與動畫 (含 Telemetry 埋點)
function handleSpin() {
    if (isSpinning) return;

    hideGamblePanel();

    const minTotalBet = engine.lineCount * 1; // 最低下注額 20
    const totalBet = currentBetPerLine * engine.lineCount;

    // 1. 本金不足最低下注 (破產) 判定 -> 強制離場結算
    if (engine.balance < minTotalBet) {
        stopAutoSpin();
        btnSpin.disabled = true;
        btnSpin.classList.add('disabled');
        triggerPlayerExit('BANKRUPTCY', {
            reasonText: `本金剩餘 $${engine.balance}，不足最低下注額 ($${minTotalBet})，資金耗盡強制退場！`
        });
        return;
    }

    // 2. 本金足以支付最低注碼，但小於當前注碼 -> 自動調降線注至可承受最大值
    if (engine.balance < totalBet) {
        stopAutoSpin();
        const maxAffordableBetPerLine = Math.floor(engine.balance / engine.lineCount);
        if (maxAffordableBetPerLine >= 1 && maxAffordableBetPerLine !== currentBetPerLine) {
            const oldBet = currentBetPerLine;
            currentBetPerLine = maxAffordableBetPerLine;
            updateUI();
            messageBanner.textContent = `⚠️ 本金 ($${engine.balance}) 不足原注碼 ($${totalBet})，已自動調降線注為 $${currentBetPerLine} (總注 $${currentBetPerLine * engine.lineCount})！請再次點擊 SPIN 旋轉。`;
            messageBanner.style.color = '#ffaa00';
            telemetry.logEvent('BET_CHANGE', {
                action: 'AUTO_ADJUST_INSUFFICIENT',
                oldBetPerLine: oldBet,
                newBetPerLine: currentBetPerLine,
                totalBet: currentBetPerLine * engine.lineCount
            }, {
                balance: engine.balance,
                betPerLine: currentBetPerLine,
                totalBet: currentBetPerLine * engine.lineCount
            });
        } else {
            messageBanner.textContent = `⚠️ 本金 ($${engine.balance}) 低於當前注碼 ($${totalBet})，請降低注碼或重設資金！`;
            messageBanner.style.color = '#ff0055';
        }
        return;
    }

    // 紀錄 SPIN_INITIATED
    telemetry.logEvent('SPIN_INITIATED', {
        betPerLine: currentBetPerLine,
        totalBet,
        isAutoSpin: isAutoSpinning
    }, {
        balance: engine.balance,
        betPerLine: currentBetPerLine,
        totalBet
    });

    const result = engine.spin(currentBetPerLine);

    if (result.error) {
        messageBanner.textContent = `⚠️ ${result.message}`;
        messageBanner.style.color = '#ff0055';
        stopAutoSpin();
        if (result.isBankrupt || engine.balance < minTotalBet) {
            triggerPlayerExit('BANKRUPTCY', {
                reasonText: result.message
            });
        }
        return;
    }

    isSpinning = true;
    btnSpin.disabled = true;
    messageBanner.style.color = '#00f0ff';
    messageBanner.textContent = '🎰 5 軸虛擬輪帶旋轉中...';

    // 清除上一局高亮與聽牌光暈
    document.querySelectorAll('.symbol-slot').forEach(slot => {
        slot.classList.remove('winning', 'near-miss-lock');
    });
    reelColumns.forEach(col => col.classList.remove('near-miss-suspense'));

    // 計算各軸停止時間：
    // - 標準旋轉：5 軸依序停輪 (220ms -> 360ms -> 500ms -> 640ms -> 780ms)
    // - 聽牌期待 (Near-Miss Suspense)：前 2 軸於 300ms / 580ms 鎖定高分符號後，第 3~5 軸動態遞延減速 (1.2s -> 1.8s -> 2.4s)
    const isNearMissSpin = !!result.nearMiss;
    const stopTimesMs = isNearMissSpin
        ? [300, 580, 1200, 1800, 2400]
        : [220, 360, 500, 640, 780];
    const reelLocked = [false, false, false, false, false];
    let suspenseAnnounced = false;
    const startTime = Date.now();
    const symKeys = Object.keys(SYMBOLS);

    const animInterval = setInterval(() => {
        const elapsed = Date.now() - startTime;

        reelColumns.forEach((column, reelIdx) => {
            const slots = column.querySelectorAll('.symbol-slot');

            if (elapsed < stopTimesMs[reelIdx]) {
                // 尚未到達該軸停輪時間：持續滾動符號
                slots.forEach(slot => {
                    const randomSym = SYMBOLS[symKeys[Math.floor(Math.random() * symKeys.length)]];
                    slot.textContent = randomSym.icon;
                });
            } else if (!reelLocked[reelIdx]) {
                // 鎖定該軸最終停輪符號
                reelLocked[reelIdx] = true;
                column.classList.remove('near-miss-suspense');
                result.matrix[reelIdx].forEach((symbolId, rowIdx) => {
                    const symbolObj = SYMBOLS[symbolId];
                    slots[rowIdx].textContent = symbolObj ? symbolObj.icon : '🎰';
                    slots[rowIdx].title = symbolObj ? symbolObj.name : '';
                    slots[rowIdx].dataset.symbol = symbolId;
                });

                // 當第 2 軸鎖定且觸發聽牌 (Near-Miss) 時，啟動第 3~5 軸金色高亮光暈與遞延減速提示
                if (isNearMissSpin && reelIdx === 1 && !suspenseAnnounced) {
                    suspenseAnnounced = true;
                    const symName = (result.nearMissSymbol && SYMBOLS[result.nearMissSymbol])
                        ? `${SYMBOLS[result.nearMissSymbol].icon} ${SYMBOLS[result.nearMissSymbol].name}`
                        : '頭獎符號';
                    messageBanner.textContent = `🔥 大獎聽牌！【${symName}】高倍連線機會...`;
                    messageBanner.style.color = '#ffd700';

                    // 為前 2 軸聽牌位置加上鎖定框，為第 3~5 軸加上聽牌懸念光暈
                    if (result.nearMissLines && result.nearMissLines.length > 0) {
                        result.nearMissLines.forEach(nl => {
                            const r0Slots = reelColumns[0].querySelectorAll('.symbol-slot');
                            const r1Slots = reelColumns[1].querySelectorAll('.symbol-slot');
                            if (r0Slots[nl.coords[0]]) r0Slots[nl.coords[0]].classList.add('near-miss-lock');
                            if (r1Slots[nl.coords[1]]) r1Slots[nl.coords[1]].classList.add('near-miss-lock');
                        });
                    }
                    for (let r = 2; r < 5; r++) {
                        reelColumns[r].classList.add('near-miss-suspense');
                    }
                }
            }
        });

        // 5 軸全數停妥
        if (reelLocked.every(Boolean)) {
            clearInterval(animInterval);
            isSpinning = false;
            btnSpin.disabled = false;
            reelColumns.forEach(col => col.classList.remove('near-miss-suspense'));
            document.querySelectorAll('.symbol-slot').forEach(slot => slot.classList.remove('near-miss-lock'));

            // 渲染最終盤面與中獎線高亮
            renderMatrix(result.matrix, result.winningLines);
            currentWinAmount = result.totalWin;
            updateUI(currentWinAmount);

            // 紀錄 SPIN_RESULT 事件 (含 LDW 假贏與 Near-Miss 聽牌指標)
            telemetry.logEvent('SPIN_RESULT', {
                totalBet: result.totalBet,
                totalWin: result.totalWin,
                netChange: result.netChange,
                winningLinesCount: result.winningLines.length,
                isLDW: result.isLDW,
                isTrueWin: result.isTrueWin,
                nearMiss: result.nearMiss,
                nearMissSymbol: result.nearMissSymbol,
                winningLines: result.winningLines.map(l => ({
                    lineIndex: l.lineIndex,
                    symbolId: l.symbolId,
                    matchCount: l.matchCount,
                    winAmount: l.winAmount
                }))
            }, {
                balance: result.currentBalance,
                betPerLine: currentBetPerLine,
                totalBet: result.totalBet
            });

            // 更新提示訊息 (明確區分 True Win 真贏 vs LDW 假贏 vs Near-Miss 聽牌擦身而過)
            if (result.totalWin > 0) {
                const winLinesCount = result.winningLines.length;
                if (result.isLDW) {
                    messageBanner.textContent = `✨ 假贏獎勵 (LDW - Losses Disguised as Win)！命中 ${winLinesCount} 條線派彩 $${result.totalWin} (低於總注 $${result.totalBet})，可啟動 Gamble 翻倍追回本金！`;
                    messageBanner.style.color = '#00f0ff';
                } else {
                    messageBanner.textContent = `🎉 真實獲利 (True Win)！命中 ${winLinesCount} 條線，榮獲 $${result.totalWin} 派彩 (淨利 +$${result.netChange})！可選擇雙倍博弈 (Gamble)！`;
                    messageBanner.style.color = '#ffd700';
                }

                if (!isAutoSpinning) {
                    showGamblePanel(result.totalWin);
                }
            } else {
                if (result.nearMiss) {
                    messageBanner.textContent = `👀 差一格大獎 (Near-Miss 聽牌惜敗)！前 2 軸高分連線擦身而過，下注 $${result.totalBet}`;
                    messageBanner.style.color = '#ffaa00';
                } else {
                    messageBanner.textContent = `銘謝惠顧，再接再厲！下注 $${result.totalBet}`;
                    messageBanner.style.color = '#8a99ad';
                }

                // 核心：若未中獎且本金已小於最低注碼 ($20) -> 破產觸發強制離場
                if (engine.balance < minTotalBet) {
                    stopAutoSpin();
                    btnSpin.disabled = true;
                    btnSpin.classList.add('disabled');
                    messageBanner.textContent = `💥 本金剩餘 $${engine.balance}，已不足最低下注 ($${minTotalBet})！即將強制退場結算...`;
                    messageBanner.style.color = '#ff0055';
                    setTimeout(() => {
                        triggerPlayerExit('BANKRUPTCY', {
                            reasonText: `本金剩餘 $${engine.balance}，不足最低下注額 ($${minTotalBet})，資金耗盡！`
                        });
                    }, 800);
                    return;
                }
            }

            if (isAutoSpinning) {
                if (engine.balance < minTotalBet) {
                    stopAutoSpin();
                    btnSpin.disabled = true;
                    btnSpin.classList.add('disabled');
                    setTimeout(() => {
                        triggerPlayerExit('BANKRUPTCY', {
                            reasonText: `自動旋轉中資金耗盡，本金剩餘 $${engine.balance}，不足最低下注額 ($${minTotalBet})！`
                        });
                    }, 800);
                    return;
                }
                autoSpinTimer = setTimeout(handleSpin, 1200);
            }
        }
    }, 50);
}

// 自動旋轉控制
function toggleAutoSpin() {
    isAutoSpinning = !isAutoSpinning;
    if (isAutoSpinning) {
        btnAutoSpin.textContent = '自動旋轉 (開)';
        btnAutoSpin.style.background = 'rgba(255, 0, 127, 0.2)';
        btnAutoSpin.style.borderColor = '#ff007f';
        handleSpin();
    } else {
        stopAutoSpin();
    }
}

function stopAutoSpin() {
    isAutoSpinning = false;
    clearTimeout(autoSpinTimer);
    btnAutoSpin.textContent = '自動旋轉 (關)';
    btnAutoSpin.style.background = 'rgba(0, 240, 255, 0.1)';
    btnAutoSpin.style.borderColor = '#00f0ff';
}

// 處理 Gamble 雙倍博弈猜牌 (含 Telemetry 埋點)
function handleGamble(choice) {
    if (currentWinAmount <= 0) return;

    const oldWin = currentWinAmount;
    const res = engine.gambleDouble(currentWinAmount, choice);

    telemetry.logEvent('GAMBLE_DECISION', {
        choice,
        success: res.success,
        cardDisplay: res.cardDisplay,
        actualColor: res.actualColor,
        previousWinAmount: oldWin,
        newWinAmount: res.newWinAmount
    }, {
        balance: res.currentBalance,
        betPerLine: currentBetPerLine,
        totalBet: currentBetPerLine * engine.lineCount
    });

    if (res.success) {
        currentWinAmount = res.newWinAmount;
        messageBanner.textContent = `🔥 翻倍成功！開出 ${res.cardDisplay}，獎金翻倍至 $${currentWinAmount}！`;
        messageBanner.style.color = '#00ff88';
        showGamblePanel(currentWinAmount);
    } else {
        messageBanner.textContent = `💔 殘念！開出 ${res.cardDisplay}，雙倍博弈失敗，失去剛才贏得的獎金。`;
        messageBanner.style.color = '#ff0055';
        currentWinAmount = 0;
        hideGamblePanel();

        // 檢查 Gamble 失敗扣款後是否破產
        const minTotalBet = engine.lineCount * 1;
        if (engine.balance < minTotalBet) {
            btnSpin.disabled = true;
            btnSpin.classList.add('disabled');
            messageBanner.textContent = `💥 雙倍博弈失敗後本金剩餘 $${engine.balance}，已不足最低下注 ($${minTotalBet})！即將強制退場結算...`;
            setTimeout(() => {
                triggerPlayerExit('BANKRUPTCY', {
                    reasonText: `雙倍博弈失敗後本金剩餘 $${engine.balance}，已不足最低下注額 ($${minTotalBet})！`
                });
            }, 800);
        }
    }
    updateUI(currentWinAmount);
}

// 事件綁定 - 遊戲操作
btnSpin.addEventListener('click', () => {
    stopAutoSpin();
    handleSpin();
});

btnBetPlus.addEventListener('click', () => {
    if (currentBetPerLine < 50) {
        const oldBet = currentBetPerLine;
        currentBetPerLine++;
        updateUI();

        telemetry.logEvent('BET_CHANGE', {
            action: 'INCREASE',
            oldBetPerLine: oldBet,
            newBetPerLine: currentBetPerLine,
            totalBet: currentBetPerLine * engine.lineCount
        }, {
            balance: engine.balance,
            betPerLine: currentBetPerLine,
            totalBet: currentBetPerLine * engine.lineCount
        });
    }
});

btnBetMinus.addEventListener('click', () => {
    if (currentBetPerLine > 1) {
        const oldBet = currentBetPerLine;
        currentBetPerLine--;
        updateUI();

        telemetry.logEvent('BET_CHANGE', {
            action: 'DECREASE',
            oldBetPerLine: oldBet,
            newBetPerLine: currentBetPerLine,
            totalBet: currentBetPerLine * engine.lineCount
        }, {
            balance: engine.balance,
            betPerLine: currentBetPerLine,
            totalBet: currentBetPerLine * engine.lineCount
        });
    }
});

btnAutoSpin.addEventListener('click', toggleAutoSpin);

btnReset.addEventListener('click', () => {
    stopAutoSpin();
    hideGamblePanel();

    const oldBal = engine.balance;
    const spinsExecuted = telemetry.spinCount;

    // 記錄 BALANCE_RESET Telemetry (標記未完成/重設，排除於大數據池)
    telemetry.logEvent('BALANCE_RESET', {
        oldBalance: oldBal,
        newBalance: 1000,
        spinsExecuted,
        isAbandoned: true,
        excludedFromGlobalPool: true,
        exitReason: 'MIDGAME_RESET'
    }, {
        balance: 1000,
        betPerLine: 1,
        totalBet: 1 * engine.lineCount
    });

    engine.balance = 1000;
    currentBetPerLine = 1;
    currentWinAmount = 0;
    btnSpin.disabled = false;
    btnSpin.classList.remove('disabled');
    updateUI(0);

    messageBanner.textContent = '資金已重設為 $1,000！歡迎開始新一輪試玩。';
    messageBanner.style.color = '#00ff88';
});

// 🚪 確定離場按鈕控制與結算 Modal
if (btnExitGame) {
    btnExitGame.addEventListener('click', () => {
        triggerPlayerExit('VOLUNTARY_EXIT');
    });
}

if (btnCloseExitModal) {
    btnCloseExitModal.addEventListener('click', () => {
        if (exitSummaryModal) exitSummaryModal.classList.add('hidden');
        // 若關閉 Modal 時依然處於破產狀態，保持 SPIN 按鈕停用並提醒重設本金
        const minTotalBet = engine.lineCount * 1;
        if (engine.balance < minTotalBet) {
            btnSpin.disabled = true;
            btnSpin.classList.add('disabled');
            messageBanner.textContent = `💥 本金剩餘 $${engine.balance}，已不足最低下注 ($${minTotalBet})！請點擊「重設本金」以開啟新試玩。`;
            messageBanner.style.color = '#ff0055';
        }
    });
}

if (btnExitRestart) {
    btnExitRestart.addEventListener('click', () => {
        if (exitSummaryModal) exitSummaryModal.classList.add('hidden');
        btnReset.click();
    });
}

if (btnExitViewTelemetry) {
    btnExitViewTelemetry.addEventListener('click', () => {
        if (exitSummaryModal) exitSummaryModal.classList.add('hidden');
        switchTab(tabTelemetry, telemetrySection);
        renderTelemetryUI();
    });
}

// Gamble 控制事件
btnGambleRed.addEventListener('click', () => handleGamble('RED'));
btnGambleBlack.addEventListener('click', () => handleGamble('BLACK'));
btnGambleTake.addEventListener('click', () => {
    telemetry.logEvent('GAMBLE_DECISION', {
        choice: 'TAKE_WIN',
        winAmount: currentWinAmount
    }, {
        balance: engine.balance,
        betPerLine: currentBetPerLine,
        totalBet: currentBetPerLine * engine.lineCount
    });

    messageBanner.textContent = `💰 已見好就收，落袋為安 $${currentWinAmount}！`;
    messageBanner.style.color = '#ffd700';
    hideGamblePanel();

    // 檢查本金
    const minTotalBet = engine.lineCount * 1;
    if (engine.balance < minTotalBet) {
        btnSpin.disabled = true;
        btnSpin.classList.add('disabled');
        messageBanner.textContent = `💥 本金剩餘 $${engine.balance}，已不足最低下注 ($${minTotalBet})！即將強制退場結算...`;
        messageBanner.style.color = '#ff0055';
        setTimeout(() => {
            triggerPlayerExit('BANKRUPTCY', {
                reasonText: `本金剩餘 $${engine.balance}，不足最低下注額 ($${minTotalBet})！`
            });
        }, 800);
    }
});

// Modal 彈窗事件
btnPaytableModal.addEventListener('click', () => paytableModal.classList.remove('hidden'));
btnCloseModal.addEventListener('click', () => paytableModal.classList.add('hidden'));
paytableModal.addEventListener('click', (e) => {
    if (e.target === paytableModal) paytableModal.classList.add('hidden');
});

// ========================================================
// 📜 TELEMETRY MONITOR UI LOGIC (Day 2)
// ========================================================

// 渲染 Telemetry 監控面板
function renderTelemetryUI() {
    // 1. 更新 KPI 數據
    const stats = telemetry.getSummaryStats();
    statEvents.textContent = stats.totalEvents.toLocaleString();
    statSpins.textContent = stats.totalSpins.toLocaleString();
    
    const wmText = stats.watermark >= 0 ? `+$${stats.watermark}` : `-$${Math.abs(stats.watermark)}`;
    statWatermark.textContent = wmText;
    statWatermark.style.color = stats.watermark >= 0 ? '#00ff88' : '#ff0055';

    statStorage.textContent = `${stats.storageKB} KB`;

    // 2. 篩選日誌列表
    const filterType = filterTypeSelect.value;
    const search = searchInput.value.trim();
    const logs = telemetry.getLogs({ eventType: filterType, search });

    // 3. 渲染 Data Table
    if (logs.length === 0) {
        telemetryTableBody.innerHTML = `
            <tr>
                <td colspan="7" class="empty-msg">尚無符合條件的 Telemetry 事件紀錄</td>
            </tr>
        `;
        return;
    }

    // 倒序顯示（最新的在上面）
    const reversedLogs = [...logs].reverse();

    telemetryTableBody.innerHTML = reversedLogs.map(log => {
        const dateStr = new Date(log.timestamp).toLocaleTimeString();
        const badgeClass = getBadgeClass(log.eventType);
        const payloadSummary = getPayloadSummary(log);
        const watermarkText = log.watermark >= 0 ? `+$${log.watermark}` : `-$${Math.abs(log.watermark)}`;
        const watermarkColor = log.watermark >= 0 ? '#00ff88' : '#ff0055';

        return `
            <tr>
                <td style="font-family:var(--font-code); font-size:0.75rem; color:var(--text-muted);">${dateStr}</td>
                <td><span class="badge-event ${badgeClass}">${log.eventType}</span></td>
                <td style="font-family:var(--font-code); font-size:0.75rem;">${log.sessionId.substring(0, 10)}...</td>
                <td>
                    <strong>$${log.balance.toLocaleString()}</strong>
                    <span style="font-size:0.75rem; color:${watermarkColor}; margin-left:4px;">(${watermarkText})</span>
                </td>
                <td style="text-align:center;">#${log.spinCount}</td>
                <td style="font-size:0.8rem; color:#d0d7de;">${payloadSummary}</td>
                <td>
                    <button class="btn-json-inspect" data-event-id="${log.eventId}">🔍 JSON</button>
                </td>
            </tr>
        `;
    }).join('');

    // 綁定所有 [🔍 JSON] 按鈕點擊事件
    telemetryTableBody.querySelectorAll('.btn-json-inspect').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const eventId = e.target.dataset.eventId;
            const targetLog = telemetry.logs.find(l => l.eventId === eventId);
            if (targetLog) {
                jsonModalContent.textContent = JSON.stringify(targetLog, null, 2);
                jsonModal.classList.remove('hidden');
            }
        });
    });
}

// 根據事件種類取得對應的 Badge Style Class
function getBadgeClass(eventType) {
    switch (eventType) {
        case 'SPIN_RESULT': return 'badge-spin-result';
        case 'SPIN_INITIATED': return 'badge-spin-init';
        case 'GAMBLE_DECISION': return 'badge-gamble';
        case 'BET_CHANGE': return 'badge-bet';
        case 'BALANCE_RESET': return 'badge-reset';
        case 'SESSION_START': return 'badge-session';
        case 'PLAYER_EXITED': return 'badge-exit';
        default: return 'badge-spin-init';
    }
}

// 產生易讀的 Payload 摘要說明
function getPayloadSummary(log) {
    const p = log.payload || {};
    switch (log.eventType) {
        case 'SPIN_RESULT': {
            const nearTag = p.nearMiss ? ' [🔥聽牌 Near-Miss]' : '';
            if (p.totalWin > 0) {
                const winTypeTag = (p.isLDW || p.totalWin < (p.totalBet || 20)) ? '[✨假贏 LDW]' : '[🎉真贏 True Win]';
                return `${winTypeTag} 中 ${p.winningLinesCount} 線，派彩 $${p.totalWin} (下注 $${p.totalBet})${nearTag}`;
            }
            return `未中獎 (下注 $${p.totalBet})${nearTag}`;
        }
        case 'SPIN_INITIATED':
            return `線注 $${p.betPerLine} (總注 $${p.totalBet}) ${p.isAutoSpin ? '[Auto]' : ''}`;
        case 'GAMBLE_DECISION':
            if (p.choice === 'TAKE_WIN') return `💰 見好就收落袋 $${p.winAmount}`;
            return p.success 
                ? `🔥 猜 ${p.choice} 成功！開出 ${p.cardDisplay} (贏得 $${p.newWinAmount})`
                : `💔 猜 ${p.choice} 失敗！開出 ${p.cardDisplay}`;
        case 'BET_CHANGE':
            return `線注變更：$${p.oldBetPerLine} ➔ $${p.newBetPerLine} (總注 $${p.totalBet})`;
        case 'BALANCE_RESET':
            return `本金從 $${p.oldBalance} 重置為 $${p.newBalance}`;
        case 'SESSION_START':
            return `連線裝置：${p.screenResolution || 'Browser'}`;
        case 'PLAYER_EXITED':
            return p.exitReason === 'BANKRUPTCY'
                ? `💥 資金不足強制退場！結算本金 $${p.finalBalance} (淨損益: ${p.netProfit >= 0 ? '+' : ''}$${p.netProfit}, ${p.spinsExecuted}局)`
                : `🚪 自願離場結算：本金 $${p.finalBalance} (淨損益: ${p.netProfit >= 0 ? '+' : ''}$${p.netProfit}, ${p.spinsExecuted}局)`;
        default:
            return JSON.stringify(p);
    }
}

// 訂閱 Telemetry 數據變更，自動更新 UI
telemetry.subscribe(() => {
    if (!telemetrySection.classList.contains('hidden')) {
        renderTelemetryUI();
    }
});

// Telemetry 篩選與搜尋觸發事件
filterTypeSelect.addEventListener('change', renderTelemetryUI);
searchInput.addEventListener('input', renderTelemetryUI);

// Telemetry 匯出與清除事件
btnExportCSV.addEventListener('click', () => telemetry.exportCSV());
btnExportJSON.addEventListener('click', () => telemetry.exportJSON());
btnClearTelemetry.addEventListener('click', () => {
    if (confirm('⚠️ 確定要清除所有 Telemetry 事件紀錄嗎？這將會重置 LocalStorage 日誌。')) {
        telemetry.clearLogs();
        renderTelemetryUI();
    }
});

// JSON Inspector Modal 關閉事件
btnCloseJsonModal.addEventListener('click', () => jsonModal.classList.add('hidden'));
jsonModal.addEventListener('click', (e) => {
    if (e.target === jsonModal) jsonModal.classList.add('hidden');
});

// ========================================================
// 🤖 MBTI SIMULATION UI LOGIC (Day 3)
// ========================================================

// DOM 元素引用 - MBTI 模擬面板
const simSelectMbti = document.getElementById('sim-select-mbti');
const simInputBalance = document.getElementById('sim-input-balance');
const simInputSpins = document.getElementById('sim-input-spins');
const simSpeedSlider = document.getElementById('sim-speed-slider');
const simSpeedVal = document.getElementById('sim-speed-val');

const btnSimStart = document.getElementById('btn-sim-start');
const btnSimPause = document.getElementById('btn-sim-pause');
const btnSimBatch = document.getElementById('btn-sim-batch');
const btnSimCompare = document.getElementById('btn-sim-compare');
const btnSimReset = document.getElementById('btn-sim-reset');

const simKpiBalance = document.getElementById('sim-kpi-balance');
const simKpiRoi = document.getElementById('sim-kpi-roi');
const simKpiProgress = document.getElementById('sim-kpi-progress');
const simKpiWinrate = document.getElementById('sim-kpi-winrate');
const simKpiStatus = document.getElementById('sim-kpi-status');

const simAgentCard = document.getElementById('sim-agent-card');
const simBotAvatar = document.getElementById('sim-bot-avatar');
const simBotName = document.getElementById('sim-bot-name');
const simBotTitle = document.getElementById('sim-bot-title');
const simBotDesc = document.getElementById('sim-bot-desc');
const tagBetStrategy = document.getElementById('tag-bet-strategy');
const tagGambleStrategy = document.getElementById('tag-gamble-strategy');
const tagRiskTolerance = document.getElementById('tag-risk-tolerance');

const simSpinCount = document.getElementById('sim-spin-count');
const simLastWinBadge = document.getElementById('sim-last-win-badge');
const simThoughtFeed = document.getElementById('sim-thought-feed');
const simCompareTbody = document.getElementById('sim-compare-tbody');

// 分頁切換整合 (主分頁：總覽儀表板、試玩、Telemetry、MBTI 模擬、A/B 儀表板)
function switchTab(activeTab, activeSection) {
    [tabExec, tabGame, tabTelemetry, tabSim, tabAb].forEach(tab => {
        if (tab) tab.classList.remove('active');
    });
    [execSection, slotSection, telemetrySection, simSection, abSection].forEach(sec => {
        if (sec) sec.classList.add('hidden');
    });

    if (activeTab) activeTab.classList.add('active');
    if (activeSection) activeSection.classList.remove('hidden');
}

if (tabExec) {
    tabExec.addEventListener('click', () => {
        switchTab(tabExec, execSection);
        renderExecUI();
    });
}
tabGame.addEventListener('click', () => switchTab(tabGame, slotSection));
tabTelemetry.addEventListener('click', () => {
    switchTab(tabTelemetry, telemetrySection);
    renderTelemetryUI();
});
tabSim.addEventListener('click', () => switchTab(tabSim, simSection));
tabAb.addEventListener('click', () => switchTab(tabAb, abSection));

// 更新當前選取的 Bot 屬性卡 UI
function updateSimProfileCard(profileKey) {
    const profile = MBTI_PROFILES[profileKey];
    if (!profile) return;

    simBotAvatar.textContent = profile.avatar;
    simBotName.textContent = `${profile.id} (${profile.name})`;
    simBotTitle.textContent = profile.title;
    simBotDesc.textContent = profile.description;

    simAgentCard.className = `sim-profile-card ${profileKey.toLowerCase()}-theme`;

    switch (profileKey) {
        case 'ESTP':
            tagBetStrategy.textContent = '線注策略: 虧損追本加碼 (Martingale, $5+)';
            tagGambleStrategy.textContent = 'Gamble 策略: 75% 觸發翻倍 (最多 3 次)';
            tagRiskTolerance.textContent = '風控停損: 剩餘 < 5% 本金 (高清盤率)';
            break;
        case 'ISTJ':
            tagBetStrategy.textContent = '線注策略: 絕對固定底注 ($1)';
            tagGambleStrategy.textContent = 'Gamble 策略: 零 Gamble (直接領取)';
            tagRiskTolerance.textContent = '風控停損: 虧損 20% / 獲利 30%';
            break;
        case 'ENFP':
            tagBetStrategy.textContent = '線注策略: 順勢倍數加碼 (Reverse Martingale)';
            tagGambleStrategy.textContent = 'Gamble 策略: 小獎嘗試 / 大獎落袋';
            tagRiskTolerance.textContent = '風控停損: 虧損 50%';
            break;
        case 'INTJ':
            tagBetStrategy.textContent = '線注策略: 本金 2% 動態比例算法';
            tagGambleStrategy.textContent = 'Gamble 策略: 低派彩單次 50/50 嘗試';
            tagRiskTolerance.textContent = '風控停損: 虧損 40% / 獲利 150%';
            break;
    }
}

// 渲染 Terminal 思考日誌
function appendThoughtLog(text, isSystem = false) {
    const line = document.createElement('div');
    line.className = isSystem ? 'term-line system' : 'term-line';
    line.textContent = text;
    simThoughtFeed.appendChild(line);
    simThoughtFeed.scrollTop = simThoughtFeed.scrollHeight;
}

// 渲染實時模擬盤面符號
function renderSimMatrix(matrix) {
    matrix.forEach((column, reelIdx) => {
        const slots = document.querySelectorAll(`[data-sim-reel="${reelIdx}"] .sim-slot`);
        column.forEach((symbolId, rowIdx) => {
            const symbolObj = SYMBOLS[symbolId];
            if (slots[rowIdx]) {
                slots[rowIdx].textContent = symbolObj ? symbolObj.icon : '🎰';
            }
        });
    });
}

// 更新 KPI 卡片顯示
function updateSimKPI(balance, roiPercent, progressStr, winRatePercent, statusState, statusText) {
    simKpiBalance.textContent = `$${Math.max(0, balance).toLocaleString()}`;
    
    const roiNum = parseFloat(roiPercent);
    simKpiRoi.textContent = `${roiNum >= 0 ? '+' : ''}${roiPercent}%`;
    simKpiRoi.style.color = roiNum >= 0 ? '#00ff88' : '#ff0055';

    simKpiProgress.textContent = progressStr;
    simKpiWinrate.textContent = `${winRatePercent}%`;

    simKpiStatus.className = `badge-status ${statusState}`;
    simKpiStatus.textContent = statusText;
}

// 重置模擬狀態
function resetSimState() {
    simEngine.stopLive('重置模擬');
    const profileKey = simSelectMbti.value;
    const initialBalance = parseInt(simInputBalance.value, 10) || 1000;

    simEngine.setAgent(profileKey, initialBalance);
    updateSimProfileCard(profileKey);

    updateSimKPI(initialBalance, '0.0', `0 / ${simInputSpins.value}`, '0.0', 'idle', 'IDLE 靜止中');

    simSpinCount.textContent = '#0';
    simLastWinBadge.classList.add('hidden');
    simThoughtFeed.innerHTML = '<div class="term-line system">[SYSTEM] 模擬器已重置。請選擇操作發起測試。</div>';

    btnSimStart.classList.remove('hidden');
    btnSimPause.classList.add('hidden');
}

// 人格下拉選單變更
simSelectMbti.addEventListener('change', () => {
    resetSimState();
});

// 播放速度 Slider
simSpeedSlider.addEventListener('input', () => {
    const speed = parseInt(simSpeedSlider.value, 10);
    simSpeedVal.textContent = `${speed} ms`;
    simEngine.speedMs = speed;
});

// 開始實時模擬
btnSimStart.addEventListener('click', () => {
    const profileKey = simSelectMbti.value;
    const initialBalance = parseInt(simInputBalance.value, 10) || 1000;
    const targetSpins = parseInt(simInputSpins.value, 10) || 100;

    simEngine.targetSpins = targetSpins;
    simEngine.speedMs = parseInt(simSpeedSlider.value, 10);

    if (!simEngine.isRunning) {
        simEngine.setAgent(profileKey, initialBalance);
        appendThoughtLog(`[SYSTEM] 啟動 ${MBTI_PROFILES[profileKey].name} 實時動態模擬 (目標 ${targetSpins} 局)...`, true);

        btnSimStart.classList.add('hidden');
        btnSimPause.classList.remove('hidden');

        let totalWinsCount = 0;

        simEngine.startLive((stepData) => {
            const { completedSpins, targetSpins, matrix, currentWin, balance, agent, isStopped, stopReason } = stepData;

            if (currentWin > 0) totalWinsCount++;

            renderSimMatrix(matrix);
            simSpinCount.textContent = `#${completedSpins}`;

            if (currentWin > 0) {
                simLastWinBadge.textContent = `WIN: $${currentWin.toLocaleString()}`;
                simLastWinBadge.classList.remove('hidden');
            } else {
                simLastWinBadge.classList.add('hidden');
            }

            // 更新 Terminal 最新思考
            const lastThought = agent.thoughtLogs[agent.thoughtLogs.length - 1];
            if (lastThought) {
                appendThoughtLog(lastThought);
            }

            const roi = (((balance - initialBalance) / initialBalance) * 100).toFixed(1);
            const winRate = completedSpins > 0 ? ((totalWinsCount / completedSpins) * 100).toFixed(1) : '0.0';

            if (isStopped) {
                btnSimStart.classList.remove('hidden');
                btnSimPause.classList.add('hidden');
                const badgeLabel = stopReason.includes('已完成') ? 'FINISHED 已完成' : 'STOPPED 已離場';
                updateSimKPI(balance, roi, `${completedSpins} / ${targetSpins}`, winRate, 'stopped', badgeLabel);
                return;
            }

            updateSimKPI(balance, roi, `${completedSpins} / ${targetSpins}`, winRate, 'running', 'RUNNING 模擬中');

            if (completedSpins >= targetSpins || balance <= 0) {
                btnSimStart.classList.remove('hidden');
                btnSimPause.classList.add('hidden');
                updateSimKPI(balance, roi, `${completedSpins} / ${targetSpins}`, winRate, 'stopped', 'FINISHED 已完成');
            }
        });
    } else if (simEngine.isPaused) {
        simEngine.resumeLive();
        btnSimStart.classList.add('hidden');
        btnSimPause.classList.remove('hidden');
    }
});

// 暫停模擬
btnSimPause.addEventListener('click', () => {
    simEngine.pauseLive();
    btnSimStart.classList.remove('hidden');
    btnSimPause.classList.add('hidden');
    appendThoughtLog('[SYSTEM] 模擬已暫停。', true);

    const stats = simKpiRoi.textContent;
    updateSimKPI(simEngine.engine.balance, stats.replace('%', ''), simKpiProgress.textContent, simKpiWinrate.textContent, 'paused', 'PAUSED 暫停中');
});

// 一鍵 100 局高速批次模擬
btnSimBatch.addEventListener('click', () => {
    resetSimState();
    const profileKey = simSelectMbti.value;
    const initialBalance = parseInt(simInputBalance.value, 10) || 1000;
    const totalSpins = parseInt(simInputSpins.value, 10) || 100;

    appendThoughtLog(`[SYSTEM] 正在執行 ⚡ ${totalSpins} 局高速批次模擬 (${profileKey})...`, true);

    const batchRes = simEngine.runBatch(profileKey, totalSpins, initialBalance);

    appendThoughtLog(`[BATCH COMPLETED] 局數: ${batchRes.spinsExecuted}/${totalSpins} | 最終本金: $${batchRes.finalBalance.toLocaleString()} | 淨 ROI: ${batchRes.roi}% | 離場: ${batchRes.stopReason}`);

    updateSimKPI(batchRes.finalBalance, batchRes.roi, `${batchRes.spinsExecuted} / ${totalSpins}`, batchRes.winRate, 'stopped', 'BATCH DONE 批次完成');

    // 在對比表中呈現
    renderComparisonTable({ [profileKey]: batchRes });
});

// 四大人格大數據對比
btnSimCompare.addEventListener('click', () => {
    resetSimState();
    const initialBalance = parseInt(simInputBalance.value, 10) || 1000;
    const totalSpins = parseInt(simInputSpins.value, 10) || 100;

    appendThoughtLog(`[SYSTEM] 正在啟動四大 MBTI 人格全自動對比測試 (各 ${totalSpins} 局)...`, true);

    const results = simEngine.runMultiBotComparison(totalSpins, initialBalance);
    renderComparisonTable(results);

    appendThoughtLog('[SYSTEM] 四大 MBTI 對比測試完成！請參閱右側 Side-by-Side 對比報表。', true);
});

// 重置按鈕
btnSimReset.addEventListener('click', resetSimState);

// 渲染多 Bot 對比報表表格
function renderComparisonTable(results) {
    const rowsHtml = Object.values(results).map(r => {
        const roiNum = parseFloat(r.roi);
        const roiColor = roiNum >= 0 ? '#00ff88' : '#ff0055';
        const roiSign = roiNum >= 0 ? '+' : '';

        const profileName = MBTI_PROFILES[r.mbtiType] ? MBTI_PROFILES[r.mbtiType].name : '';
        const displayName = profileName ? `${r.mbtiType} (${profileName})` : r.mbtiType;

        return `
            <tr>
                <td><strong>${r.avatar} ${displayName}</strong></td>
                <td>${r.spinsExecuted} 局</td>
                <td style="font-family:var(--font-heading); color:var(--accent-gold);">$${r.finalBalance.toLocaleString()}</td>
                <td style="font-family:var(--font-code); color:${roiColor}; font-weight:bold;">${roiSign}${r.roi}%</td>
                <td>${r.winRate}%</td>
                <td>${r.gambleWinRate}% (${r.gambleWins}/${r.gambleCount})</td>
                <td style="font-size:0.75rem; color:var(--text-muted);">${r.stopReason}</td>
            </tr>
        `;
    }).join('');

    simCompareTbody.innerHTML = rowsHtml;
}

// 訂閱 SimulationEngine 事件
simEngine.subscribe((evt) => {
    if (evt.type === 'STOPPED') {
        btnSimStart.classList.remove('hidden');
        btnSimPause.classList.add('hidden');

        if (evt.agent && evt.agent.thoughtLogs.length > 0) {
            const lastThought = evt.agent.thoughtLogs[evt.agent.thoughtLogs.length - 1];
            appendThoughtLog(lastThought);
        }

        const currentROI = simKpiRoi.textContent.replace('%', '');
        const badgeLabel = (evt.reason && evt.reason.includes('已完成')) ? 'FINISHED 已完成' : 'STOPPED 已離場';
        updateSimKPI(
            evt.balance !== undefined ? evt.balance : simEngine.engine.balance,
            currentROI,
            simKpiProgress.textContent,
            simKpiWinrate.textContent,
            'stopped',
            badgeLabel
        );
    }
});

// 初始化頁面
updateUI(0);
renderMatrix(engine.generateMatrix());
updateSimProfileCard('ESTP');


// ========================================================
// 📊 A/B TESTING DASHBOARD UI LOGIC (Day 4)
// ========================================================

const abPresetSelect = document.getElementById('ab-preset-select');
const abInputPlayers = document.getElementById('ab-input-players');
const abInputSpins = document.getElementById('ab-input-spins');
const abInputBalance = document.getElementById('ab-input-balance');
const abPresetDesc = document.getElementById('ab-preset-desc');

const btnAbStart = document.getElementById('btn-ab-start');
const btnAbReset = document.getElementById('btn-ab-reset');
const btnAbExportJSON = document.getElementById('btn-ab-export-json');
const btnAbExportCSV = document.getElementById('btn-ab-export-csv');

const abProgressCard = document.getElementById('ab-progress-card');
const abProgressText = document.getElementById('ab-progress-text');
const abProgressPercent = document.getElementById('ab-progress-percent');
const abProgressBar = document.getElementById('ab-progress-bar');

const abWinnerCard = document.getElementById('ab-winner-card');
const abWinnerBadge = document.getElementById('ab-winner-badge');
const abStatPvalue = document.getElementById('ab-stat-pvalue');
const abStatSig = document.getElementById('ab-stat-sig');
const abStatZpvalue = document.getElementById('ab-stat-zpvalue');
const abWinnerReason = document.getElementById('ab-winner-reason');

const abValRtpA = document.getElementById('ab-val-rtp-a');
const abValRtpB = document.getElementById('ab-val-rtp-b');
const abDeltaRtp = document.getElementById('ab-delta-rtp');

const abValBankruptA = document.getElementById('ab-val-bankrupt-a');
const abValBankruptB = document.getElementById('ab-val-bankrupt-b');
const abDeltaBankrupt = document.getElementById('ab-delta-bankrupt');

const abValBalA = document.getElementById('ab-val-bal-a');
const abValBalB = document.getElementById('ab-val-bal-b');
const abDeltaBal = document.getElementById('ab-delta-bal');

const abValRoiA = document.getElementById('ab-val-roi-a');
const abValRoiB = document.getElementById('ab-val-roi-b');
const abDeltaRoi = document.getElementById('ab-delta-roi');

const canvasAbTrajectory = document.getElementById('canvas-ab-trajectory');
const canvasAbMetrics = document.getElementById('canvas-ab-metrics');
const abCompareTbody = document.getElementById('ab-compare-tbody');

let lastAbReport = null;

const AB_PRESET_DETAILS = {
    RTP_VOLATILITY: {
        title: '🎰 實驗 1：等 RTP (96.0%) 下之低波動 vs 高波動輪帶模型比較 (Iso-RTP Volatility Test)',
        hypothesis: '💡 實驗假説：將 A、B 兩組理論 RTP 嚴格固定於 96.00% (控制莊家優勢同為 4.00%)，純粹改變波動度 (σ) 與假贏率 (LDW)，檢定其對玩家存活局數 (Time-on-Device) 與清盤率 (Risk of Ruin) 之影響。',
        variantA: '🛡️ Variant A (對照組 - 低波動 σ=7.19)：理論 RTP 96.00% | 5 軸對稱輪帶 | 高中獎率與高假贏率 (LDW) 維持心流',
        variantB: '⚡ Variant B (實驗組 - 高波動 σ=13.47)：理論 RTP 96.00% | 第 3 軸咽喉收緊 + 第 4/5 軸 Wild 2x 加倍 + 3,000x 頭獎',
        metrics: '📊 主要評估指標：理論 vs 實測 RTP %、單線標準差 σ、假贏率 (LDW %)、存活局數 (Time-on-Device) 與破產率檢定。'
    },
    GAMBLE_RISK: {
        title: '⚡ 實驗 2 內容對比 (標準 2x 50/50 vs 高風險 3x 33.3% Gamble)',
        hypothesis: '💡 實驗假説：引入 3 倍高回報 (33.3% 勝率) 極限博弈機制，能否為冒險型玩家創造更高派彩水位？',
        variantA: '🛡️ Variant A (對照組)：標準雙倍博弈 (猜紅黑 50% 勝率, 2x 派彩, 測試族群：激進冒險型 ESTP + ENFP)',
        variantB: '⚡ Variant B (實驗組)：高風險極限三倍博弈 (33.3% 勝率, 3x 派彩, 測試族群：激進冒險型 ESTP + ENFP)',
        metrics: '📊 主要評估指標：Gamble 嘗試頻率、玩家本金波動度、最大回撤 (Max Drawdown %) 與 破產率雙比例 Z 檢定。'
    },
    MBTI_COHORT: {
        title: '🤖 實驗 3 內容對比 (激進冒險族群 vs 保守理智族群)',
        hypothesis: '💡 實驗假説：在相同 Slot 規則下，激進派 (高賭性+倍數加碼) 與 保守派 (嚴格風控+低注籌碼) 之資本留存有無統計顯著差異？',
        variantA: '🛡️ Variant A (激進派族群)：包含 ESTP (激進冒險型) + ENFP (隨性追勝型) | 喜好高線注與多重 Gamble 翻倍博弈',
        variantB: '⚡ Variant B (保守派族群)：包含 ISTJ (嚴謹保守型) + INTJ (理性策略型) | 實施 2% 動態風控與零/低博弈',
        metrics: '📊 主要評估指標：兩大 MBTI 族群之平均最終本金、留存局數 (Avg Session Spins)、淨 ROI % 與 破產風險對比。'
    }
};

// 更新範本詳細說明卡片
function updatePresetDesc() {
    const key = abPresetSelect.value;
    const detail = AB_PRESET_DETAILS[key] || AB_PRESET_DETAILS.RTP_VOLATILITY;

    if (abPresetDesc) {
        abPresetDesc.innerHTML = `
            <div class="preset-detail-card" style="line-height:1.5;">
                <h4 style="color:var(--accent-gold); font-size:0.95rem; margin-bottom:6px; font-family:var(--font-heading);">${detail.title}</h4>
                <p style="font-size:0.85rem; color:#d0d7de; margin-bottom:8px;">${detail.hypothesis}</p>
                <div style="display:flex; flex-direction:column; gap:6px; font-size:0.83rem; background:rgba(0,0,0,0.3); padding:8px 12px; border-radius:6px; border:1px solid rgba(255,255,255,0.05);">
                    <div style="color:var(--accent-neon-cyan);">${detail.variantA}</div>
                    <div style="color:var(--accent-neon-pink);">${detail.variantB}</div>
                </div>
                <p style="font-size:0.8rem; color:var(--text-muted); margin-top:8px; font-style:italic;">${detail.metrics}</p>
            </div>
        `;
    }
}

abPresetSelect.addEventListener('change', updatePresetDesc);
updatePresetDesc();

// 啟動 A/B 蒙地卡羅實驗
btnAbStart.addEventListener('click', async () => {
    const presetKey = abPresetSelect.value;
    const presetConfig = AB_EXPERIMENT_PRESETS[presetKey] || AB_EXPERIMENT_PRESETS.RTP_VOLATILITY;

    const playerCount = parseInt(abInputPlayers.value, 10) || 50;
    const targetSpins = parseInt(abInputSpins.value, 10) || 300;
    const initialBalance = parseInt(abInputBalance.value, 10) || 1000;

    btnAbStart.disabled = true;
    btnAbStart.textContent = '⏳ 蒙地卡羅模擬中...';
    abProgressCard.classList.remove('hidden');

    try {
        const report = await abEngine.runExperiment(
            presetConfig,
            playerCount,
            targetSpins,
            initialBalance,
            (percent, msg) => {
                abProgressBar.style.width = `${percent}%`;
                abProgressPercent.textContent = `${percent}%`;
                abProgressText.textContent = msg;
            }
        );

        lastAbReport = report;
        renderAbResultsUI(report);

    } catch (err) {
        console.error('A/B 模擬失敗:', err);
        alert(`⚠️ A/B 模擬執行失敗：${err.message || err}`);
    } finally {
        btnAbStart.disabled = false;
        btnAbStart.textContent = '▶️ 啟動 A/B 蒙地卡羅實驗';
        setTimeout(() => {
            abProgressCard.classList.add('hidden');
        }, 1000);
    }
});

// 重置 A/B 設定
btnAbReset.addEventListener('click', () => {
    abPresetSelect.value = 'RTP_VOLATILITY';
    updatePresetDesc();
    abInputPlayers.value = 50;
    abInputSpins.value = 300;
    abInputBalance.value = 1000;

    abWinnerCard.classList.add('hidden');
    abCompareTbody.innerHTML = `<tr><td colspan="5" class="empty-msg">尚未執行 A/B 實驗。請點擊「▶️ 啟動 A/B 蒙地卡羅實驗」。</td></tr>`;
    lastAbReport = null;
});

// 渲染 A/B 實驗數據與圖表 UI
function renderAbResultsUI(report) {
    const { variantA, variantB, stats, deltas, winner, winnerReason } = report;

    // 1. 渲染勝者卡片
    abWinnerCard.classList.remove('hidden');

    if (winner === 'VARIANT_B') {
        abWinnerBadge.className = 'winner-badge winner-b';
        abWinnerBadge.textContent = '🎉 VARIANT B (實驗組) 展現顯著優勢';
    } else if (winner === 'VARIANT_A') {
        abWinnerBadge.className = 'winner-badge winner-a';
        abWinnerBadge.textContent = '🛡️ VARIANT A (對照組) 展現顯著優勢';
    } else {
        abWinnerBadge.className = 'winner-badge winner-draw';
        abWinnerBadge.textContent = '⚠️ 無顯著差異 (Inconclusive)';
    }

    abStatPvalue.textContent = stats.balanceTTest.pValue;
    abStatSig.textContent = stats.balanceTTest.isSignificant ? '顯著 p < 0.05' : '未達顯著 p ≥ 0.05';
    abStatZpvalue.textContent = stats.bankruptZTest.pValue;
    abWinnerReason.textContent = winnerReason;

    // 2. 渲染 Side-by-Side KPI Cards
    abValRtpA.textContent = `${variantA.rtp}%`;
    abValRtpB.textContent = `${variantB.rtp}%`;
    setDeltaTag(abDeltaRtp, deltas.rtp, '%');

    abValBankruptA.textContent = `${variantA.bankruptRate}%`;
    abValBankruptB.textContent = `${variantB.bankruptRate}%`;
    setDeltaTag(abDeltaBankrupt, deltas.bankruptRate, '%', true);

    abValBalA.textContent = `$${variantA.avgFinalBalance.toLocaleString()}`;
    abValBalB.textContent = `$${variantB.avgFinalBalance.toLocaleString()}`;
    setDeltaTag(abDeltaBal, deltas.avgBalance, '$');

    abValRoiA.textContent = `${variantA.avgROI}%`;
    abValRoiB.textContent = `${variantB.avgROI}%`;
    setDeltaTag(abDeltaRoi, deltas.avgROI, '%');

    // 3. 繪製 Canvas 折線圖與條形圖
    ABChartRenderer.renderLineChart(
        canvasAbTrajectory,
        variantA.avgTrajectory,
        variantB.avgTrajectory,
        variantA.variantName,
        variantB.variantName
    );

    ABChartRenderer.renderBarChart(canvasAbMetrics, [
        { label: 'RTP %', valA: variantA.rtp, valB: variantB.rtp, unit: '%' },
        { label: '破產率 %', valA: variantA.bankruptRate, valB: variantB.bankruptRate, unit: '%' },
        { label: '淨 ROI %', valA: variantA.avgROI, valB: variantB.avgROI, unit: '%' },
        { label: '最大回撤 %', valA: variantA.avgMaxDrawdown, valB: variantB.avgMaxDrawdown, unit: '%' }
    ]);

    // 4. 渲染詳細指標統計表格
    renderAbTable(report);
}

// 設定 Delta 差異標籤樣式
function setDeltaTag(elem, deltaVal, suffix = '', isReverseGood = false) {
    const isPos = deltaVal > 0;
    const isNeg = deltaVal < 0;
    const sign = isPos ? '+' : '';

    elem.textContent = `${sign}${deltaVal.toLocaleString()}${suffix}`;

    if (isPos) {
        elem.className = `delta-tag ${isReverseGood ? 'negative' : 'positive'}`;
    } else if (isNeg) {
        elem.className = `delta-tag ${isReverseGood ? 'positive' : 'negative'}`;
    } else {
        elem.className = 'delta-tag neutral';
    }
}

// 渲染詳細統計對比表格
function renderAbTable(report) {
    const { variantA, variantB, stats, deltas } = report;

    const valMedA = (variantA.medianFinalBalance !== undefined) ? variantA.medianFinalBalance : (variantA.avgFinalBalance || 0);
    const valMedB = (variantB.medianFinalBalance !== undefined) ? variantB.medianFinalBalance : (variantB.avgFinalBalance || 0);
    const valSpinsA = variantA.avgSessionSpins !== undefined ? variantA.avgSessionSpins : 0;
    const valSpinsB = variantB.avgSessionSpins !== undefined ? variantB.avgSessionSpins : 0;

    const rows = [
        { name: '理論精算 RTP (Theoretical PAR RTP %)', a: `${(variantA.theoreticalRTP || 96.0).toFixed(2)}%`, b: `${(variantB.theoreticalRTP || 96.0).toFixed(2)}%`, delta: '0.00%', sig: '控制變數基準 (Iso-RTP)' },
        { name: '單線波動度標準差 (Volatility σ)', a: `σ = ${variantA.volatilitySigma || 7.19}`, b: `σ = ${variantB.volatilitySigma || 13.47}`, delta: `${deltas.volatilitySigma > 0 ? '+' : ''}${deltas.volatilitySigma || 0}`, sig: 'PAR Sheet 母體參數' },
        { name: '實測 Return to Player (Simulated RTP %)', a: `${variantA.rtp}%`, b: `${variantB.rtp}%`, delta: `${deltas.rtp > 0 ? '+' : ''}${deltas.rtp}%`, sig: '蒙地卡羅收斂值' },
        { name: '實測中獎率 (HF%) / 假贏率 (LDW%)', a: `HF ${variantA.hitFrequency || 0}% (LDW ${variantA.ldwRate || 0}%)`, b: `HF ${variantB.hitFrequency || 0}% (LDW ${variantB.ldwRate || 0}%)`, delta: `HF ${deltas.hitFrequency > 0 ? '+' : ''}${deltas.hitFrequency || 0}%`, sig: '斯金納箱增強頻率' },
        { name: '破產清盤率 (Risk of Ruin / Bankrupt %)', a: `${variantA.bankruptRate}% (${variantA.bankruptCount}/${variantA.playerCount})`, b: `${variantB.bankruptRate}% (${variantB.bankruptCount}/${variantB.playerCount})`, delta: `${deltas.bankruptRate > 0 ? '+' : ''}${deltas.bankruptRate}%`, sig: stats.bankruptZTest.isSignificant ? `<span class="sig-badge yes">顯著 (Z-p=${stats.bankruptZTest.pValue})</span>` : `<span class="sig-badge no">不顯著 (Z-p=${stats.bankruptZTest.pValue})</span>` },
        { name: '平均最終本金 (Avg Final Balance)', a: `$${(variantA.avgFinalBalance || 0).toLocaleString()}`, b: `$${(variantB.avgFinalBalance || 0).toLocaleString()}`, delta: `${deltas.avgBalance > 0 ? '+' : ''}$${(deltas.avgBalance || 0).toLocaleString()}`, sig: stats.balanceTTest.isSignificant ? `<span class="sig-badge yes">顯著 (Welch-p=${stats.balanceTTest.pValue}, df=${stats.balanceTTest.df})</span>` : `<span class="sig-badge no">不顯著 (Welch-p=${stats.balanceTTest.pValue})</span>` },
        { name: '本金中位數 (Median Balance)', a: `$${valMedA.toLocaleString()}`, b: `$${valMedB.toLocaleString()}`, delta: `$${(valMedB - valMedA).toLocaleString()}`, sig: '無母數分佈' },
        { name: '淨投資報酬率 (Net ROI %)', a: `${variantA.avgROI}%`, b: `${variantB.avgROI}%`, delta: `${deltas.avgROI > 0 ? '+' : ''}${deltas.avgROI}%`, sig: stats.roiTTest.isSignificant ? `<span class="sig-badge yes">顯著 (Welch-p=${stats.roiTTest.pValue})</span>` : `<span class="sig-badge no">不顯著 (Welch-p=${stats.roiTTest.pValue})</span>` },
        { name: '平均最大回撤 (Avg Max Drawdown %)', a: `${variantA.avgMaxDrawdown}%`, b: `${variantB.avgMaxDrawdown}%`, delta: `${deltas.maxDrawdown > 0 ? '+' : ''}${deltas.maxDrawdown}%`, sig: '資金峰谷痛感指標' },
        { name: '平均存活局數 (Time-on-Device Spins)', a: `${valSpinsA} 局`, b: `${valSpinsB} 局`, delta: `${valSpinsB - valSpinsA > 0 ? '+' : ''}${valSpinsB - valSpinsA} 局`, sig: (stats.spinsTTest && stats.spinsTTest.isSignificant) ? `<span class="sig-badge yes">顯著 (Welch-p=${stats.spinsTTest.pValue})</span>` : '玩家留存時長 (TOD)' }
    ];

    abCompareTbody.innerHTML = rows.map(r => `
        <tr>
            <td><strong>${r.name}</strong></td>
            <td style="color:#00f3ff; font-family:var(--font-code);">${r.a}</td>
            <td style="color:#ff0055; font-family:var(--font-code);">${r.b}</td>
            <td style="font-family:var(--font-code); font-weight:bold;">${r.delta}</td>
            <td>${r.sig}</td>
        </tr>
    `).join('');
}

// 匯出 A/B 報告 (JSON)
btnAbExportJSON.addEventListener('click', () => {
    if (!lastAbReport) {
        alert('尚無可匯出的 A/B 實驗結果！請先執行實驗。');
        return;
    }
    const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(lastAbReport, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute("href", dataStr);
    dlAnchor.setAttribute("download", `AB_Experiment_Report_${Date.now()}.json`);
    document.body.appendChild(dlAnchor);
    dlAnchor.click();
    dlAnchor.remove();
});

// 匯出 A/B 數據 (CSV)
btnAbExportCSV.addEventListener('click', () => {
    if (!lastAbReport) {
        alert('尚無可匯出的 A/B 實驗數據！請先執行實驗。');
        return;
    }

    const { variantA, variantB, deltas } = lastAbReport;
    const csvRows = [
        ['Metric', 'Variant A', 'Variant B', 'Delta'],
        ['Preset Title', lastAbReport.presetTitle, lastAbReport.presetTitle, ''],
        ['Sample Players', variantA.playerCount, variantB.playerCount, '0'],
        ['Target Spins', lastAbReport.targetSpins, lastAbReport.targetSpins, '0'],
        ['RTP %', variantA.rtp, variantB.rtp, deltas.rtp],
        ['House Edge %', variantA.houseEdge, variantB.houseEdge, (variantB.houseEdge - variantA.houseEdge).toFixed(2)],
        ['Bankrupt Rate %', variantA.bankruptRate, variantB.bankruptRate, deltas.bankruptRate],
        ['Avg Final Balance', variantA.avgFinalBalance, variantB.avgFinalBalance, deltas.avgBalance],
        ['Median Balance', variantA.medianFinalBalance, variantB.medianFinalBalance, variantB.medianFinalBalance - variantA.medianFinalBalance],
        ['Net ROI %', variantA.avgROI, variantB.avgROI, deltas.avgROI],
        ['Avg Max Drawdown %', variantA.avgMaxDrawdown, variantB.avgMaxDrawdown, deltas.maxDrawdown],
        ['Avg Session Spins', variantA.avgSessionSpins, variantB.avgSessionSpins, variantB.avgSessionSpins - variantA.avgSessionSpins],
        ['Winner', lastAbReport.winner, lastAbReport.winnerReason, '']
    ];

    const csvContent = "data:text/csv;charset=utf-8,\uFEFF" + csvRows.map(e => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `AB_Experiment_Summary_${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
});

// ========================================================
// 👑 EXECUTIVE DASHBOARD UI LOGIC (Day 5)
// ========================================================

const btnExecBenchmark = document.getElementById('btn-exec-benchmark');
const btnExecReport = document.getElementById('btn-exec-report');
const btnExecExportJSON = document.getElementById('btn-exec-export-json');
const btnExecExportCSV = document.getElementById('btn-exec-export-csv');
const btnExecRefresh = document.getElementById('btn-exec-refresh');

const execProgressCard = document.getElementById('exec-progress-card');
const execProgressText = document.getElementById('exec-progress-text');
const execProgressPercent = document.getElementById('exec-progress-percent');
const execProgressBar = document.getElementById('exec-progress-bar');

const execKpiEvents = document.getElementById('exec-kpi-events');
const execKpiGgr = document.getElementById('exec-kpi-ggr');
const execKpiTopBot = document.getElementById('exec-kpi-top-bot');
const execKpiAbWinner = document.getElementById('exec-kpi-ab-winner');

const canvasExecMbti = document.getElementById('canvas-exec-mbti');
const canvasExecStream = document.getElementById('canvas-exec-stream');
const execMbtiTbody = document.getElementById('exec-mbti-tbody');
const execBenchmarkTbody = document.getElementById('exec-benchmark-tbody');
const execPoolStatus = document.getElementById('exec-pool-status');
const btnExecClearPool = document.getElementById('btn-exec-clear-pool');
const btnExecClearLocal = document.getElementById('btn-exec-clear-local');

const execReportModal = document.getElementById('exec-report-modal');
const execReportContent = document.getElementById('exec-report-rendered-content');
const btnPrintReport = document.getElementById('btn-print-report');
const btnCloseExecReport = document.getElementById('btn-close-exec-report');

// 渲染 Executive Dashboard 儀表板
function renderExecUI() {
    try {
        const overview = execEngine.getSystemOverviewStats();
        const report = execEngine.lastBenchmarkReport;
        const mbtiMatrix = report ? report.mbtiMatrix : execEngine.getMBTIReturnAndProfitMatrix();

        if (execPoolStatus) {
            const totalSamples = execEngine.globalPool ? execEngine.globalPool.length : 0;
            execPoolStatus.textContent = `📊 大數據數據池: N=${totalSamples} 樣本`;
        }

        // 1. Hero KPI Cards
        if (execKpiEvents) execKpiEvents.textContent = overview.totalEvents.toLocaleString();
        if (execKpiGgr) {
            const ggrSign = overview.ggr >= 0 ? '+' : '';
            execKpiGgr.textContent = `$${ggrSign}${overview.ggr.toLocaleString()} (${overview.systemRTP}%)`;
            execKpiGgr.style.color = overview.ggr >= 0 ? 'var(--accent-gold)' : 'var(--accent-neon-pink)';
        }

        if (mbtiMatrix && mbtiMatrix.length > 0 && mbtiMatrix.some(r => (r.sampleCount && r.sampleCount > 0) || r.latestRun)) {
            const sortedByHouseYield = [...mbtiMatrix].sort((a, b) => (-parseFloat(b.roi)) - (-parseFloat(a.roi)));
            const top = sortedByHouseYield[0];
            const houseMarginVal = -parseFloat(top.roi);
            const hmSign = houseMarginVal >= 0 ? '+' : '';
            if (execKpiTopBot) {
                execKpiTopBot.textContent = `${top.avatar} ${top.mbtiType} (${hmSign}${houseMarginVal.toFixed(1)}%)`;
            }
        } else if (execKpiTopBot) {
            execKpiTopBot.textContent = '尚無數據 (待測試)';
        }

        if (report && report.abReport) {
            const ab = report.abReport;
            const wStr = ab.winner === 'VARIANT_B' ? 'VARIANT B' : ab.winner === 'VARIANT_A' ? 'VARIANT A' : 'DRAW';
            const pVal = ab.stats && ab.stats.balanceTTest ? ab.stats.balanceTTest.pValue : 0.05;
            if (execKpiAbWinner) {
                execKpiAbWinner.textContent = `${wStr} (p=${pVal})`;
            }
        } else if (execKpiAbWinner) {
            execKpiAbWinner.textContent = '未執行 Benchmark';
        }

        // 2. Canvas 圖表
        ExecutiveChartRenderer.renderMBTIRadarBarChart(canvasExecMbti, mbtiMatrix, execChartViewMode);
        ExecutiveChartRenderer.renderSystemRevenueStream(canvasExecStream, telemetry.logs);

        // 3. MBTI 莊家營收與風控貢獻對比表格
        if (execMbtiTbody) {
            execMbtiTbody.innerHTML = mbtiMatrix.map(r => {
                const houseMargin = -parseFloat(r.roi);
                const houseMarginColor = houseMargin >= 0 ? '#00ff88' : '#ff0055';
                const houseMarginSign = houseMargin >= 0 ? '+' : '';
                const houseGambleWinRate = (100 - parseFloat(r.gambleWinRate)).toFixed(1);
                return `
                    <tr>
                        <td><strong>${r.avatar} ${r.mbtiType} (${r.name})</strong></td>
                        <td>${r.spinsExecuted} 局</td>
                        <td style="font-family:var(--font-heading); color:var(--accent-gold);">$${r.finalBalance.toLocaleString()}</td>
                        <td style="font-family:var(--font-code); color:${houseMarginColor}; font-weight:bold;">${houseMarginSign}${houseMargin.toFixed(1)}%</td>
                        <td>${r.winRate}%</td>
                        <td>${houseGambleWinRate}%</td>
                        <td style="font-size:0.75rem; color:var(--text-muted);">${r.stopReason}</td>
                    </tr>
                `;
            }).join('');
        }

        // 4. Benchmark Summary 彙總表
        if (execBenchmarkTbody) {
            const cltText = overview.cltBounds
                ? `95% CLT 收斂區間: [${overview.cltBounds.lower}% ~ ${overview.cltBounds.upper}%]`
                : '基準 RTP: 96.00%';
            const bRows = [
                { cat: '系統維運', name: '全系統追蹤事件 (Total Events)', val: `${overview.totalEvents.toLocaleString()} Events`, note: `儲存空間 ${overview.storageKB} KB` },
                { cat: '系統維運', name: '全系統總旋轉局數 (Total Spins)', val: `${overview.totalSpins.toLocaleString()} 局`, note: `手動: ${overview.realUserSpins} | Bot: ${overview.botSpins}` },
                { cat: '數值企劃', name: 'PAR Sheet 理論 RTP / 單線標準差 σ', val: `96.00% / σ = ${overview.volatilitySigma || 7.19}`, note: '7⁵ = 16,807 組合精算值 (高波動組 σ = 13.47)' },
                { cat: '數值企劃', name: '實測中獎率 (HF%) / 假贏率 (LDW%)', val: `HF ${overview.hitFrequency || 0}% / LDW ${overview.ldwRate || 0}%`, note: `真贏率 (True Win): ${overview.trueWinRate || 0}%` },
                { cat: '營收水利', name: '全系統下注總額 (Total Handle)', val: `$${overview.totalBets.toLocaleString()}`, note: '玩家與 Bot 總投入' },
                { cat: '營收水利', name: '全系統總派彩額 (Total Payout)', val: `$${overview.totalWins.toLocaleString()}`, note: '中獎與 Gamble 總派彩' },
                { cat: '營收水利', name: '莊家毛利 (GGR) / 實測 RTP', val: `$${overview.ggr.toLocaleString()} / ${overview.systemRTP}%`, note: cltText },
            ];

            if (report && report.abReport) {
                const ab = report.abReport;
                const pTitle = ab.presetTitle ? (ab.presetTitle.includes('：') ? ab.presetTitle.split('：')[0] : ab.presetTitle) : 'A/B 實驗';
                const pVal = ab.stats && ab.stats.balanceTTest ? ab.stats.balanceTTest.pValue : 0.05;
                const isSig = ab.stats && ab.stats.balanceTTest ? ab.stats.balanceTTest.isSignificant : false;
                const zPVal = ab.stats && ab.stats.bankruptZTest ? ab.stats.bankruptZTest.pValue : 0.05;

                bRows.push(
                    { cat: 'A/B 實驗', name: '實驗範本標題', val: pTitle, note: `雙組共 ${(ab.variantA ? ab.variantA.playerCount : 50) * 2} 人` },
                    { cat: 'A/B 實驗', name: 'Variant A vs B RTP %', val: `A: ${ab.variantA ? ab.variantA.rtp : 0}% vs B: ${ab.variantB ? ab.variantB.rtp : 0}%`, note: `Δ ${ab.deltas && ab.deltas.rtp > 0 ? '+' : ''}${ab.deltas ? ab.deltas.rtp : 0}%` },
                    { cat: 'A/B 實驗', name: '破產率 % 對比 (Bankrupt Rate)', val: `A: ${ab.variantA ? ab.variantA.bankruptRate : 0}% vs B: ${ab.variantB ? ab.variantB.bankruptRate : 0}%`, note: `Z-p=${zPVal}` },
                    { cat: 'A/B 實驗', name: '統計顯著性 (Welch t-test)', val: `p = ${pVal}`, note: isSig ? '顯著 p < 0.05' : '未達顯著' },
                    { cat: 'A/B 實驗', name: '勝者診斷 (Winner Verdict)', val: ab.winner === 'VARIANT_B' ? 'Variant B 獲勝' : ab.winner === 'VARIANT_A' ? 'Variant A 獲勝' : '無顯著差異', note: ab.winnerReason || '' }
                );
            }

            execBenchmarkTbody.innerHTML = bRows.map(r => `
                <tr>
                    <td><span class="badge-event badge-session">${r.cat}</span></td>
                    <td><strong>${r.name}</strong></td>
                    <td style="font-family:var(--font-code); color:var(--accent-neon-cyan);">${r.val}</td>
                    <td style="font-size:0.8rem; color:var(--text-muted);">${r.note}</td>
                </tr>
            `).join('');
        }
    } catch (err) {
        console.error('renderExecUI 渲染出錯:', err);
    }
}

// ⚡ 執行一鍵全系統基準測試
if (btnExecBenchmark) {
    btnExecBenchmark.addEventListener('click', async () => {
        btnExecBenchmark.disabled = true;
        btnExecBenchmark.textContent = '⏳ 全系統基準測試中...';
        if (execProgressCard) {
            execProgressCard.classList.remove('hidden');
            if (execProgressBar) execProgressBar.style.width = '5%';
            if (execProgressPercent) execProgressPercent.textContent = '5%';
            if (execProgressText) execProgressText.textContent = '正在初始化全系統基準測試...';
        }

        // 強制讓瀏覽器重繪 UI 顯示進度條
        await new Promise(r => setTimeout(r, 50));

        try {
            const report = await execEngine.runSystemBenchmark((percent, msg) => {
                if (execProgressBar) execProgressBar.style.width = `${percent}%`;
                if (execProgressPercent) execProgressPercent.textContent = `${percent}%`;
                if (execProgressText) execProgressText.textContent = msg;
            });

            renderExecUI();

        } catch (err) {
            console.error('全系統基準測試失敗:', err);
            alert(`⚠️ 全系統基準測試執行失敗：${err.message || err}`);
        } finally {
            btnExecBenchmark.disabled = false;
            btnExecBenchmark.textContent = '⚡ 執行一鍵全系統基準測試';
            setTimeout(() => {
                if (execProgressCard) execProgressCard.classList.add('hidden');
            }, 1200);
        }
    });
}

// 📄 產生 Executive 報告 (Markdown 到 HTML 渲染 Modal)
if (btnExecReport) {
    btnExecReport.addEventListener('click', () => {
        const mdText = execEngine.generateExecutiveReportMarkdown();
        const html = renderMarkdownToHTML(mdText);
        if (execReportContent) execReportContent.innerHTML = html;
        if (execReportModal) execReportModal.classList.remove('hidden');
    });
}

// 🖨️ 列印與 Modal 關閉按鈕
if (btnPrintReport) {
    btnPrintReport.addEventListener('click', () => {
        window.print();
    });
}

if (btnCloseExecReport) {
    btnCloseExecReport.addEventListener('click', () => {
        if (execReportModal) execReportModal.classList.add('hidden');
    });
}

if (execReportModal) {
    execReportModal.addEventListener('click', (e) => {
        if (e.target === execReportModal) execReportModal.classList.add('hidden');
    });
}

// 📥 JSON / CSV 導出
if (btnExecExportJSON) {
    btnExecExportJSON.addEventListener('click', () => execEngine.exportSystemDataBundleJSON());
}
if (btnExecExportCSV) {
    btnExecExportCSV.addEventListener('click', () => execEngine.exportSystemDataBundleCSV());
}
if (btnExecRefresh) {
    btnExecRefresh.addEventListener('click', renderExecUI);
}
if (btnExecClearPool) {
    btnExecClearPool.addEventListener('click', () => {
        execEngine.clearGlobalPool();
        renderExecUI();
    });
}
if (btnExecClearLocal) {
    btnExecClearLocal.addEventListener('click', () => {
        const msg = '🔄 確定要重置當前瀏覽器的本機模擬快取嗎？\n\n這只會清空您個人裝置上的本機 Telemetry 日誌與本機樣本池，絕不會刪除或影響全域 Firebase 雲端資料庫。';
        if (confirm(msg)) {
            execEngine.clearLocalSystemData();
            renderExecUI();
            renderTelemetryUI();
            alert('✅ 本機模擬快取已安全重置！(雲端資料庫受規則嚴格保護)');
        }
    });
}

// 📊 圖表視圖模式切換 (疊加 / 僅看本次 / 僅看歷史)
const segBtns = document.querySelectorAll('#exec-view-segmented .seg-btn');
segBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        segBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        execChartViewMode = btn.getAttribute('data-view') || 'all';
        renderExecUI();
    });
});

// 簡易 Markdown 轉換為 HTML 格式化函式
function renderMarkdownToHTML(md) {
    if (!md) return '';
    let html = md
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    html = html.replace(/^# (.*$)/gim, '<h1>$1</h1>');
    html = html.replace(/^## (.*$)/gim, '<h2>$1</h2>');
    html = html.replace(/^### (.*$)/gim, '<h3>$1</h3>');

    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/`(.*?)`/g, '<code>$1</code>');

    // 解析表格
    const tableRegex = /\|(.+)\|\n\| *[:\-]+ *\|.+\n((?:\|.+\|\n)+)/g;
    html = html.replace(tableRegex, (match, header, body) => {
        const headers = header.split('|').map(h => h.trim()).filter(h => h);
        const rows = body.trim().split('\n').map(r => r.split('|').map(c => c.trim()).filter(c => c));

        let tableHtml = '<table><thead><tr>';
        headers.forEach(h => { tableHtml += `<th>${h}</th>`; });
        tableHtml += '</tr></thead><tbody>';

        rows.forEach(row => {
            tableHtml += '<tr>';
            row.forEach(c => { tableHtml += `<td>${c}</td>`; });
            tableHtml += '</tr>';
        });
        tableHtml += '</tbody></table>';
        return tableHtml;
    });

    html = html.replace(/^- (.*$)/gim, '<li>$1</li>');
    html = html.replace(/(<li>.*<\/li>)/gim, '<ul>$1</ul>');
    html = html.replace(/\n\n/g, '<br/>');

    return html;
}

// 🧠 Behavioral Psychology & UX Strategy Modal DOM 與邏輯
const btnPsychModal = document.getElementById('btn-psych-modal');
const psychBriefModal = document.getElementById('psych-brief-modal');
const btnClosePsychModal = document.getElementById('btn-close-psych-modal');
const btnPsychModalDone = document.getElementById('btn-psych-modal-done');
const psychTabBtns = document.querySelectorAll('.psych-tab-btn');
const psychTabPanels = document.querySelectorAll('.psych-tab-panel');

if (btnPsychModal && psychBriefModal) {
    btnPsychModal.addEventListener('click', () => {
        psychBriefModal.classList.remove('hidden');
    });
}

if (btnClosePsychModal && psychBriefModal) {
    btnClosePsychModal.addEventListener('click', () => {
        psychBriefModal.classList.add('hidden');
    });
}

if (btnPsychModalDone && psychBriefModal) {
    btnPsychModalDone.addEventListener('click', () => {
        psychBriefModal.classList.add('hidden');
    });
}

if (psychBriefModal) {
    psychBriefModal.addEventListener('click', (e) => {
        if (e.target === psychBriefModal) {
            psychBriefModal.classList.add('hidden');
        }
    });
}

// 4 大維度 Tab 切換
psychTabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        const targetTab = btn.getAttribute('data-tab');
        psychTabBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');

        psychTabPanels.forEach(panel => {
            if (panel.id === `psych-panel-${targetTab}`) {
                panel.classList.add('active');
            } else {
                panel.classList.remove('active');
            }
        });
    });
});

// ========================================================
// ☁️ 雲端遙測數據湖 (Cloud Data Lake) UI 與事件監聽整合
// ========================================================

const btnCloudModal = document.getElementById('btn-cloud-modal');
const headerCloudStatus = document.getElementById('header-cloud-status');
const cloudConfigModal = document.getElementById('cloud-config-modal');
const btnCloseCloudModal = document.getElementById('btn-close-cloud-modal');
const btnCloseCloudModalBottom = document.getElementById('btn-close-cloud-modal-bottom');

const diagMode = document.getElementById('diag-mode');
const diagStatus = document.getElementById('diag-status');
const diagLatency = document.getElementById('diag-latency');
const diagUploaded = document.getElementById('diag-uploaded');
const diagQueue = document.getElementById('diag-queue');
const diagProjectId = document.getElementById('diag-project-id');

const customFirebaseConfigInput = document.getElementById('custom-firebase-config-input');
const btnSaveCloudConfig = document.getElementById('btn-save-cloud-config');
const btnSwitchMockCloud = document.getElementById('btn-switch-mock-cloud');
const btnResetCloudConfig = document.getElementById('btn-reset-cloud-config');
const btnPingCloud = document.getElementById('btn-ping-cloud');

const globalLiveFeedList = document.getElementById('global-live-feed-list');
const liveFeedSyncTime = document.getElementById('live-feed-sync-time');

const btnSourceCloud = document.getElementById('btn-source-cloud');
const btnSourceLocal = document.getElementById('btn-source-local');

// 數據來源切換 (Cloud Data Lake vs Local Device)
if (btnSourceCloud && btnSourceLocal) {
    btnSourceCloud.addEventListener('click', () => {
        btnSourceCloud.classList.add('active');
        btnSourceLocal.classList.remove('active');
        execEngine.setDataSource('cloud');
        renderExecUI();
    });

    btnSourceLocal.addEventListener('click', () => {
        btnSourceLocal.classList.add('active');
        btnSourceCloud.classList.remove('active');
        execEngine.setDataSource('local');
        renderExecUI();
    });
}

const execCloudPill = document.getElementById('exec-cloud-pill');
const execLedDot = document.getElementById('exec-led-dot');
const execCloudStatusText = document.getElementById('exec-cloud-status-text');

// 雲端數據湖狀態渲染
function renderCloudStatusUI(status) {
    if (!status) return;

    if (headerCloudStatus) {
        if (status.mode === 'live') {
            headerCloudStatus.textContent = status.isConnected ? '🟢 連線正常' : '🔴 斷線重試中';
            headerCloudStatus.style.color = status.isConnected ? '#00ff88' : '#ff0055';
        } else {
            headerCloudStatus.textContent = '🌐 展示數據湖 (Mock)';
            headerCloudStatus.style.color = '#00f0ff';
        }
    }

    if (execCloudStatusText && execLedDot) {
        if (status.mode === 'live') {
            if (status.isConnected) {
                execLedDot.className = 'status-led led-green';
                execCloudStatusText.textContent = `雲端數據湖: 🟢 連線正常 (${status.latencyMs}ms)`;
            } else {
                execLedDot.className = 'status-led led-red';
                execCloudStatusText.textContent = '雲端數據湖: 🔴 離線中';
            }
        } else {
            execLedDot.className = 'status-led led-yellow';
            execCloudStatusText.textContent = '數據湖模式: 🌐 本地展示';
        }
    }

    if (diagMode) {
        diagMode.textContent = status.mode === 'live' ? '🔥 Firebase Firestore (Live)' : '🌐 智慧展示數據湖 (Mock Lake)';
        diagMode.style.color = status.mode === 'live' ? 'var(--accent-gold)' : 'var(--accent-neon-cyan)';
    }

    if (diagStatus) {
        diagStatus.textContent = status.isConnected ? '🟢 連線正常 (Connected)' : '🔴 未連線 (Offline)';
        diagStatus.style.color = status.isConnected ? '#00ff88' : '#ff0055';
    }

    if (diagLatency) {
        if (status.isConnected) {
            diagLatency.textContent = `延遲: ~${status.latencyMs}ms (Ping 正常)`;
            diagLatency.style.color = 'var(--text-muted)';
        } else {
            diagLatency.textContent = status.errorReason || '請確認是否已在 Firebase Console 建立 Firestore Database';
            diagLatency.style.color = '#ff0055';
        }
    }

    if (diagUploaded) {
        diagUploaded.textContent = `${(status.totalUploaded || 0).toLocaleString()} 筆`;
    }

    if (diagQueue) {
        diagQueue.textContent = `緩衝佇列: ${status.pendingQueueCount || 0} 筆待發送`;
    }

    if (diagProjectId) {
        diagProjectId.textContent = status.projectId;
    }
}

// 全球即時動態牆渲染 (僅展示高價值重大營運與玩家事件)
function renderLiveFeed(events) {
    if (!globalLiveFeedList || !Array.isArray(events)) return;

    if (liveFeedSyncTime) {
        const timeStr = new Date().toLocaleTimeString();
        liveFeedSyncTime.textContent = `🟢 實時更新 (${timeStr})`;
    }

    const significantEvents = events.filter(evt => cloudEngine.isSignificantLiveEvent(evt));

    if (significantEvents.length === 0) {
        globalLiveFeedList.innerHTML = `
            <div class="live-feed-item placeholder">
                <span>⚡ 數據湖連線中，等待重大派彩或博弈事件...</span>
            </div>
        `;
        return;
    }

    globalLiveFeedList.innerHTML = significantEvents.slice(0, 10).map(evt => {
        const payload = evt.payload || {};
        let itemClass = 'live-feed-item';
        let text = '';

        const isBot = evt.isBot || payload.isBot;
        const actor = isBot ? `🤖 ${payload.botType || evt.mbtiGroup || 'Bot'}` : `🎮 玩家`;

        if (evt.eventType === 'SPIN_RESULT') {
            const win = payload.totalWin || 0;
            const bet = payload.totalBet || evt.totalBet || 20;

            if (win >= bet * 10) {
                itemClass += ' big-win';
                text = `💥 ${actor} 狂中大獎 $${win.toLocaleString()} (${(win / bet).toFixed(1)}x)`;
            } else if (win > 0) {
                itemClass += ' win';
                text = `💰 ${actor} 中獎派彩 $${win.toLocaleString()} (${(win / bet).toFixed(1)}x)`;
            } else if (payload.nearMiss) {
                text = `👀 ${actor} 差一格大獎 (Near-Miss)`;
            }
        } else if (evt.eventType === 'GAMBLE_DECISION') {
            if (payload.success) {
                itemClass += ' big-win';
                const wonVal = payload.newWinAmount !== undefined ? payload.newWinAmount : (payload.wonAmount || 0);
                text = `⚡ ${actor} 雙倍翻倍成功! 贏得 $${wonVal.toLocaleString()}`;
            } else {
                const lostVal = payload.previousWinAmount !== undefined ? payload.previousWinAmount : (payload.stakedAmount || 0);
                text = `🎲 ${actor} 雙倍猜牌失利 (-$${lostVal.toLocaleString()})`;
            }
        } else if (evt.eventType === 'AB_EXPERIMENT_COMPLETED') {
            itemClass += ' big-win';
            const wName = payload.winner === 'VARIANT_B' ? 'Variant B 實驗組勝出' : payload.winner === 'VARIANT_A' ? 'Variant A 對照組勝出' : '兩組平手';
            text = `📊 蒙地卡羅 A/B 實驗完成: ${wName}`;
        } else if (evt.eventType === 'BENCHMARK_COMPLETED') {
            itemClass += ' big-win';
            text = `⚡ 全系統基準測試完成 (4 大 MBTI 對抗)`;
        } else if (evt.eventType === 'SIMULATION_COMPLETED') {
            text = `🤖 ${actor} 完成 ${payload.spinsExecuted || 100} 局模擬 (ROI: ${payload.roi || 0}%)`;
        }

        if (!text) return '';

        const timeAgo = Math.max(0, Math.round((Date.now() - new Date(evt.timestamp).getTime()) / 1000));
        const timeText = timeAgo < 60 ? `${timeAgo}s 前` : `${Math.round(timeAgo / 60)}m 前`;

        return `
            <div class="${itemClass}">
                <span>${text}</span>
                <span style="opacity:0.6; font-size:0.68rem;">[${timeText}]</span>
            </div>
        `;
    }).filter(html => html !== '').join('');
}

// 訂閱雲端數據湖即時串流
cloudEngine.subscribeStatus(renderCloudStatusUI);
cloudEngine.subscribeLiveFeed(renderLiveFeed);
cloudEngine.subscribeOverview(() => {
    if (execSection && !execSection.classList.contains('hidden')) {
        renderExecUI();
    }
});

const btnToggleKeyMask = document.getElementById('btn-toggle-key-mask');
let isKeyMasked = true;

function getMaskedConfigString(cfg, mask = true) {
    if (!cfg) return '';
    const cloned = { ...cfg };
    if (mask && cloned.apiKey && cloned.apiKey.length > 12) {
        cloned.apiKey = cloned.apiKey.substring(0, 8) + '••••••••••••••••' + cloned.apiKey.substring(cloned.apiKey.length - 4);
    }
    return JSON.stringify(cloned, null, 2);
}

const openCloudModal = () => {
    cloudConfigModal.classList.remove('hidden');
    if (customFirebaseConfigInput) {
        const currentCfg = getFirebaseConfig();
        isKeyMasked = true;
        if (btnToggleKeyMask) btnToggleKeyMask.textContent = '👁️ 顯示完整 Key';
        customFirebaseConfigInput.value = getMaskedConfigString(currentCfg, isKeyMasked);
    }
    cloudEngine.pingCloud();
};

// 雲端設定彈窗交互
if (btnCloudModal && cloudConfigModal) {
    btnCloudModal.addEventListener('click', openCloudModal);
}

if (execCloudPill && cloudConfigModal) {
    execCloudPill.addEventListener('click', openCloudModal);
}

if (btnToggleKeyMask && customFirebaseConfigInput) {
    btnToggleKeyMask.addEventListener('click', () => {
        isKeyMasked = !isKeyMasked;
        const currentCfg = getFirebaseConfig();
        customFirebaseConfigInput.value = getMaskedConfigString(currentCfg, isKeyMasked);
        btnToggleKeyMask.textContent = isKeyMasked ? '👁️ 顯示完整 Key' : '🔒 隱藏/遮罩 Key';
    });
}

if (btnCloseCloudModal && cloudConfigModal) {
    btnCloseCloudModal.addEventListener('click', () => {
        cloudConfigModal.classList.add('hidden');
    });
}

if (btnCloseCloudModalBottom && cloudConfigModal) {
    btnCloseCloudModalBottom.addEventListener('click', () => {
        cloudConfigModal.classList.add('hidden');
    });
}

if (cloudConfigModal) {
    cloudConfigModal.addEventListener('click', (e) => {
        if (e.target === cloudConfigModal) {
            cloudConfigModal.classList.add('hidden');
        }
    });
}

// 儲存自定義 Firebase
if (btnSaveCloudConfig) {
    btnSaveCloudConfig.addEventListener('click', async () => {
        try {
            const raw = customFirebaseConfigInput.value;
            const parsed = JSON.parse(raw);
            if (parsed.apiKey && parsed.apiKey.includes('•')) {
                const currentCfg = getFirebaseConfig();
                parsed.apiKey = currentCfg.apiKey;
            }
            const res = saveFirebaseConfig(parsed);
            if (!res.success) {
                alert(`⚠️ 設定格式錯誤：${res.error}`);
                return;
            }
            alert('✅ Firebase 配置已成功儲存！正在重新連線至雲端數據湖...');
            await cloudEngine.init();
            renderExecUI();
        } catch (err) {
            alert(`⚠️ 儲存失敗：${err.message || err}`);
        }
    });
}

// 切換為 Mock 數據湖
if (btnSwitchMockCloud) {
    btnSwitchMockCloud.addEventListener('click', () => {
        setCloudMode('mock');
        cloudEngine.initMockMode();
        cloudEngine.notifyStatusChange();
        renderExecUI();
        alert('🌐 已切換為「智慧展示數據湖 (Mock Lake & BroadcastChannel)」模式！');
    });
}

// 清除設定恢復預設
if (btnResetCloudConfig) {
    btnResetCloudConfig.addEventListener('click', () => {
        if (confirm('確定要清除自定義 Firebase 憑證並恢復預設展示模式嗎？')) {
            resetFirebaseConfig();
            cloudEngine.initMockMode();
            if (customFirebaseConfigInput) {
                customFirebaseConfigInput.value = JSON.stringify(getFirebaseConfig(), null, 2);
            }
            renderExecUI();
            alert('🗑️ 已重設為預設展示配置。');
        }
    });
}

// Ping 測試
if (btnPingCloud) {
    btnPingCloud.addEventListener('click', async () => {
        btnPingCloud.disabled = true;
        btnPingCloud.textContent = '⏳ 測試中...';
        const res = await cloudEngine.pingCloud();
        btnPingCloud.disabled = false;
        btnPingCloud.textContent = '⚡ 測試連線延遲 (Ping Test)';
        alert(res.isConnected 
            ? `🟢 連線成功！延遲: ~${res.latencyMs}ms (網路狀態極佳)` 
            : `🔴 連線失敗：無法與 Firestore 建立連線，請檢查 API Key 或網路環境。`);
    });
}

// 全局 ESC 鍵關閉彈窗
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (psychBriefModal && !psychBriefModal.classList.contains('hidden')) {
            psychBriefModal.classList.add('hidden');
        }
        if (execReportModal && !execReportModal.classList.contains('hidden')) {
            execReportModal.classList.add('hidden');
        }
        if (paytableModal && !paytableModal.classList.contains('hidden')) {
            paytableModal.classList.add('hidden');
        }
        if (jsonModal && !jsonModal.classList.contains('hidden')) {
            jsonModal.classList.add('hidden');
        }
        if (cloudConfigModal && !cloudConfigModal.classList.contains('hidden')) {
            cloudConfigModal.classList.add('hidden');
        }
    }
});

// 訂閱 Telemetry 數據更新，即時刷新總覽儀表板
telemetry.subscribe(() => {
    if (execSection && !execSection.classList.contains('hidden')) {
        renderExecUI();
    }
});

// 初始化預設加載 Executive 儀表板
renderExecUI();




