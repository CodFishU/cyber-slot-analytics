/**
 * SimulationEngine.js - 模擬控制引擎
 * 支援單一 Bot 實時運轉播放 (Live Simulation) 與 多 Bot 高速批次模擬 (Fast Batch Simulation)，
 * 並與 TelemetryLogger 全面整合埋點。
 */

import { SlotEngine } from './SlotEngine.js';
import { MBTIPlayerAgent, MBTI_PROFILES } from './MBTIPlayerAgent.js';

export class SimulationEngine {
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
