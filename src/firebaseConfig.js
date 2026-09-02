/**
 * firebaseConfig.js - Firebase 雲端數據湖連線配置與憑證管理器
 * 支援「自定義 Firebase 專案憑證 (LocalStorage 持久化)」與「展示/離線 Mock 數據湖模式」無縫切換。
 */

// 預設示範配置 (若使用者尚未設定專屬 Firebase，可作為佔位或測試用)
export const DEFAULT_FIREBASE_CONFIG = {
    apiKey: "AIzaSyCYBER_SLOT_DEMO_KEY_PLACEHOLDER_2026",
    authDomain: "cyberslot-analytics-demo.firebaseapp.com",
    projectId: "cyberslot-analytics-demo",
    storageBucket: "cyberslot-analytics-demo.appspot.com",
    messagingSenderId: "102938475612",
    appId: "1:102938475612:web:a1b2c3d4e5f6a7b8c9d0e1"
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
    return isCustomFirebaseConfigured() ? 'live' : 'mock';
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
