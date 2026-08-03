import * as THREE from 'three';
import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';

const viewer = new GaussianSplats3D.Viewer({
    'sharedMemoryForWorkers': false,
    'selfRenderMode': true
});

viewer.init();

let scene, camera, renderer;
let groundUGV;
let pathSegments = [], draggableNodes = [];
let startMarker = null, endMarker = null;
let startPoint = null, endPoint = null;
let waypoints = [], manualOverrides = {};
let currentIdx = 0, progress = 0;
let uiRiskStatus, uiCalcTime;

// Calibration mode state
let calibrationMode = false;
let calibrationMeshes = [];
let calibrationOverlay = null;

// Help overlay state
let helpOverlay = null;

const traversalSpeed = 0.02;
const groundY = 0.03;
const obstacles = [
    { center: new THREE.Vector3(-0.45, 0.03, -1.15), radius: 0.95, label: 'white car' },
    { center: new THREE.Vector3(0.8, 0.03, -0.3),   radius: 0.5,  label: 'pillar right' },
    { center: new THREE.Vector3(-0.9, 0.03, 0.4),   radius: 0.45, label: 'pillar left' },
];

// Drag state
let draggedNode = null;
let isDragging = false;
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -groundY);

viewer.addSplatScene('Skoltech Robotics Art Plaza.spz', {
    'showLoadingUI': true
})
.then(() => {
    viewer.start();
    scene = viewer.scene ?? viewer.threeScene;
    camera = viewer.camera;
    renderer = viewer.renderer;

    createUI();
    buildUGV();
    setupInput();
    animateLoop();
})
.catch(err => console.error("Error:", err));

// ─── UI ──────────────────────────────────────────────────────────────────────

function createUI() {
    const ui = document.createElement('div');
    ui.style.cssText = `position:absolute;top:20px;left:20px;padding:15px;
        border-radius:8px;background:rgba(10,15,28,0.85);color:#fff;
        font-family:monospace;font-size:12px;line-height:1.6;
        border:1px solid #1f293d;pointer-events:none;z-index:999;min-width:220px;`;
    ui.innerHTML = `
        <div style="color:#00d2ff;font-weight:bold;font-size:14px;
            margin-bottom:8px;border-bottom:1px solid #1f293d;padding-bottom:4px;">
            📡 AR PATH SUPERVISOR</div>
        <div><b>World Model:</b> 3D Gaussian Splatting</div>
        <div><b>Planner:</b> APF + Spline + Human-in-the-Loop</div>
        <div id="ui-calc-time"><b>Path Compute:</b> 0.00 ms</div>
        <div id="ui-node-count"><b>Waypoints:</b> 0</div>
        <div id="ui-path-length"><b>Path Length:</b> 0.00 m</div>
        <div id="ui-seg-counts"><b>Segments:</b> — safe / — unsafe</div>
        <div id="ui-risk-score"><b>Risk Score:</b> 0%</div>
        <div id="ui-risk-status" style="margin-top:8px;padding:4px 8px;
            border-radius:4px;background:rgba(0,255,102,0.15);
            text-align:center;font-weight:bold;border:1px solid #00ff66;
            color:#00ff66;">STATUS: IDLE</div>`;
    document.body.appendChild(ui);
    uiRiskStatus = document.getElementById('ui-risk-status');
    uiCalcTime   = document.getElementById('ui-calc-time');

    const inst = document.createElement('div');
    inst.style.cssText = `position:absolute;bottom:20px;left:50%;
        transform:translateX(-50%);padding:10px 20px;border-radius:8px;
        background:rgba(10,15,28,0.85);color:#fff;font-family:monospace;
        font-size:12px;text-align:center;pointer-events:none;z-index:999;`;
    inst.innerHTML = `Click 1: START &nbsp;|&nbsp; Click 2: END &nbsp;|&nbsp;
        <span style="color:#ff8800">Drag orange nodes</span> to correct path
        &nbsp;|&nbsp; <b>R</b> Reset &nbsp;|&nbsp; <b>C</b> Calibrate &nbsp;|&nbsp; <b>H</b> Help`;
    document.body.appendChild(inst);

    // Help overlay (hidden by default)
    helpOverlay = document.createElement('div');
    helpOverlay.style.cssText = `display:none;position:absolute;top:50%;left:50%;
        transform:translate(-50%,-50%);padding:28px 36px;border-radius:12px;
        background:rgba(10,15,28,0.93);color:#fff;font-family:monospace;
        font-size:13px;line-height:2;border:1px solid #00d2ff;z-index:2000;
        min-width:340px;pointer-events:none;`;
    helpOverlay.innerHTML = `
        <div style="color:#00d2ff;font-weight:bold;font-size:15px;
            margin-bottom:10px;border-bottom:1px solid #1f293d;padding-bottom:6px;">
            ⌨️ KEYBOARD &amp; MOUSE HELP</div>
        <div><span style="color:#00ff66">Click 1</span> — Place start point (green)</div>
        <div><span style="color:#ff00ff">Click 2</span> — Place end point (magenta)</div>
        <div><span style="color:#ff8800">Drag orange nodes</span> — Correct unsafe segments</div>
        <div><span style="color:#00d2ff"><b>R</b></span> — Reset scene</div>
        <div><span style="color:#00d2ff"><b>C</b></span> — Toggle calibration mode</div>
        <div><span style="color:#00d2ff"><b>H</b></span> — Toggle this help overlay</div>
        <div style="margin-top:10px;color:#888;font-size:11px;">Press H to close</div>`;
    document.body.appendChild(helpOverlay);

    // Calibration overlay panel (hidden by default)
    calibrationOverlay = document.createElement('div');
    calibrationOverlay.style.cssText = `display:none;position:absolute;top:20px;right:20px;
        padding:14px;border-radius:8px;background:rgba(30,10,10,0.92);color:#fff;
        font-family:monospace;font-size:11px;line-height:1.8;
        border:1px solid #ff4400;z-index:1500;pointer-events:none;min-width:240px;`;
    document.body.appendChild(calibrationOverlay);
}

function updateCalibrationOverlay() {
    if (!calibrationOverlay) return;
    const lines = obstacles.map((obs, i) => {
        const c = obs.center;
        return `<div style="margin-bottom:6px;">
            <span style="color:${CALIB_COLORS[i % CALIB_COLORS.length]};font-weight:bold;">
            ● ${obs.label}</span><br>
            &nbsp; center (${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)})<br>
            &nbsp; radius ${obs.radius.toFixed(2)} m</div>`;
    }).join('');
    calibrationOverlay.innerHTML = `
        <div style="color:#ff4400;font-weight:bold;font-size:13px;
            margin-bottom:8px;border-bottom:1px solid #ff4400;padding-bottom:4px;">
            🎯 CALIBRATION MODE</div>
        ${lines}
        <div style="color:#888;font-size:10px;margin-top:6px;">Press C to exit</div>`;
}

const CALIB_COLORS = ['#ffcc00', '#00ccff', '#ff44cc'];

function showCalibrationMeshes() {
    hideCalibrationMeshes();
    obstacles.forEach((obs, i) => {
        const color = new THREE.Color(CALIB_COLORS[i % CALIB_COLORS.length]);

        // Sphere at center
        const sphere = new THREE.Mesh(
            new THREE.SphereGeometry(0.05, 16, 16),
            new THREE.MeshBasicMaterial({ color })
        );
        sphere.position.copy(obs.center);
        scene.add(sphere);
        calibrationMeshes.push(sphere);

        // Wireframe cylinder representing radius
        const cyl = new THREE.Mesh(
            new THREE.CylinderGeometry(obs.radius, obs.radius, 0.02, 32),
            new THREE.MeshBasicMaterial({ color, wireframe: true })
        );
        cyl.position.copy(obs.center);
        scene.add(cyl);
        calibrationMeshes.push(cyl);
    });
}

function hideCalibrationMeshes() {
    calibrationMeshes.forEach(m => scene.remove(m));
    calibrationMeshes = [];
}

function toggleCalibration() {
    calibrationMode = !calibrationMode;
    if (calibrationMode) {
        showCalibrationMeshes();
        updateCalibrationOverlay();
        calibrationOverlay.style.display = 'block';
    } else {
        hideCalibrationMeshes();
        calibrationOverlay.style.display = 'none';
    }
}

function toggleHelp() {
    helpOverlay.style.display = helpOverlay.style.display === 'none' ? 'block' : 'none';
}

// ─── UGV MODEL ───────────────────────────────────────────────────────────────

function buildUGV() {
    const g = new THREE.Group();
    const bodyMat  = new THREE.MeshStandardMaterial({color:0x1a1a2e,metalness:0.8,roughness:0.2});
    const wheelMat = new THREE.MeshStandardMaterial({color:0x111111,roughness:0.8});
    const trimMat  = new THREE.MeshBasicMaterial({color:0x00d2ff});

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16,0.06,0.26), bodyMat);
    body.position.y = 0.05;
    g.add(body);

    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.12,0.02,0.14), trimMat);
    lid.position.set(0,0.08,0.04);
    g.add(lid);

    const lightMat = new THREE.MeshBasicMaterial({color:0xffffff});
    [-0.05,0.05].forEach(x => {
        const l = new THREE.Mesh(new THREE.SphereGeometry(0.015,8,8), lightMat);
        l.position.set(x,0.05,0.13);
        g.add(l);
    });

    const wheelGeo = new THREE.CylinderGeometry(0.04,0.04,0.03,12);
    wheelGeo.rotateZ(Math.PI/2);
    [{x:0.095,z:0.08},{x:-0.095,z:0.08},
     {x:0.095,z:-0.08},{x:-0.095,z:-0.08}].forEach(p => {
        const w = new THREE.Mesh(wheelGeo, wheelMat);
        w.position.set(p.x,0.04,p.z);
        g.add(w);
    });

    groundUGV = g;
    groundUGV.visible = false;
    scene.add(groundUGV);
}

// ─── INPUT ───────────────────────────────────────────────────────────────────

function setupInput() {
    const canvas = renderer.domElement;

    canvas.addEventListener('mousedown', (e) => {
        setMouse(e);
        raycaster.setFromCamera(mouse, camera);
        const hits = raycaster.intersectObjects(draggableNodes);
        if (hits.length > 0) {
            draggedNode = hits[0].object;
            isDragging = true;
            canvas.style.cursor = 'grabbing';
            e.stopPropagation();
        }
    });

    canvas.addEventListener('mousemove', (e) => {
        if (!isDragging || !draggedNode) return;
        e.stopPropagation();
        setMouse(e);
        raycaster.setFromCamera(mouse, camera);
        const hit = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(floorPlane, hit)) {
            draggedNode.position.set(hit.x, groundY, hit.z);
            manualOverrides[draggedNode.userData.waypointIndex] = hit.clone();
            rebuildPath();
        }
    });

    canvas.addEventListener('mouseup', (e) => {
        if (isDragging) {
            isDragging = false;
            draggedNode = null;
            canvas.style.cursor = 'default';
            e.stopPropagation();
            return;
        }
        setMouse(e);
        raycaster.setFromCamera(mouse, camera);
        handleClick();
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
        switch (e.key.toUpperCase()) {
            case 'R': resetAll(); break;
            case 'C': toggleCalibration(); break;
            case 'H': toggleHelp(); break;
        }
    });
}

function setMouse(e) {
    mouse.x = (e.clientX / window.innerWidth)  * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
}

// ─── CLICK HANDLER ───────────────────────────────────────────────────────────

function handleClick() {
    raycaster.setFromCamera(mouse, camera);
    const hit = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(floorPlane, hit)) return;

    const markerGeo = new THREE.SphereGeometry(0.05,16,16);

    if (!startPoint) {
        startPoint = hit.clone();
        startMarker = new THREE.Mesh(markerGeo,
            new THREE.MeshBasicMaterial({color:0x00ff66}));
        startMarker.position.copy(startPoint);
        scene.add(startMarker);
        groundUGV.position.copy(startPoint);
        groundUGV.visible = true;
        updateStatus('SET END POINT', '#ffaa00');
        return;
    }

    if (!endPoint) {
        endPoint = hit.clone();
        endMarker = new THREE.Mesh(markerGeo,
            new THREE.MeshBasicMaterial({color:0xff00ff}));
        endMarker.position.copy(endPoint);
        scene.add(endMarker);
        rebuildPath();
        return;
    }

    resetAll();
    startPoint = hit.clone();
    startMarker = new THREE.Mesh(markerGeo,
        new THREE.MeshBasicMaterial({color:0x00ff66}));
    startMarker.position.copy(startPoint);
    scene.add(startMarker);
    groundUGV.position.copy(startPoint);
    groundUGV.visible = true;
    updateStatus('SET END POINT', '#ffaa00');
}

// ─── PATH UTILITIES ──────────────────────────────────────────────────────────

// One pass of Chaikin smoothing (corner-cutting)
function chaikinSmooth(pts) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        out.push(new THREE.Vector3(
            0.75 * a.x + 0.25 * b.x, groundY, 0.75 * a.z + 0.25 * b.z));
        out.push(new THREE.Vector3(
            0.25 * a.x + 0.75 * b.x, groundY, 0.25 * a.z + 0.75 * b.z));
    }
    out.push(pts[pts.length - 1]);
    return out;
}

// Compute total polyline length
function pathLength(pts) {
    let len = 0;
    for (let i = 0; i < pts.length - 1; i++) len += pts[i].distanceTo(pts[i + 1]);
    return len;
}

// ─── PATH BUILD ──────────────────────────────────────────────────────────────

function rebuildPath() {
    const t0 = performance.now();

    pathSegments.forEach(s => scene.remove(s));
    pathSegments = [];

    draggableNodes.forEach(n => { if (n !== draggedNode) scene.remove(n); });
    draggableNodes = draggableNodes.filter(n => n === draggedNode);

    // 1. Collect control points (APF on straight line, respect manual overrides)
    const total = 30;
    const controlPts = [];

    for (let i = 0; i <= total; i++) {
        const t = i / total;
        if (manualOverrides[i]) {
            controlPts.push(manualOverrides[i].clone());
            continue;
        }
        const pt = new THREE.Vector3(
            THREE.MathUtils.lerp(startPoint.x, endPoint.x, t),
            groundY,
            THREE.MathUtils.lerp(startPoint.z, endPoint.z, t)
        );
        for (const obs of obstacles) {
            const dist = pt.distanceTo(obs.center);
            if (dist < obs.radius) {
                const push = new THREE.Vector3()
                    .subVectors(pt, obs.center).normalize();
                pt.addScaledVector(push, (obs.radius - dist) * 1.4);
            }
        }
        controlPts.push(pt);
    }

    // 2. Spline through control points → dense waypoints
    const spline = new THREE.CatmullRomCurve3(controlPts, false, 'catmullrom', 0.5);
    const splinePts = spline.getPoints(120);

    // 3. Chaikin smoothing pass
    const smoothPts = chaikinSmooth(splinePts);

    // Clamp all points to groundY
    smoothPts.forEach(p => { p.y = groundY; });
    waypoints = smoothPts;

    // 4. Draw segments with risk coloring
    let safeCount = 0, riskCount = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i], b = waypoints[i + 1];
        const risk = obstacles.some(obs => a.distanceTo(obs.center) < obs.radius * 1.3);
        if (risk) riskCount++; else safeCount++;
        const mesh = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, 0.012, 6, false),
            new THREE.MeshBasicMaterial({ color: risk ? 0xff0033 : 0x00ff66 })
        );
        scene.add(mesh);
        pathSegments.push(mesh);
    }

    // 5. Rebuild draggable nodes (skip if mid-drag)
    if (!isDragging) {
        draggableNodes = [];
        // Place nodes at evenly-spaced control point indices
        for (let i = 5; i < controlPts.length - 5; i += 5) {
            // Map control point index to smoothed waypoint index
            const t = i / controlPts.length;
            const wi = Math.round(t * (waypoints.length - 1));
            const node = new THREE.Mesh(
                new THREE.SphereGeometry(0.04,16,16),
                new THREE.MeshBasicMaterial({ color: 0xff8800 })
            );
            node.position.copy(waypoints[wi]);
            node.userData.waypointIndex = i;
            scene.add(node);
            draggableNodes.push(node);
        }
    }

    // 6. Update telemetry
    const dt       = performance.now() - t0;
    const total_seg = safeCount + riskCount;
    const riskPct  = total_seg > 0 ? ((riskCount / total_seg) * 100).toFixed(1) : '0.0';
    const lenM     = pathLength(waypoints).toFixed(2);

    uiCalcTime.innerHTML = `<b>Path Compute:</b> ${dt.toFixed(2)} ms`;
    document.getElementById('ui-node-count').innerHTML =
        `<b>Waypoints:</b> ${waypoints.length}`;
    document.getElementById('ui-path-length').innerHTML =
        `<b>Path Length:</b> ${lenM} m`;
    document.getElementById('ui-seg-counts').innerHTML =
        `<b>Segments:</b> <span style="color:#00ff66">${safeCount} safe</span> / ` +
        `<span style="color:#ff0033">${riskCount} unsafe</span>`;
    document.getElementById('ui-risk-score').innerHTML =
        `<b>Risk Score:</b> <span style="color:${parseFloat(riskPct) > 20 ? '#ff0033' : '#00ff66'}">`+
        `${riskPct}%</span>`;

    currentIdx = 0;
    progress   = 0;
}

// ─── RESET ───────────────────────────────────────────────────────────────────

function resetAll() {
    pathSegments.forEach(s => scene.remove(s)); pathSegments = [];
    draggableNodes.forEach(n => scene.remove(n)); draggableNodes = [];
    if (startMarker) scene.remove(startMarker);
    if (endMarker)   scene.remove(endMarker);
    startPoint = null; endPoint = null;
    waypoints = []; manualOverrides = {};
    groundUGV.visible = false;

    document.getElementById('ui-path-length').innerHTML  = `<b>Path Length:</b> 0.00 m`;
    document.getElementById('ui-seg-counts').innerHTML   = `<b>Segments:</b> — safe / — unsafe`;
    document.getElementById('ui-risk-score').innerHTML   = `<b>Risk Score:</b> 0%`;
    document.getElementById('ui-node-count').innerHTML   = `<b>Waypoints:</b> 0`;

    updateStatus('IDLE', '#00ff66');
}

// ─── STATUS ──────────────────────────────────────────────────────────────────

function updateStatus(text, color) {
    uiRiskStatus.innerText = `STATUS: ${text}`;
    uiRiskStatus.style.borderColor = color;
    uiRiskStatus.style.color       = color;
    uiRiskStatus.style.background  = `${color}22`;
}

// ─── ANIMATE ─────────────────────────────────────────────────────────────────

function animateLoop() {
    requestAnimationFrame(animateLoop);

    if (waypoints.length < 2 || currentIdx >= waypoints.length - 1) return;

    const a = waypoints[currentIdx];
    const b = waypoints[currentIdx + 1];
    groundUGV.position.lerpVectors(a, b, progress);
    groundUGV.lookAt(b);

    const nearObstacle = obstacles.some(obs =>
        groundUGV.position.distanceTo(obs.center) < obs.radius * 1.3);
    updateStatus(
        nearObstacle ? 'AVOIDING OBSTACLE ⚠️' : 'NAVIGATING',
        nearObstacle ? '#ff0033' : '#00ff66'
    );

    progress += traversalSpeed;
    if (progress >= 1) { progress = 0; currentIdx++; }
}
