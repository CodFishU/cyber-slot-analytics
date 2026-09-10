/**
 * ABTestingEngine.js - A/B 測試與蒙地卡羅大數據模擬引擎
 * 支援 Variant A (Control) vs Variant B (Treatment) 多項指標雙組平行對比、
 * 數據統計分析 (Welch's t-test, 雙比例 Z 檢定, p-value, 最大回撤) 與自動診斷評估。
 */

import { SlotEngine } from './SlotEngine.js';
import { MBTIPlayerAgent, MBTI_PROFILES } from './MBTIPlayerAgent.js';

// 預設實驗範本設定
export const AB_EXPERIMENT_PRESETS = {
    RTP_VOLATILITY: {
        id: 'RTP_VOLATILITY',
        title: '🎰 實驗 1：RTP 與賠率波動度模型比較 (Standard vs High Volatility)',
        desc: '對照組採用標準 96% RTP 賠率分佈；實驗組調高 Wild 萬能符號出現機率與 5 連線極限獎勵倍數 (高波動大獎版)。',
        variantA: {
            name: 'A 組 (標準 96% RTP 賠率)',
            mbtiGroup: ['ESTP', 'ISTJ', 'ENFP', 'INTJ'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (高波動 / 高 Wild 大獎版)',
            mbtiGroup: ['ESTP', 'ISTJ', 'ENFP', 'INTJ'],
            wildWeightBoost: 2.5,     // Wild 機率大幅提升
            payoutMultiplier: 1.5,    // 連線獎金 multiplier * 1.5
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        }
    },
    GAMBLE_RISK: {
        id: 'GAMBLE_RISK',
        title: '⚡ 實驗 2：Gamble 雙倍翻倍 vs 3 倍高風險博弈機制比較',
        desc: '對照組採用標準 2 倍 50/50 紅黑猜牌；實驗組引入 3 倍高回報 (33.3% 勝率) 極限博弈機制。',
        variantA: {
            name: 'A 組 (標準 2x / 50% 勝率 Gamble)',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (高風險 3x / 33.3% 勝率 Gamble)',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 3.0,
            gambleWinProb: 0.333
        }
    },
    MBTI_COHORT: {
        id: 'MBTI_COHORT',
        title: '🤖 實驗 3：MBTI 人格族群競爭實驗 (激進冒險型 vs 保守理智型)',
        desc: '對照組包含激進派族群 (ESTP + ENFP)；實驗組包含保守派族群 (ISTJ + INTJ)，比較兩大族群之留存率與破產風險。',
        variantA: {
            name: 'A 組 (激進冒險族群: ESTP + ENFP)',
            mbtiGroup: ['ESTP', 'ENFP'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        },
        variantB: {
            name: 'B 組 (保守理智族群: ISTJ + INTJ)',
            mbtiGroup: ['ISTJ', 'INTJ'],
            wildWeightBoost: 1.0,
            payoutMultiplier: 1.0,
            gambleMultiplier: 2.0,
            gambleWinProb: 0.50
        }
    }
};

export class ABTestingEngine {
    constructor(telemetryLogger = null) {
        this.telemetry = telemetryLogger;
    }

    /**
     * 標準常態分配 CDF 逼近函數 Φ(z)
     */
    normalCDF(z) {
        const t = 1 / (1 + 0.2316419 * Math.abs(z));
        const d = 0.3989423 * Math.exp(-z * z / 2);
        const prob = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
        return z > 0 ? 1 - prob : prob;
    }

    /**
     * 計算雙尾 p-value (自 Z 或 t 值)
     */
    calcTwoTailedPValue(statValue) {
        const absVal = Math.abs(statValue);
        const p = 2 * (1 - this.normalCDF(absVal));
        return Math.max(0.0001, Math.min(1.0, p));
    }

    /**
     * 計算 Welch's Two-Sample t-test (針對連續數值: Final Balance / ROI)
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

        // Welch–Satterthwaite 自由度
        const dfNumerator = Math.pow(seA + seB, 2);
        const dfDenominator = (Math.pow(seA, 2) / (nA - 1)) + (Math.pow(seB, 2) / (nB - 1));
        const df = dfDenominator > 0 ? dfNumerator / dfDenominator : (nA + nB - 2);

        const pValue = this.calcTwoTailedPValue(tStat);

        return {
            tStat: parseFloat(tStat.toFixed(3)),
            df: parseFloat(df.toFixed(1)),
            pValue: parseFloat(pValue.toFixed(4)),
            isSignificant: pValue < 0.05
        };
    }

    /**
     * 計算雙比例 Z 檢定 (Two-Proportion Z-Test) (針對比例數值: Bankrupt Rate / Win Rate)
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
     * 執行單一 Variant 的蒙地卡羅玩家群模擬 (非阻塞 Async 程式)
     */
    async simulateVariantGroupAsync(variantConfig, playerCount = 50, targetSpins = 300, initialBalance = 1000, onProgress = null) {
        const playerResults = [];
        const balanceHistoryMatrix = [];
        let totalGroupWagered = 0;
        let totalGroupPayout = 0;
        let totalGroupSpinsExecuted = 0;

        for (let i = 0; i < playerCount; i++) {
            // 每 5 位玩家讓出主執行緒一次，確保 UI 不卡死
            if (i > 0 && i % 5 === 0) {
                if (onProgress) onProgress(Math.round((i / playerCount) * 100));
                await new Promise(r => setTimeout(r, 0));
            }

            const mbtiList = variantConfig.mbtiGroup || ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
            const profileKey = mbtiList[i % mbtiList.length];

            const agent = new MBTIPlayerAgent(profileKey, initialBalance);
            const engine = new SlotEngine(initialBalance);

            const history = [initialBalance];
            let peakBalance = initialBalance;
            let maxDrawdownVal = 0;
            let spinsExecuted = 0;
            let totalWagered = 0;
            let totalPayout = 0;
            let totalWinsCount = 0;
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

                let result = engine.spin(betPerLine);

                if (variantConfig.payoutMultiplier && variantConfig.payoutMultiplier !== 1.0) {
                    const extraPayout = Math.floor(result.totalWin * (variantConfig.payoutMultiplier - 1.0));
                    if (extraPayout > 0) {
                        engine.balance += extraPayout;
                    }
                }

                let currentSpinWin = result.totalWin * (variantConfig.payoutMultiplier || 1.0);
                if (currentSpinWin > 0) totalWinsCount++;

                if (currentSpinWin > 0) {
                    let gambleDecision = agent.decideGamble(currentSpinWin, totalBet);

                    while ((gambleDecision.choice === 'RED' || gambleDecision.choice === 'BLACK') && currentSpinWin > 0) {
                        gambleOptInCount++;
                        const winProb = variantConfig.gambleWinProb !== undefined ? variantConfig.gambleWinProb : 0.50;
                        const mult = variantConfig.gambleMultiplier || 2.0;
                        const isWin = Math.random() < winProb;

                        if (isWin) {
                            gambleWinCount++;
                            const added = currentSpinWin * (mult - 1.0);
                            currentSpinWin = Math.floor(currentSpinWin * mult);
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
        const bankruptCount = playerResults.filter(p => p.isBankrupt).length;

        const avgFinalBalance = Math.round(finalBalances.reduce((a, b) => a + b, 0) / (playerCount || 1));
        const sortedBal = [...finalBalances].sort((a, b) => a - b);
        const medianFinalBalance = sortedBal[Math.floor(playerCount / 2)] || 0;
        const rtp = totalGroupWagered > 0 ? (totalGroupPayout / totalGroupWagered) * 100 : 0;
        const bankruptRate = (bankruptCount / playerCount) * 100;
        const avgROI = (roiValues.reduce((a, b) => a + b, 0) / (playerCount || 1));
        const avgMaxDrawdown = playerResults.reduce((a, b) => a + b.maxDrawdown, 0) / (playerCount || 1);
        const avgSessionSpins = Math.round(totalGroupSpinsExecuted / (playerCount || 1));

        return {
            variantName: variantConfig.name,
            playerCount,
            totalGroupSpinsExecuted,
            totalGroupWagered,
            totalGroupPayout,
            rtp: parseFloat(rtp.toFixed(2)),
            houseEdge: parseFloat((100 - rtp).toFixed(2)),
            avgFinalBalance,
            medianFinalBalance,
            bankruptCount,
            bankruptRate: parseFloat(bankruptRate.toFixed(1)),
            avgROI: parseFloat(avgROI.toFixed(2)),
            avgMaxDrawdown: parseFloat(avgMaxDrawdown.toFixed(1)),
            avgSessionSpins,
            finalBalances,
            roiValues,
            avgTrajectory
        };
    }

    /**
     * 同步單一 Variant 蒙地卡羅玩家群模擬 (相容純同步調用)
     */
    simulateVariantGroup(variantConfig, playerCount = 50, targetSpins = 300, initialBalance = 1000) {
        const playerResults = [];
        const balanceHistoryMatrix = [];
        let totalGroupWagered = 0;
        let totalGroupPayout = 0;
        let totalGroupSpinsExecuted = 0;

        for (let i = 0; i < playerCount; i++) {
            const mbtiList = variantConfig.mbtiGroup || ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
            const profileKey = mbtiList[i % mbtiList.length];

            const agent = new MBTIPlayerAgent(profileKey, initialBalance);
            const engine = new SlotEngine(initialBalance);

            const history = [initialBalance];
            let peakBalance = initialBalance;
            let maxDrawdownVal = 0;
            let spinsExecuted = 0;
            let totalWagered = 0;
            let totalPayout = 0;
            let totalWinsCount = 0;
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

                let result = engine.spin(betPerLine);

                if (variantConfig.payoutMultiplier && variantConfig.payoutMultiplier !== 1.0) {
                    const extraPayout = Math.floor(result.totalWin * (variantConfig.payoutMultiplier - 1.0));
                    if (extraPayout > 0) {
                        engine.balance += extraPayout;
                    }
                }

                let currentSpinWin = result.totalWin * (variantConfig.payoutMultiplier || 1.0);
                if (currentSpinWin > 0) totalWinsCount++;

                if (currentSpinWin > 0) {
                    let gambleDecision = agent.decideGamble(currentSpinWin, totalBet);

                    while ((gambleDecision.choice === 'RED' || gambleDecision.choice === 'BLACK') && currentSpinWin > 0) {
                        gambleOptInCount++;
                        const winProb = variantConfig.gambleWinProb !== undefined ? variantConfig.gambleWinProb : 0.50;
                        const mult = variantConfig.gambleMultiplier || 2.0;
                        const isWin = Math.random() < winProb;

                        if (isWin) {
                            gambleWinCount++;
                            const added = currentSpinWin * (mult - 1.0);
                            currentSpinWin = Math.floor(currentSpinWin * mult);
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
        const bankruptCount = playerResults.filter(p => p.isBankrupt).length;

        const avgFinalBalance = Math.round(finalBalances.reduce((a, b) => a + b, 0) / playerCount);
        const sortedBal = [...finalBalances].sort((a, b) => a - b);
        const medianFinalBalance = sortedBal[Math.floor(playerCount / 2)];

        const rtp = totalGroupWagered > 0 ? (totalGroupPayout / totalGroupWagered) * 100 : 0;
        const bankruptRate = (bankruptCount / playerCount) * 100;
        const avgROI = (roiValues.reduce((a, b) => a + b, 0) / playerCount);
        const avgMaxDrawdown = playerResults.reduce((a, b) => a + b.maxDrawdown, 0) / playerCount;
        const avgSessionSpins = Math.round(totalGroupSpinsExecuted / playerCount);

        return {
            variantName: variantConfig.name,
            playerCount,
            totalGroupSpinsExecuted,
            totalGroupWagered,
            totalGroupPayout,
            rtp: parseFloat(rtp.toFixed(2)),
            houseEdge: parseFloat((100 - rtp).toFixed(2)),
            avgFinalBalance,
            medianFinalBalance,
            bankruptCount,
            bankruptRate: parseFloat(bankruptRate.toFixed(1)),
            avgROI: parseFloat(avgROI.toFixed(2)),
            avgMaxDrawdown: parseFloat(avgMaxDrawdown.toFixed(1)),
            avgSessionSpins,
            finalBalances,
            roiValues,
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

        if (onProgress) onProgress(90, '執行 Welch\'s t-test 與 雙比例 Z 檢定統計校算...');
        await new Promise(r => setTimeout(r, 40));

        // 統計檢定
        const balanceTTest = this.calcWelchTTest(resA.finalBalances, resB.finalBalances);
        const roiTTest = this.calcWelchTTest(resA.roiValues, resB.roiValues);
        const bankruptZTest = this.calcTwoProportionZTest(resA.bankruptCount, playerCount, resB.bankruptCount, playerCount);

        // Delta 計算 (B vs A)
        const deltas = {
            rtp: parseFloat((resB.rtp - resA.rtp).toFixed(2)),
            avgBalance: resB.avgFinalBalance - resA.avgFinalBalance,
            bankruptRate: parseFloat((resB.bankruptRate - resA.bankruptRate).toFixed(1)),
            avgROI: parseFloat((resB.avgROI - resA.avgROI).toFixed(2)),
            maxDrawdown: parseFloat((resB.avgMaxDrawdown - resA.avgMaxDrawdown).toFixed(1))
        };

        // 自動診斷與勝者判定
        let winner = 'DRAW';
        let winnerReason = '';

        if (balanceTTest.isSignificant || bankruptZTest.isSignificant) {
            if (deltas.avgROI > 0 && deltas.bankruptRate <= 0) {
                winner = 'VARIANT_B';
                winnerReason = `Variant B 在淨 ROI (+${deltas.avgROI}%) 與玩家存活率上展現顯著優勢 (p-value = ${balanceTTest.pValue})。`;
            } else if (deltas.avgROI < 0 || deltas.bankruptRate > 0) {
                winner = 'VARIANT_A';
                winnerReason = `Variant A 在控制破產率 (${resA.bankruptRate}%) 與資本留存表現上顯著優於 Variant B (p-value = ${balanceTTest.pValue})。`;
            } else {
                winner = 'VARIANT_B';
                winnerReason = `Variant B 展現統計顯著差異 (p-value = ${balanceTTest.pValue})。`;
            }
        } else {
            winner = 'INCONCLUSIVE';
            winnerReason = `A/B 兩組差異未達顯著水準 (Welch's p-value = ${balanceTTest.pValue} ≥ 0.05)，建議增加採樣人數或延長旋轉局數。`;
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

        if (onProgress) onProgress(100, 'A/B 蒙地卡羅實驗 completed！');
        return report;
    }
}
