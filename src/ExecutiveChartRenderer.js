/**
 * ExecutiveChartRenderer.js - Executive Dashboard 高階圖表 Canvas 渲染引擎
 * 支援 High-DPI (Retina) Canvas 2D 繪製 MBTI 四大人格全方位對比直方圖與全系統營收累積走勢圖。
 */

export class ExecutiveChartRenderer {
    /**
     * 初始化 Canvas 並處理 High-DPI 縮放機制
     */
    static setupCanvas(canvas) {
        if (!canvas) return null;
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();

        const width = rect.width || canvas.clientWidth || 400;
        const height = rect.height || canvas.clientHeight || 260;

        canvas.width = width * dpr;
        canvas.height = height * dpr;

        const ctx = canvas.getContext('2d');
        ctx.scale(dpr, dpr);

        return { ctx, width, height };
    }

    /**
     * 繪製 4 大 MBTI 人格全方位統計圖 (1x3 Subplots Layout, 參考 Seaborn 統計視覺化)
     * 支援 Layered Dot Plot (相同半徑 dot plot + 歷史灰點背景雲 + 前景霓虹發光焦點)
     * Subplot 1: 莊家淨收益率 % (House Net Margin % 分佈與中位數)
     * Subplot 2: 玩家籌碼清盤率 % (Player Depletion Rate, 95% CI 風控區間)
     * Subplot 3: Gamble 莊家勝率 % (House Gamble Win Rate 分佈與期望值)
     */
    static renderMBTIRadarBarChart(canvas, mbtiMatrix, viewMode = 'all') {
        const setup = this.setupCanvas(canvas);
        if (!setup) return;
        const { ctx, width, height } = setup;

        ctx.clearRect(0, 0, width, height);

        const hasData = mbtiMatrix && mbtiMatrix.some(m => (m.sampleCount && m.sampleCount > 0) || m.latestRun);
        if (!hasData) {
            ctx.fillStyle = '#8a99ad';
            ctx.font = '14px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('📊 尚無 MBTI 模擬數據（數據池已清空）。請執行「⚡ 執行一鍵全系統基準測試」或「🤖 MBTI 模擬」。', width / 2, height / 2);
            return;
        }

        // 定義 Seaborn 風格專屬調色盤 (ESTP: #FF1744, ISTJ: #00E5FF, ENFP: #00E676, INTJ: #D500F9)
        const palette = {
            ESTP: { color: '#FF1744', name: 'ESTP 激進', glow: 'rgba(255, 23, 68, 0.6)' },
            ISTJ: { color: '#00E5FF', name: 'ISTJ 嚴謹', glow: 'rgba(0, 229, 255, 0.6)' },
            ENFP: { color: '#00E676', name: 'ENFP 隨性', glow: 'rgba(0, 230, 118, 0.6)' },
            INTJ: { color: '#D500F9', name: 'INTJ 理性', glow: 'rgba(213, 0, 249, 0.6)' }
        };

        const botKeys = ['ESTP', 'ISTJ', 'ENFP', 'INTJ'];
        const dotRadius = 3.5; // 固定相同半徑，遵循視覺編碼單一原則

        // Layout: 1x3 獨立子圖佈局
        const outerPadding = { top: 40, right: 20, bottom: 45, left: 45 };
        const gap = 35;
        const totalW = width - outerPadding.left - outerPadding.right;
        const subplotW = Math.max(100, (totalW - gap * 2) / 3);
        const subplotH = height - outerPadding.top - outerPadding.bottom;

        const subplots = [
            { id: 'houseMargin', title: '1. 莊家淨收益率 % 分佈 (House Net Margin %)', yLabel: '莊家收益 %', minY: -100, maxY: 100, zeroLine: true },
            { id: 'bankrupt', title: '2. 玩家籌碼清盤率 % (Player Depletion Rate, 95% CI)', yLabel: '清盤率 %', minY: 0, maxY: 100, refLine: 50 },
            { id: 'gamble', title: '3. Gamble 莊家勝率 % (House Gamble Win Rate)', yLabel: '莊家勝率 %', minY: 0, maxY: 100, refLine: 50 }
        ];

        subplots.forEach((sp, spIdx) => {
            const spLeft = outerPadding.left + spIdx * (subplotW + gap);
            const spTop = outerPadding.top;
            const spRight = spLeft + subplotW;
            const spBottom = spTop + subplotH;

            // 1. 子圖底色背景與框線
            ctx.fillStyle = 'rgba(15, 23, 42, 0.4)';
            ctx.fillRect(spLeft, spTop, subplotW, subplotH);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
            ctx.lineWidth = 1;
            ctx.strokeRect(spLeft, spTop, subplotW, subplotH);

            // 2. 子圖頂部標題
            ctx.fillStyle = '#f1f5f9';
            ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(sp.title, spLeft + subplotW / 2, spTop - 12);

            // 3. Y 軸刻度線與數值
            const ySteps = 4;
            ctx.font = '10px "Fira Code", monospace';
            ctx.fillStyle = '#64748b';
            for (let i = 0; i <= ySteps; i++) {
                const ratio = i / ySteps;
                const yVal = sp.minY + (sp.maxY - sp.minY) * ratio;
                const yPos = spBottom - ratio * subplotH;

                ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
                ctx.beginPath();
                ctx.moveTo(spLeft, yPos);
                ctx.lineTo(spRight, yPos);
                ctx.stroke();

                if (spIdx === 0 || i % 2 === 0) {
                    ctx.textAlign = 'right';
                    const txt = `${Math.round(yVal)}%`;
                    ctx.fillText(txt, spLeft - 6, yPos + 3);
                }
            }

            // 4. 基準水平虛線
            if (sp.zeroLine) {
                const zeroY = spBottom - ((0 - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
                ctx.setLineDash([4, 4]);
                ctx.beginPath();
                ctx.moveTo(spLeft, zeroY);
                ctx.lineTo(spRight, zeroY);
                ctx.stroke();
                ctx.setLineDash([]);
            }
            if (sp.refLine !== undefined) {
                const refY = spBottom - ((sp.refLine - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                ctx.strokeStyle = 'rgba(0, 229, 255, 0.3)';
                ctx.setLineDash([3, 3]);
                ctx.beginPath();
                ctx.moveTo(spLeft, refY);
                ctx.lineTo(spRight, refY);
                ctx.stroke();
                ctx.setLineDash([]);
            }

            // 5. 繪製 4 大 MBTI 人格數據項目
            const botStep = subplotW / botKeys.length;
            botKeys.forEach((key, bIdx) => {
                const xCenter = spLeft + bIdx * botStep + botStep / 2;
                const item = mbtiMatrix.find(m => m.mbtiType === key) || {};
                const pColor = palette[key] ? palette[key].color : '#ffffff';
                const pGlow = palette[key] ? palette[key].glow : 'rgba(255,255,255,0.2)';
                const samples = item.historicalSamples || [];

                // X 軸標籤 (人格 Key)
                ctx.fillStyle = pColor;
                ctx.font = 'bold 11px "Fira Code", monospace';
                ctx.textAlign = 'center';
                ctx.fillText(key, xCenter, spBottom + 18);

                if (sp.id === 'houseMargin') {
                    // --- Subplot 1: 莊家淨收益率 % (House Margin = - Player ROI) ---
                    const zeroY = spBottom - ((0 - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // A. 歷史大數據散點雲 (Historical Dot Cloud) - 半徑相同，低飽和淡灰
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const val = -parseFloat(s.roi || 0);
                            const valClamped = Math.max(sp.minY, Math.min(sp.maxY, val));
                            const yDot = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitter = Math.sin(sIdx * 13.37 + bIdx * 42.19) * (botStep * 0.35);

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitter, yDot, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });

                        // 歷史中位數標記線 (Median Bar)
                        const medianVal = -parseFloat(item.medianROI || item.roi || 0);
                        const yMedian = spBottom - ((Math.max(sp.minY, Math.min(sp.maxY, medianVal)) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
                        ctx.lineWidth = 1.5;
                        ctx.setLineDash([3, 3]);
                        ctx.beginPath();
                        ctx.moveTo(xCenter - 10, yMedian);
                        ctx.lineTo(xCenter + 10, yMedian);
                        ctx.stroke();
                        ctx.setLineDash([]);
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑，高飽和霓虹外發光 + 頂層渲染
                    if (viewMode === 'all' || viewMode === 'current') {
                        const latestVal = item.latestRun ? -parseFloat(item.latestRun.roi) : -parseFloat(item.roi || 0);
                        const valClamped = Math.max(sp.minY, Math.min(sp.maxY, latestVal));
                        const yPos = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                        // 霓虹發光外圈
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.fillStyle = pColor;
                        ctx.beginPath();
                        ctx.arc(xCenter, yPos, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yPos, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 數值標籤
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        const sign = latestVal >= 0 ? '+' : '';
                        ctx.fillText(`${sign}${Math.round(latestVal)}%`, xCenter, yPos < zeroY ? yPos - 8 : yPos + 14);
                    }

                } else if (sp.id === 'bankrupt') {
                    // --- Subplot 2: 玩家籌碼清盤率 PointPlot + 95% CI 風控棒 ---
                    let bankruptRate = item.bankruptRate !== undefined ? item.bankruptRate : (item.finalBalance <= 0 ? 100 : 0);
                    const bClamped = Math.max(sp.minY, Math.min(sp.maxY, bankruptRate));
                    const yPoint = spBottom - ((bClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // 95% CI 誤差垂直線 (自 Global Pool 樣本計算之確切信賴區間)
                    const ciLower = item.ci95Lower !== undefined ? item.ci95Lower : Math.max(0, bankruptRate - 12);
                    const ciUpper = item.ci95Upper !== undefined ? item.ci95Upper : Math.min(100, bankruptRate + 12);

                    const yCiTop = spBottom - ((Math.min(100, ciUpper) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                    const yCiBot = spBottom - ((Math.max(0, ciLower) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    ctx.strokeStyle = pColor;
                    ctx.lineWidth = 2;
                    ctx.beginPath();
                    ctx.moveTo(xCenter, yCiTop);
                    ctx.lineTo(xCenter, yCiBot);
                    ctx.stroke();

                    // 帽子 (Cap Size 0.1)
                    const capW = 5;
                    ctx.beginPath();
                    ctx.moveTo(xCenter - capW, yCiTop);
                    ctx.lineTo(xCenter + capW, yCiTop);
                    ctx.moveTo(xCenter - capW, yCiBot);
                    ctx.lineTo(xCenter + capW, yCiBot);
                    ctx.stroke();

                    // A. 歷史大數據散點雲 (Historical Dot Cloud)
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const depVal = s.isBankrupt ? 100 : 0;
                            const yDot = spBottom - ((depVal - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitterX = Math.sin(sIdx * 11.19 + bIdx * 37.81) * (botStep * 0.3);
                            const jitterY = Math.cos(sIdx * 7.7) * 3;

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitterX, yDot + jitterY, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑 + 霓虹發光
                    if (viewMode === 'all' || viewMode === 'current') {
                        ctx.fillStyle = pColor;
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.beginPath();
                        ctx.arc(xCenter, yPoint, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yPoint, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 數值標記
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        ctx.fillText(`${Math.round(bankruptRate)}%`, xCenter, yCiTop - 6);
                    }

                } else if (sp.id === 'gamble') {
                    // --- Subplot 3: Gamble 莊家勝率 (House Gamble Win Rate = 100 - Player Win Rate) ---
                    const playerWinRate = parseFloat(item.gambleWinRate !== undefined ? item.gambleWinRate : (item.gambleWins ? (item.gambleWins / item.gambleCount * 100) : 50));
                    const houseWinRate = 100 - playerWinRate;
                    const wClamped = Math.max(sp.minY, Math.min(sp.maxY, houseWinRate));
                    const yCenter = spBottom - ((wClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                    // 箱形圖 (Box)
                    const boxW = botStep * 0.45;
                    const boxH = 22;
                    const boxY = yCenter - boxH / 2;

                    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
                    ctx.lineWidth = 1;
                    ctx.fillRect(xCenter - boxW / 2, boxY, boxW, boxH);
                    ctx.strokeRect(xCenter - boxW / 2, boxY, boxW, boxH);

                    // 中位線 (Median Line)
                    ctx.strokeStyle = '#ffffff';
                    ctx.lineWidth = 1.5;
                    ctx.beginPath();
                    ctx.moveTo(xCenter - boxW / 2, yCenter);
                    ctx.lineTo(xCenter + boxW / 2, yCenter);
                    ctx.stroke();

                    // A. 歷史大數據散點雲 (Historical Dot Cloud)
                    if ((viewMode === 'all' || viewMode === 'history') && samples.length > 0) {
                        samples.forEach((s, sIdx) => {
                            const gRate = 100 - parseFloat(s.gambleWinRate !== undefined ? s.gambleWinRate : 50);
                            const valClamped = Math.max(sp.minY, Math.min(sp.maxY, gRate));
                            const yDot = spBottom - ((valClamped - sp.minY) / (sp.maxY - sp.minY)) * subplotH;
                            const jitter = Math.sin(sIdx * 14.83 + bIdx * 51.13) * (botStep * 0.32);

                            ctx.fillStyle = 'rgba(148, 163, 184, 0.3)';
                            ctx.beginPath();
                            ctx.arc(xCenter + jitter, yDot, dotRadius, 0, Math.PI * 2);
                            ctx.fill();
                        });
                    }

                    // B. 本次最新測試光點 (Current Run Focus) - 相同半徑 + 霓虹發光
                    if (viewMode === 'all' || viewMode === 'current') {
                        const latestGamble = item.latestRun ? (100 - parseFloat(item.latestRun.gambleWinRate || 50)) : houseWinRate;
                        const yLatest = spBottom - ((Math.max(sp.minY, Math.min(sp.maxY, latestGamble)) - sp.minY) / (sp.maxY - sp.minY)) * subplotH;

                        ctx.fillStyle = pColor;
                        ctx.shadowColor = pColor;
                        ctx.shadowBlur = 10;
                        ctx.beginPath();
                        ctx.arc(xCenter, yLatest, dotRadius, 0, Math.PI * 2);
                        ctx.fill();
                        ctx.shadowBlur = 0;

                        // 純白核心高亮
                        ctx.fillStyle = '#ffffff';
                        ctx.beginPath();
                        ctx.arc(xCenter, yLatest, 1.2, 0, Math.PI * 2);
                        ctx.fill();

                        // 均值標記菱形 (Diamond Mean Marker)
                        ctx.fillStyle = '#ffd700';
                        ctx.beginPath();
                        ctx.moveTo(xCenter, yLatest - 4);
                        ctx.lineTo(xCenter + 4, yLatest);
                        ctx.lineTo(xCenter, yLatest + 4);
                        ctx.lineTo(xCenter - 4, yLatest);
                        ctx.closePath();
                        ctx.fill();

                        // 數值標記
                        ctx.fillStyle = '#ffffff';
                        ctx.font = 'bold 10px "Fira Code", monospace';
                        ctx.fillText(`${Math.round(latestGamble)}%`, xCenter, boxY - 6);
                    }
                }
            });
        });
    }

    /**
     * 繪製全系統累積 Net GGR 與水位走勢圖 (System Revenue Stream Chart)
     */
    static renderSystemRevenueStream(canvas, telemetryLogs) {
        const setup = this.setupCanvas(canvas);
        if (!setup) return;
        const { ctx, width, height } = setup;

        ctx.clearRect(0, 0, width, height);

        // 提取 Spin 相關事件的 watermark 水位
        const spinLogs = (telemetryLogs || []).filter(l => l.eventType === 'SPIN_RESULT' || l.eventType === 'GAMBLE_DECISION');

        if (spinLogs.length === 0) {
            ctx.fillStyle = '#8a99ad';
            ctx.font = '14px "Noto Sans TC", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('尚無 Telemetry 旋轉數據。請進行「🎮 玩家試玩」或「🤖 MBTI 模擬」。', width / 2, height / 2);
            return;
        }

        const trajectory = spinLogs.map(l => l.watermark || 0);

        const padding = { top: 40, right: 30, bottom: 40, left: 60 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        let minVal = Math.min(...trajectory);
        let maxVal = Math.max(...trajectory);

        if (minVal === maxVal) {
            minVal -= 100;
            maxVal += 100;
        }

        const range = maxVal - minVal;
        minVal -= range * 0.1;
        maxVal += range * 0.1;

        // 背景網格
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#8a99ad';
        ctx.font = '11px "Fira Code", monospace';

        const yTicks = 5;
        for (let i = 0; i <= yTicks; i++) {
            const ratio = i / yTicks;
            const yPos = padding.top + chartH * (1 - ratio);
            const val = minVal + (maxVal - minVal) * ratio;

            ctx.beginPath();
            ctx.moveTo(padding.left, yPos);
            ctx.lineTo(width - padding.right, yPos);
            ctx.stroke();

            ctx.textAlign = 'right';
            const sign = val >= 0 ? '+' : '';
            ctx.fillText(`${sign}$${Math.round(val)}`, padding.left - 8, yPos + 4);
        }

        // X 軸 (Spins / Events)
        const totalPoints = trajectory.length;
        const xTicks = 5;
        for (let i = 0; i <= xTicks; i++) {
            const ratio = i / xTicks;
            const xPos = padding.left + chartW * ratio;
            const evtIdx = Math.round((totalPoints - 1) * ratio);

            ctx.beginPath();
            ctx.moveTo(xPos, padding.top);
            ctx.lineTo(xPos, height - padding.bottom);
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.fillText(`#${evtIdx + 1}`, xPos, height - padding.bottom + 18);
        }

        // $0 軸
        const zeroY = padding.top + chartH * (1 - (0 - minVal) / (maxVal - minVal));
        ctx.strokeStyle = 'rgba(255, 215, 0, 0.4)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padding.left, zeroY);
        ctx.lineTo(width - padding.right, zeroY);
        ctx.stroke();
        ctx.setLineDash([]);

        // 轉換座標點
        const getPoint = (idx, val) => {
            const x = padding.left + (idx / Math.max(1, totalPoints - 1)) * chartW;
            const y = padding.top + chartH * (1 - (val - minVal) / (maxVal - minVal));
            return { x, y };
        };

        // 漸層填滿
        const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
        gradient.addColorStop(0, 'rgba(0, 240, 255, 0.35)');
        gradient.addColorStop(1, 'rgba(0, 240, 255, 0.0)');

        ctx.beginPath();
        const startP = getPoint(0, trajectory[0]);
        ctx.moveTo(startP.x, zeroY);

        trajectory.forEach((val, i) => {
            const p = getPoint(i, val);
            ctx.lineTo(p.x, p.y);
        });

        const endP = getPoint(trajectory.length - 1, trajectory[trajectory.length - 1]);
        ctx.lineTo(endP.x, zeroY);
        ctx.closePath();
        ctx.fillStyle = gradient;
        ctx.fill();

        // 繪製主連線 (螢光青)
        ctx.beginPath();
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = 'rgba(0, 240, 255, 0.6)';
        ctx.shadowBlur = 8;

        trajectory.forEach((val, i) => {
            const p = getPoint(i, val);
            if (i === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
        ctx.shadowBlur = 0;

        // 繪製最新亮點 (Pulse Point)
        if (trajectory.length > 0) {
            const lastVal = trajectory[trajectory.length - 1];
            const lastP = getPoint(trajectory.length - 1, lastVal);

            ctx.fillStyle = '#ffd700';
            ctx.beginPath();
            ctx.arc(lastP.x, lastP.y, 5, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 11px "Fira Code", monospace';
            ctx.textAlign = 'right';
            const valSign = lastVal >= 0 ? '+' : '';
            ctx.fillText(`當前水位: ${valSign}$${lastVal}`, lastP.x - 8, lastP.y - 8);
        }
    }
}
