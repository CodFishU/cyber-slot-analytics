import { SlotEngine, SYMBOLS } from './SlotEngine.js';
import { CloudDataLakeEngine } from './CloudDataLakeEngine.js';
import { getFirebaseConfig, saveFirebaseConfig, resetFirebaseConfig, setCloudMode } from './firebaseConfig.js';
import { TelemetryLogger } from './TelemetryLogger.js';
import { SimulationEngine } from './SimulationEngine.js';
import { MBTI_PROFILES } from './MBTIPlayerAgent.js';
import { ABTestingEngine, AB_EXPERIMENT_PRESETS } from './ABTestingEngine.js';
import { ABChartRenderer } from './ABChartRenderer.js';
import { ExecutiveEngine } from './ExecutiveEngine.js';
import { ExecutiveChartRenderer } from './ExecutiveChartRenderer.js';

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


