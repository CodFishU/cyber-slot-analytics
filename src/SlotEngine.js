/**
 * SlotEngine.js - 核心老虎機數學與算號引擎
 * 支援 5 Reels x 3 Rows, 20 Paylines, Wild 代替, 賠率分佈與 Gamble 雙倍機制.
 */

export const SYMBOLS = {
    WILD:   { id: 'WILD',   name: 'Wild 萬能', icon: '🃏', weight: 4,  payout: [0, 0, 50, 200, 1000] },
    SEVEN:  { id: 'SEVEN',  name: '777 幸運星', icon: '7️⃣', weight: 8,  payout: [0, 0, 30, 100, 500] },
    DIAMOND:{ id: 'DIAMOND',name: '鑽石',     icon: '💎', weight: 12, payout: [0, 0, 20, 80, 300] },
    BELL:   { id: 'BELL',   name: '金鈴鐺',   icon: '🔔', weight: 16, payout: [0, 0, 15, 50, 150] },
    CHERRY: { id: 'CHERRY', name: '櫻桃',     icon: '🍒', weight: 20, payout: [0, 0, 10, 30, 100] },
    LEMON:  { id: 'LEMON',  name: '檸檬',     icon: '🍋', weight: 20, payout: [0, 0, 5, 20, 50] },
    ORANGE: { id: 'ORANGE', name: '橘子',     icon: '🍊', weight: 20, payout: [0, 0, 5, 15, 40] }
};

// 符號權重數組（用於加權隨機抽樣）
const SYMBOL_POOL = [];
Object.values(SYMBOLS).forEach(symbol => {
    for (let i = 0; i < symbol.weight; i++) {
        SYMBOL_POOL.push(symbol.id);
    }
});

// 20 條中獎線定義 (每條包含 5 個 Reals 的 Row 索引: 0=Top, 1=Middle, 2=Bottom)
export const PAYLINES = [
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

export class SlotEngine {
    constructor(initialBalance = 1000) {
        this.balance = initialBalance;
        this.betPerLine = 1;
        this.lineCount = 20;
    }

    /**
     * 隨機生成一個 5x3 的盤面矩陣
     */
    generateMatrix() {
        const matrix = [];
        for (let reel = 0; reel < 5; reel++) {
            const column = [];
            for (let row = 0; row < 3; row++) {
                const randomSymbolId = SYMBOL_POOL[Math.floor(Math.random() * SYMBOL_POOL.length)];
                column.push(randomSymbolId);
            }
            matrix.push(column);
        }
        return matrix;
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

        // 生成盤面
        const matrix = this.generateMatrix();

        // 評估中獎線
        const winningLines = [];
        let totalWin = 0;

        PAYLINES.forEach((line, lineIndex) => {
            const lineSymbols = line.map((rowIdx, reelIdx) => matrix[reelIdx][rowIdx]);
            const matchResult = this.evaluateLine(lineSymbols);

            if (matchResult.matchCount >= 3) {
                const symbolObj = SYMBOLS[matchResult.symbolId];
                const linePayoutMultiplier = symbolObj.payout[matchResult.matchCount - 1];
                const lineWinAmount = linePayoutMultiplier * this.betPerLine;

                totalWin += lineWinAmount;

                // 精準紀錄連線成功的座標位置 (前 matchCount 個)
                const matchingCoords = line.slice(0, matchResult.matchCount);

                winningLines.push({
                    lineIndex,
                    lineCoords: line,
                    matchingCoords,
                    symbolId: matchResult.symbolId,
                    matchCount: matchResult.matchCount,
                    winAmount: lineWinAmount
                });
            }
        });

        // 增加贏得的派彩金額
        this.balance += totalWin;

        return {
            matrix,
            totalBet,
            totalWin,
            winningLines,
            netChange: totalWin - totalBet,
            currentBalance: this.balance
        };
    }

    /**
     * 評估單條中獎線從左至右的連線個數 (含 Wild 代替邏輯)
     */
    evaluateLine(symbols) {
        let firstNonWild = symbols.find(s => s !== 'WILD') || 'WILD';
        let matchCount = 0;

        for (let i = 0; i < symbols.length; i++) {
            const s = symbols[i];
            if (s === firstNonWild || s === 'WILD') {
                matchCount++;
            } else {
                break; // 連線中斷
            }
        }

        return {
            symbolId: firstNonWild,
            matchCount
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
            const addedWin = currentWinAmount; // 額外再贏得一次派彩金額
            this.balance += addedWin;
            return {
                success: true,
                newWinAmount: currentWinAmount * 2,
                cardDisplay,
                actualColor,
                currentBalance: this.balance
            };
        } else {
            this.balance -= currentWinAmount; // 輸掉剛才贏得的金額
            return {
                success: false,
                newWinAmount: 0,
                cardDisplay,
                actualColor,
                currentBalance: this.balance
            };
        }
    }
}
