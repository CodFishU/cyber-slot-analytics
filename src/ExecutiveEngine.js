/**
 * ExecutiveEngine.js - 高階決策與全系統整合引擎
 * 彙聯 TelemetryLogger、SimulationEngine 與 ABTestingEngine，
 * 提供全系統大數據指標調閱、一鍵全系統基準測試 (System Benchmark) 與 Executive 報告生成機制。
 */

import { SlotEngine } from './SlotEngine.js';
import { MBTI_PROFILES } from './MBTIPlayerAgent.js';
import { AB_EXPERIMENT_PRESETS } from './ABTestingEngine.js';

export class ExecutiveEngine {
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
