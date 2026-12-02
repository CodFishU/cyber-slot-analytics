/**
 * MBTIPlayerAgent.js - MBTI 玩家 AI 代理人模組 (行為經濟學與前景理論決策矩陣)
 * 定義四大典型 MBTI 人格屬性、下注策略 (Martingale 追本 / Reverse Martingale 順勢 / Kelly 2% 動態比例)、
 * 雙倍 Gamble 博弈決策 (House Money Effect) 與思考推理日誌。
 */

export const MBTI_PROFILES = {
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

export class MBTIPlayerAgent {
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
