/**
 * ABTestingEngine.js - A/B 測試與蒙地卡羅大數據模擬引擎 (Slot Math Edition)
 * 支援 Variant A (Control) vs Variant B (Treatment) 雙組平行對比、
 * 控制等理論 RTP (96.00%) 下之波動度 (Volatility σ) 與假贏率 (LDW) 歸因分析、
 * 統計假說檢定 (Welch's t-test 含 Welch–Satterthwaite 自由度校正, 雙比例 Z 檢定) 與自動決策診斷。
 */

import { SlotEngine } from './SlotEngine.js';
import { MBTIPlayerAgent, MBTI_PROFILES } from './MBTIPlayerAgent.js';

// 預設實驗範本設定
export const AB_EXPERIMENT_PRESETS = {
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

export class ABTestingEngine {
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
