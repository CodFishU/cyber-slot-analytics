/**
 * ABChartRenderer.js - A/B 測試數據圖表 Canvas 渲染引擎
 * 支援純 Vanilla JS + Canvas 繪製 High-DPI 賽博極客風格折線圖與條形圖。
 */

export class ABChartRenderer {
    /**
     * 初始化 Canvas 並處理 High-DPI (Retina) 縮放機制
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
     * 繪製 A/B 兩組平均本金走勢圖 (Cumulative Balance Trajectory Line Chart)
     */
    static renderLineChart(canvas, trajectoryA, trajectoryB, nameA = 'Variant A', nameB = 'Variant B') {
        if (!canvas) return;

        const { ctx, width, height } = this.setupCanvas(canvas);
        ctx.clearRect(0, 0, width, height);

        const padding = { top: 40, right: 30, bottom: 40, left: 60 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        // 計算 Y 軸數值範圍
        const allVals = [...(trajectoryA || []), ...(trajectoryB || [])];
        if (allVals.length === 0) return;

        let minVal = Math.min(...allVals);
        let maxVal = Math.max(...allVals);

        if (minVal === maxVal) {
            minVal -= 100;
            maxVal += 100;
        }

        // 添加 10% 上下 padding 邊界
        const valRange = maxVal - minVal;
        minVal = Math.max(0, minVal - valRange * 0.1);
        maxVal = maxVal + valRange * 0.1;

        const maxPoints = Math.max(trajectoryA.length, trajectoryB.length);

        // 繪製背景網格與 Y 軸刻度
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;
        ctx.fillStyle = '#a0aec0';
        ctx.font = '11px "Fira Code", monospace';

        const yTicks = 5;
        for (let i = 0; i <= yTicks; i++) {
            const yRatio = i / yTicks;
            const yPos = padding.top + chartH * (1 - yRatio);
            const val = minVal + (maxVal - minVal) * yRatio;

            ctx.beginPath();
            ctx.moveTo(padding.left, yPos);
            ctx.lineTo(width - padding.right, yPos);
            ctx.stroke();

            ctx.textAlign = 'right';
            ctx.fillText(`$${Math.round(val)}`, padding.left - 8, yPos + 4);
        }

        // 繪製 X 軸刻度 (Spins)
        const xTicks = 6;
        for (let i = 0; i <= xTicks; i++) {
            const xRatio = i / xTicks;
            const xPos = padding.left + chartW * xRatio;
            const spinVal = Math.round((maxPoints - 1) * xRatio);

            ctx.beginPath();
            ctx.moveTo(xPos, padding.top);
            ctx.lineTo(xPos, height - padding.bottom);
            ctx.stroke();

            ctx.textAlign = 'center';
            ctx.fillText(`#${spinVal}`, xPos, height - padding.bottom + 18);
        }

        // 輔助點位轉換
        const getPoint = (idx, val) => {
            const x = padding.left + (idx / (maxPoints - 1)) * chartW;
            const y = padding.top + chartH * (1 - (val - minVal) / (maxVal - minVal));
            return { x, y };
        };

        // 繪製折線與陰影填滿函數
        const drawTrajectoryLine = (data, strokeColor, fillColor) => {
            if (!data || data.length === 0) return;

            // 繪製區域漸層陰影
            const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
            gradient.addColorStop(0, fillColor);
            gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');

            ctx.beginPath();
            const firstPt = getPoint(0, data[0]);
            ctx.moveTo(firstPt.x, firstPt.y);

            for (let i = 1; i < data.length; i++) {
                const pt = getPoint(i, data[i]);
                ctx.lineTo(pt.x, pt.y);
            }

            ctx.lineTo(padding.left + chartW, padding.top + chartH);
            ctx.lineTo(padding.left, padding.top + chartH);
            ctx.closePath();

            ctx.fillStyle = gradient;
            ctx.fill();

            // 繪製主要線條
            ctx.beginPath();
            ctx.moveTo(firstPt.x, firstPt.y);
            for (let i = 1; i < data.length; i++) {
                const pt = getPoint(i, data[i]);
                ctx.lineTo(pt.x, pt.y);
            }

            ctx.strokeStyle = strokeColor;
            ctx.lineWidth = 2.5;
            ctx.shadowColor = strokeColor;
            ctx.shadowBlur = 8;
            ctx.stroke();
            ctx.shadowBlur = 0; // 重置光暈
        };

        // 渲染 A 組 (青藍) 與 B 組 (霓虹粉)
        drawTrajectoryLine(trajectoryA, '#00f3ff', 'rgba(0, 243, 255, 0.15)');
        drawTrajectoryLine(trajectoryB, '#ff0055', 'rgba(255, 0, 85, 0.15)');

        // 繪製頂部圖例 (Legend)
        const legendY = 20;
        
        // Legend A
        ctx.fillStyle = '#00f3ff';
        ctx.fillRect(padding.left, legendY - 8, 14, 8);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 12px "Noto Sans TC", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(nameA, padding.left + 20, legendY);

        // Legend B
        ctx.fillStyle = '#ff0055';
        ctx.fillRect(padding.left + 180, legendY - 8, 14, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fillText(nameB, padding.left + 200, legendY);
    }

    /**
     * 繪製 A/B 指標對比條形圖 (Bar Chart)
     */
    static renderBarChart(canvas, metricsData) {
        if (!canvas || !metricsData) return;

        const { ctx, width, height } = this.setupCanvas(canvas);
        ctx.clearRect(0, 0, width, height);

        const padding = { top: 40, right: 30, bottom: 40, left: 50 };
        const chartW = width - padding.left - padding.right;
        const chartH = height - padding.top - padding.bottom;

        // metricsData: [ { label: 'RTP %', valA: 96.2, valB: 98.4 }, ... ]
        const categories = metricsData.map(m => m.label);
        const groupCount = categories.length;
        if (groupCount === 0) return;

        const groupWidth = chartW / groupCount;
        const barWidth = Math.min(24, groupWidth * 0.3);

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.lineWidth = 1;

        // X 軸基準線
        ctx.beginPath();
        ctx.moveTo(padding.left, height - padding.bottom);
        ctx.lineTo(width - padding.right, height - padding.bottom);
        ctx.stroke();

        metricsData.forEach((m, idx) => {
            const groupCenterX = padding.left + idx * groupWidth + groupWidth / 2;
            const barAX = groupCenterX - barWidth - 4;
            const barBX = groupCenterX + 4;

            const maxMetricVal = Math.max(Math.abs(m.valA), Math.abs(m.valB), 10);
            const hA = Math.min(chartH - 20, (Math.abs(m.valA) / (maxMetricVal * 1.2)) * chartH);
            const hB = Math.min(chartH - 20, (Math.abs(m.valB) / (maxMetricVal * 1.2)) * chartH);

            const yA = height - padding.bottom - hA;
            const yB = height - padding.bottom - hB;

            // 繪製 Bar A (Cyan)
            ctx.fillStyle = '#00f3ff';
            ctx.fillRect(barAX, yA, barWidth, hA);
            ctx.fillStyle = '#ffffff';
            ctx.font = '10px "Fira Code", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`${m.valA}${m.unit || ''}`, barAX + barWidth / 2, yA - 4);

            // 繪製 Bar B (Pink)
            ctx.fillStyle = '#ff0055';
            ctx.fillRect(barBX, yB, barWidth, hB);
            ctx.fillStyle = '#ffffff';
            ctx.fillText(`${m.valB}${m.unit || ''}`, barBX + barWidth / 2, yB - 4);

            // X 軸標籤
            ctx.fillStyle = '#a0aec0';
            ctx.font = '11px "Noto Sans TC", sans-serif';
            ctx.fillText(m.label, groupCenterX, height - padding.bottom + 18);
        });
    }
}
