// NeuroVitals™ - Main Application Script
// ==========================================
// CONFIG: Update API_BASE_URL to your backend endpoint
// ==========================================
const API_BASE_URL = 'http://192.168.100.123:8000';

const video = document.getElementById('video-stream');
const waveformCanvas = document.getElementById('waveform-canvas');
const startBtn = document.getElementById('start-analysis-btn');
const overlay = document.getElementById('video-container');
const recordingInfo = document.getElementById('recording-info');
const timerText = document.getElementById('countdown-timer');
const loader = document.getElementById('loader-overlay');
const moodDot = document.getElementById('mood-dot');
const faceHint = document.getElementById('face-status-hint');
const notificationCenter = document.getElementById('notification-center');

let hrvChart = null, hrChart = null, bpChart = null, respChart = null, stressChart = null, spo2Chart = null;

const getCtx = (id) => {
    const el = document.getElementById(id);
    return el ? el.getContext('2d') : null;
};

const hrvTrendCtx = getCtx('hrv-trend-chart');
const hrCtx = getCtx('chart-hr');
const bpCtx = getCtx('chart-bp');
const respCtx = getCtx('chart-resp');
const stressCtx = getCtx('chart-stress');
const spo2Ctx = getCtx('chart-spo2');

let mediaRecorder;
let recordedChunks = [];
let stream;
let animationFrame;
let scanStartTime;

// Demographic Profiling
let detectionInterval;
let detectionSamples = [];
const MAX_SAMPLES = 2;

// -------------------------------------------
// NOTIFICATIONS
// -------------------------------------------
function notify(title, message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'error' ? '⚡' : (type === 'success' ? '✓' : 'ℹ');
    toast.innerHTML = `
        <div class="toast-icon">${icon}</div>
        <div class="toast-content">
            <span class="toast-title">${title}</span>
            <div>${message}</div>
        </div>
    `;
    notificationCenter.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 100);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 400);
    }, 5000);
}

// -------------------------------------------
// ANIMATION HELPERS
// -------------------------------------------
function animateValue(id, start, end, duration, decimals = 0) {
    const obj = document.getElementById(id);
    if (!obj) return;
    const range = end - start;
    let current = start;
    const timer = setInterval(() => {
        current += (range / (duration / 16));
        if ((range > 0 && current >= end) || (range < 0 && current <= end)) {
            obj.innerText = decimals === 0 ? Math.round(end) : end.toFixed(decimals);
            clearInterval(timer);
        } else {
            obj.innerText = decimals === 0 ? Math.round(current) : current.toFixed(decimals);
        }
    }, 16);
}

// -------------------------------------------
// AUTO-DETECT DEMOGRAPHICS
// -------------------------------------------
async function autoDetectDemographics() {
    if (!stream || !video.videoWidth) return;

    const badge = document.getElementById('identity-badge');
    if (badge && badge.classList.contains('finalized')) {
        if (detectionInterval) clearInterval(detectionInterval);
        return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(-1, 1);
    ctx.drawImage(video, -canvas.width, 0, canvas.width, canvas.height);
    ctx.restore();

    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    const formData = new FormData();
    formData.append('file', blob, 'frame.jpg');

    try {
        const response = await fetch(`${API_BASE_URL}/detect_gender`, {
            method: 'POST',
            body: formData
        });
        const data = await response.json();

        if (data.success) {
            detectionSamples.push(data);
            if (badge) {
                badge.style.display = 'block';
                document.getElementById('badge-gender').innerText = "Calibrating...";
            }

            if (detectionSamples.length >= MAX_SAMPLES) {
                const genders = detectionSamples.map(s => s.gender);
                const finalGender = genders.sort((a, b) =>
                    genders.filter(v => v === a).length - genders.filter(v => v === b).length
                ).pop();

                const ages = detectionSamples.map(s => s.age).filter(a => a !== null);
                const finalAge = ages.length > 0 ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 25;

                const genderSelect = document.getElementById('patient-gender');
                if (genderSelect) genderSelect.value = finalGender;
                const ageSelect = document.getElementById('patient-age');
                if (ageSelect) ageSelect.value = finalAge;

                const badgeGender = document.getElementById('badge-gender');
                const badgeAge = document.getElementById('badge-age');
                const badgeIcon = document.getElementById('badge-gender-icon');

                if (badge && badgeGender) {
                    badgeGender.innerText = finalGender.charAt(0).toUpperCase() + finalGender.slice(1);
                    if (badgeAge) badgeAge.innerText = finalAge;
                    badgeIcon.innerText = finalGender === 'male' ? '👨' : '👩';
                    badge.classList.add('finalized');
                    badge.style.borderColor = 'var(--success)';
                }

                notify("Demographics Finalized", `Clinical biomarkers synced for ${finalGender}, Age ${finalAge}`, "success");
                if (detectionInterval) clearInterval(detectionInterval);
            }
        }
    } catch (err) {
        console.warn("[NeuroVitals] [AUTO-DETECT] Gender fetch failed:", err);
    }
}

// -------------------------------------------
// CAMERA SETUP
// -------------------------------------------
async function setupCamera() {
    try {
        const mimeTypes = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
        window.mimeType = mimeTypes.find(t => MediaRecorder.isTypeSupported(t)) || '';

        stream = await navigator.mediaDevices.getUserMedia({
            video: { width: 1280, height: 720, frameRate: 30 },
            audio: false
        });
        video.srcObject = stream;

        detectionSamples = [];
        if (detectionInterval) clearInterval(detectionInterval);
        detectionInterval = setInterval(autoDetectDemographics, 3000);

        startBtn.disabled = false;
        notify("System Ready", "Camera stream established. Initialize scan to begin.", "success");
    } catch (err) {
        console.error("Camera Error:", err);
        notify("Hardware Error", "Camera access denied. Check browser permissions.", "error");
    }
}

setupCamera();

// -------------------------------------------
// ANALYSIS FLOW
// -------------------------------------------
startBtn.onclick = () => {
    if (!stream) {
        alert("Camera stream not ready. Please refresh or check permissions.");
        return;
    }

    recordedChunks = [];
    startBtn.disabled = true;
    recordingInfo.style.display = 'flex';
    overlay.classList.add('scanning');
    faceHint.style.display = 'none';
    notify("Signal Acquisition", "Please remain still and maintain a neutral expression.", "info");

    scanStartTime = Date.now();
    drawWaveform();

    try {
        mediaRecorder = new MediaRecorder(stream, { mimeType });
    } catch (e) {
        mediaRecorder = new MediaRecorder(stream);
    }

    mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = processAnalysis;

    let countdown = 15;
    timerText.innerText = `ACQUIRING SIGNAL: ${countdown}s`;
    const clock = setInterval(() => {
        countdown--;
        timerText.innerText = `ACQUIRING SIGNAL: ${countdown}s`;
        if (countdown <= 0) {
            clearInterval(clock);
            mediaRecorder.stop();
        }
    }, 1000);

    mediaRecorder.start(1000);
};

// -------------------------------------------
// WAVEFORM ANIMATION
// -------------------------------------------
function drawWaveform() {
    if (!recordingInfo.style.display || recordingInfo.style.display === 'none') {
        cancelAnimationFrame(animationFrame);
        return;
    }
    const ctx = waveformCanvas.getContext('2d');
    const w = waveformCanvas.width = waveformCanvas.offsetWidth;
    const h = waveformCanvas.height = waveformCanvas.offsetHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.beginPath();
    ctx.strokeStyle = '#00f2fe';
    ctx.lineWidth = 2;
    const time = (Date.now() - scanStartTime) / 1000;
    for (let x = 0; x < w; x++) {
        const y = h / 2 + Math.sin(x * 0.05 + time * 10) * 15 * Math.sin(x * 0.01 + time * 2);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    }
    ctx.stroke();
    animationFrame = requestAnimationFrame(drawWaveform);
}

// -------------------------------------------
// PROCESS ANALYSIS
// -------------------------------------------
async function processAnalysis() {
    try {
        recordingInfo.style.display = 'none';
        overlay.classList.remove('scanning');
        loader.style.display = 'flex';
        document.querySelectorAll('.glass-card').forEach(card => card.classList.add('shimmer'));

        const blob = new Blob(recordedChunks, { type: window.mimeType || 'video/webm' });

        if (blob.size < 10000) {
            notify("Acquisition Warning", "Signal too brief for clinical analysis. Please try again.", "error");
            return;
        }

        const formData = new FormData();
        formData.append('file', blob, 'neuro_acquisition.webm');
        formData.append('age', document.getElementById('patient-age')?.value || '25');
        formData.append('gender', document.getElementById('patient-gender')?.value || 'auto');

        const response = await fetch(`${API_BASE_URL}/analyze`, {
            method: 'POST',
            body: formData
        });

        const data = await response.json();

        if (!response.ok) {
            if (data.detail && data.detail.includes("No face detected")) {
                faceHint.style.display = 'block';
                notify("Analysis Warning", "Face tracking lost. Please review the clinical hints.", "error");
            } else {
                throw new Error(data.detail || "Clinical analysis engine failure (500)");
            }
        } else {
            renderDashboard(data);
            notify("Analysis Complete", "Clinical biomarkers extracted successfully.", "success");
        }
    } catch (err) {
        console.error("[NeuroVitals] [CRITICAL] Analysis Flow Failed:", err);
        notify("Clinical System Error", err.message, "error");
    } finally {
        loader.style.display = 'none';
        startBtn.disabled = false;
        document.querySelectorAll('.glass-card').forEach(card => card.classList.remove('shimmer'));
    }
}

// -------------------------------------------
// RENDER DASHBOARD
// -------------------------------------------
function renderDashboard(data) {
    const riskBadge = document.getElementById('risk-badge');
    document.getElementById('risk-score-text').innerText = (data.ConfidenceScore * 10).toFixed(1) + "/10";
    riskBadge.innerText = data.MentalHealthRiskClass.toUpperCase();

    if (data.MentalHealthRiskClass === "Low") {
        riskBadge.style.background = 'var(--success)';
    } else if (data.MentalHealthRiskClass === "Moderate") {
        riskBadge.style.background = '#fbcc00';
    } else {
        riskBadge.style.background = 'var(--accent)';
        riskBadge.style.color = '#fff';
    }

    // Bayesian Posteriors
    if (data.BayesianPosteriors) {
        const probHtml = Object.entries(data.BayesianPosteriors).map(([key, val], idx) => `
            <div style="animation: fadeInUp 0.5s ease forwards ${idx * 0.1}s; opacity: 0; transform: translateY(10px); margin-bottom: 0.75rem;">
                <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.8rem;">
                    <span>${key.toUpperCase()}</span>
                    <span style="font-weight: 700; color: var(--primary)">${(val * 100).toFixed(1)}%</span>
                </div>
                <div style="height: 4px; background: rgba(255,255,255,0.05); border-radius: 2px; margin-top: 4px;">
                    <div style="height: 100%; background: var(--primary); width: ${val * 100}%; border-radius: 2px; transition: width 1s ease 0.5s;"></div>
                </div>
            </div>
        `).join('');
        document.getElementById('probs-container').innerHTML = probHtml;
    }

    // Clinical Evidence (SHAP)
    const ex = data.Explainability;
    const feats = data.ClinicalFeatures;
    if (ex && feats) {
        const updateEvidence = (id, score, valText) => {
            const bar = document.getElementById(`bar-${id}`);
            const label = document.getElementById(`val-${id}`);
            if (bar && label) {
                bar.style.width = `${Math.min(Math.max(score * 100, 5), 100)}%`;
                label.innerText = valText;
            }
        };
        updateEvidence('rmssd', ex.Low_HRV, feats.rmssd ? feats.rmssd.toFixed(4) : "0.0000");
        updateEvidence('spectral', ex.High_Entropy, feats.spectral_entropy ? feats.spectral_entropy.toFixed(3) : "0.000");
        updateEvidence('sqi', data.SignalQualityIndex, (data.SignalQualityIndex * 100).toFixed(0) + "%");
    }

    // Vitals
    if (feats) {
        animateValue('stat-hr', 0, feats.heart_rate_bpm || 0, 1000, 0);
        animateValue('stat-bal', 0, feats.lf_hf_ratio || 0, 1000, 2);
        document.getElementById('stat-bp').innerText = `${Math.round(feats.blood_pressure_sys || 120)}/${Math.round(feats.blood_pressure_dia || 80)}`;
        animateValue('stat-spo2', 0, feats.spo2 || 98.0, 1000, 1);
        animateValue('stat-hrv', 0, (feats.rmssd * 1000) || 0, 1000, 1);

        // Hemodynamics
        animateValue('val-map', 0, feats.mean_arterial_pressure || 0, 1000, 1);
        animateValue('val-pp', 0, feats.pulse_pressure || 0, 1000, 1);
        animateValue('val-workload', 0, feats.cardiac_workload || 0, 1000, 1);

        const updateRiskBadge = (id, score, thresholds = [0.3, 0.7]) => {
            const el = document.getElementById(id);
            if (!el) return;
            el.innerText = score < thresholds[0] ? "LOW" : (score < thresholds[1] ? "MODERATE" : "HIGH");
            el.className = `risk-badge ${score < thresholds[0] ? 'risk-low' : (score < thresholds[1] ? 'risk-med' : 'risk-high')}`;
        };

        updateRiskBadge('risk-ascvd', feats.ascvd_risk === 'High' ? 0.8 : (feats.ascvd_risk === 'Moderate' ? 0.5 : 0.2));
        updateRiskBadge('risk-bp', feats.high_bp_risk || 0);
        animateValue('val-rr', 0, feats.breathing_rate || 0, 1000, 1);
        animateValue('val-prq', 0, feats.pulse_respiration_quotient || 0, 1000, 2);
        animateValue('val-hb', 0, feats.hemoglobin_estimated || 0, 1000, 1);
        animateValue('val-hba1c', 0, feats.hba1c_estimated || 0, 1000, 2);
        updateRiskBadge('risk-glucose', feats.glucose_risk || 0);
        updateRiskBadge('risk-chol', feats.cholesterol_risk || 0);
        updateRiskBadge('risk-anemia', feats.anemia_risk || 0);
        animateValue('val-heartage', 0, feats.heart_age || 25, 1000, 0);
        animateValue('val-wellness', 0, (feats.wellness_score || 0) * 100, 1000, 1);
        updateRiskBadge('risk-fall', feats.fall_risk || 0);

        const activityEl = document.getElementById('stat-activity');
        if (activityEl) {
            activityEl.innerText = feats.activity_index > 0.6 ? "HIGH" : (feats.activity_index > 0.3 ? "LOW" : "SEDENTARY");
            activityEl.className = `risk-badge ${feats.activity_index > 0.6 ? 'risk-low' : 'risk-high'}`;
        }
    }

    // Patient Insights
    const summary = document.getElementById('patient-summary-text');
    if (summary) {
        if (data.MentalHealthRiskClass === "Low") {
            summary.innerText = "Current biomarkers indicate a stable autonomic state. High physiological resilience detected.";
        } else if (data.MentalHealthRiskClass === "Moderate") {
            summary.innerText = "Subtle deviations in autonomic stability. Mindful breathing recommended.";
        } else {
            summary.innerText = "Significant physiological strain detected. Specialized clinical assessment recommended.";
        }
    }

    if (feats) {
        if (document.getElementById('val-resilience'))
            document.getElementById('val-resilience').innerText = ((1.0 - (feats.stress_reactivity || 0)) * 100).toFixed(0) + "%";
        if (document.getElementById('val-recovery'))
            document.getElementById('val-recovery').innerText = ((feats.rmssd || 0) * 500).toFixed(0) + "ms";
    }

    // Full Clinical Report
    const reportContainer = document.getElementById('full-report-container');
    if (reportContainer && feats) {
        reportContainer.innerHTML = Object.entries(feats)
            .filter(([_, v]) => typeof v === 'number')
            .map(([key, val]) => `
                <div style="background: rgba(255,255,255,0.02); padding: 0.75rem; border-radius: 12px; border: 1px solid var(--card-border);">
                    <div style="font-size: 0.6rem; font-weight: 700; color: var(--text-dim); text-transform: uppercase;">${key.replace(/_/g, ' ')}</div>
                    <div style="font-size: 1rem; font-weight: 800; color: var(--primary); margin-top: 0.25rem;">${val.toFixed(2)}</div>
                </div>
            `).join('');
    }

    // Clinical Charts
    if (data.ClinicalTrends) {
        const trends = data.ClinicalTrends;
        if (hrChart) hrChart.destroy();
        if (hrCtx) hrChart = new Chart(hrCtx, createChartConfig('Heart Rate', trends.heart_rate, '#00f2fe', 'bpm'));

        if (bpChart) bpChart.destroy();
        if (bpCtx) bpChart = new Chart(bpCtx, {
            type: 'line',
            data: {
                labels: (trends.blood_pressure_sys || []).map((_, i) => i + 1),
                datasets: [
                    { label: 'Systolic', data: trends.blood_pressure_sys, borderColor: '#ff4d4d', tension: 0.4, borderWidth: 2, pointRadius: 0 },
                    { label: 'Diastolic', data: trends.blood_pressure_dia, borderColor: '#ffcc00', tension: 0.4, borderWidth: 2, pointRadius: 0 }
                ]
            },
            options: chartBaseOptions
        });

        if (respChart) respChart.destroy();
        if (respCtx) respChart = new Chart(respCtx, createChartConfig('Breathing', trends.breathing_signal, '#00ff88', 'wave'));

        if (stressChart) stressChart.destroy();
        if (stressCtx) stressChart = new Chart(stressCtx, createChartConfig('Stress', trends.stress_index, '#ff007a', 'index'));

        if (spo2Chart) spo2Chart.destroy();
        if (spo2Ctx) spo2Chart = new Chart(spo2Ctx, createChartConfig('SpO2', trends.spo2, '#4facfe', '%'));

        if (hrvChart) hrvChart.destroy();
        if (hrvTrendCtx && feats && feats.hrv_raw && feats.hrv_raw.successive_diffs) {
            const diffs = feats.hrv_raw.successive_diffs.map(d => Math.abs(d) * 1000);
            hrvChart = new Chart(hrvTrendCtx, createChartConfig('HRV Diffs', diffs, '#00f2fe', 'ms'));
        }
    }
}

// -------------------------------------------
// CHART HELPERS
// -------------------------------------------
const chartBaseOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false }, tooltip: { mode: 'index', intersect: false } },
    scales: {
        x: { display: false, grid: { display: false } },
        y: { display: true, grid: { color: 'rgba(255, 255, 255, 0.05)' } }
    }
};

function createChartConfig(label, data, color, unit) {
    return {
        type: 'line',
        data: {
            labels: (data || []).map((_, i) => i + 1),
            datasets: [{
                label: label,
                data: data || [],
                borderColor: color,
                backgroundColor: color + '19',
                borderWidth: 2,
                pointRadius: 0,
                tension: 0.4,
                fill: true
            }]
        },
        options: chartBaseOptions
    };
}
