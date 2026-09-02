/**
 * firebaseConfig.js - Firebase 雲端數據湖連線配置與憑證管理器
 * 支援「自定義 Firebase 專案憑證 (LocalStorage 持久化)」與「展示/離線 Mock 數據湖模式」無縫切換。
 */

// 專案預設 Firebase 配置 (cyber-slot-analytics)
export const DEFAULT_FIREBASE_CONFIG = {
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
export function getFirebaseConfig() {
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
export function saveFirebaseConfig(configObj) {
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
export function resetFirebaseConfig() {
    localStorage.removeItem(STORAGE_KEY_FIREBASE_CONFIG);
    setCloudMode('mock');
}

/**
 * 檢查是否已設定自定義的真實 Firebase 憑證
 */
export function isCustomFirebaseConfigured() {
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
export function getCloudMode() {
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
export function setCloudMode(mode) {
    if (mode === 'live' || mode === 'mock') {
        localStorage.setItem(STORAGE_KEY_CLOUD_MODE, mode);
    }
}
