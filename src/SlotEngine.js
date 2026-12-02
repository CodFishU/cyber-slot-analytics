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

export const SYMBOLS = {
    WILD:    { id: 'WILD',    name: 'Wild 萬能', icon: '🃏', weight: 4,  payout: [0, 0, 50, 200, 1000] },
    SEVEN:   { id: 'SEVEN',   name: '777 幸運星', icon: '7️⃣', weight: 8,  payout: [0, 0, 30, 100, 500] },
    DIAMOND: { id: 'DIAMOND', name: '鑽石',     icon: '💎', weight: 12, payout: [0, 0, 20, 80, 300] },
    BELL:    { id: 'BELL',    name: '金鈴鐺',   icon: '🔔', weight: 16, payout: [0, 0, 15, 50, 150] },
    CHERRY:  { id: 'CHERRY',  name: '櫻桃',     icon: '🍒', weight: 20, payout: [0, 0, 10, 30, 100] },
    LEMON:   { id: 'LEMON',   name: '檸檬',     icon: '🍋', weight: 20, payout: [0, 0, 5, 20, 50] },
    ORANGE:  { id: 'ORANGE',  name: '橘子',     icon: '🍊', weight: 20, payout: [0, 0, 5, 19, 40] }
};

export const SYMBOL_KEYS = ['WILD', 'SEVEN', 'DIAMOND', 'BELL', 'CHERRY', 'LEMON', 'ORANGE'];

/**
 * 雙數值模型定義 (Equal-RTP 96.00% PAR Sheet Configurations)
 * 兩組模型的理論期望值 (Theoretical RTP) 嚴格鎖定於 96.00% (House Edge = 4.00%)，
 * 消除 A/B 測試中的 RTP 干擾變數 (Confounding Variable)，純粹比較波動度 (σ) 與獎項結構對玩家行為的影響。
 */
export const MATH_MODELS = {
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

// 快取已計算過的 PAR Sheet 結果
const PAR_SHEET_CACHE = {};

export class SlotEngine {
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
