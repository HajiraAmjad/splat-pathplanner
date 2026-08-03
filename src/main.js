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

const traversalSpeed = 0.02;
const groundY = 0.03;
const carObstacle = {
    center: new THREE.Vector3(-0.45, groundY, -1.15),
    radius: 0.95
};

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

function createUI() {
    const ui = document.createElement('div');
    ui.style.cssText = `position:absolute;top:20px;left:20px;padding:15px;
        border-radius:8px;background:rgba(10,15,28,0.85);color:#fff;
        font-family:monospace;font-size:12px;line-height:1.6;
        border:1px solid #1f293d;pointer-events:none;z-index:999;`;
    ui.innerHTML = `
        <div style="color:#00d2ff;font-weight:bold;font-size:14px;
            margin-bottom:8px;border-bottom:1px solid #1f293d;padding-bottom:4px;">
            📡 AR PATH SUPERVISOR</div>
        <div><b>World Model:</b> 3D Gaussian Splatting</div>
        <div><b>Planner:</b> APF + Human-in-the-Loop</div>
        <div id="ui-calc-time"><b>Path Compute:</b> 0.00 ms</div>
        <div id="ui-node-count"><b>Waypoints:</b> 0</div>
        <div id="ui-risk-status" style="margin-top:8px;padding:4px 8px;
            border-radius:4px;background:rgba(0,255,102,0.15);
            text-align:center;font-weight:bold;border:1px solid #00ff66;
            color:#00ff66;">STATUS: IDLE</div>`;
    document.body.appendChild(ui);
    uiRiskStatus = document.getElementById('ui-risk-status');
    uiCalcTime = document.getElementById('ui-calc-time');

    const inst = document.createElement('div');
    inst.style.cssText = `position:absolute;bottom:20px;left:50%;
        transform:translateX(-50%);padding:10px 20px;border-radius:8px;
        background:rgba(10,15,28,0.85);color:#fff;font-family:monospace;
        font-size:12px;text-align:center;pointer-events:none;z-index:999;`;
    inst.innerHTML = `Click 1: START &nbsp;|&nbsp; Click 2: END &nbsp;|&nbsp;
        <span style="color:#ff8800">Drag orange nodes</span> to correct path
        &nbsp;|&nbsp; Click 3: Reset`;
    document.body.appendChild(inst);
}

function buildUGV() {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({color:0x1a1a2e,metalness:0.8,roughness:0.2});
    const wheelMat = new THREE.MeshStandardMaterial({color:0x111111,roughness:0.8});
    const trimMat = new THREE.MeshBasicMaterial({color:0x00d2ff});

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

function setupInput() {
    const canvas = renderer.domElement;

    canvas.addEventListener('mousedown', (e) => {
        setMouse(e);
        raycaster.setFromCamera(mouse, camera);

        // Check if clicking a draggable node
        const hits = raycaster.intersectObjects(draggableNodes);
        if (hits.length > 0) {
            draggedNode = hits[0].object;
            isDragging = true;
            // Disable viewer orbit while dragging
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
        // Normal click for start/end
        setMouse(e);
        raycaster.setFromCamera(mouse, camera);
        // Don't register if we just finished dragging
        handleClick();
    });
}

function setMouse(e) {
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(e.clientY / window.innerHeight) * 2 + 1;
}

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

function rebuildPath() {
    const t0 = performance.now();

    pathSegments.forEach(s => scene.remove(s));
    pathSegments = [];

    // Only remove nodes not being dragged
    draggableNodes.forEach(n => {
        if (n !== draggedNode) scene.remove(n);
    });
    draggableNodes = draggableNodes.filter(n => n === draggedNode);

    const total = 30;
    waypoints = [];

    for (let i = 0; i <= total; i++) {
        const t = i / total;
        if (manualOverrides[i]) {
            waypoints.push(manualOverrides[i].clone());
            continue;
        }
        const pt = new THREE.Vector3(
            THREE.MathUtils.lerp(startPoint.x, endPoint.x, t),
            groundY,
            THREE.MathUtils.lerp(startPoint.z, endPoint.z, t)
        );
        const dist = pt.distanceTo(carObstacle.center);
        if (dist < carObstacle.radius) {
            const push = new THREE.Vector3()
                .subVectors(pt, carObstacle.center).normalize();
            pt.addScaledVector(push, (carObstacle.radius - dist) * 1.4);
        }
        waypoints.push(pt);
    }

    // Draw segments
    for (let i = 0; i < waypoints.length - 1; i++) {
        const a = waypoints[i], b = waypoints[i+1];
        const risk = a.distanceTo(carObstacle.center) < carObstacle.radius * 1.3;
        const mesh = new THREE.Mesh(
            new THREE.TubeGeometry(new THREE.LineCurve3(a,b), 1, 0.02, 6, false),
            new THREE.MeshBasicMaterial({color: risk ? 0xff0033 : 0x00ff66})
        );
        scene.add(mesh);
        pathSegments.push(mesh);
    }

    // Rebuild draggable nodes (skip if already dragging one)
    if (!isDragging) {
        draggableNodes = [];
        for (let i = 5; i < waypoints.length - 5; i += 5) {
            const node = new THREE.Mesh(
                new THREE.SphereGeometry(0.04,16,16),
                new THREE.MeshBasicMaterial({color:0xff8800})
            );
            node.position.copy(waypoints[i]);
            node.userData.waypointIndex = i;
            scene.add(node);
            draggableNodes.push(node);
        }
    }

    const dt = performance.now() - t0;
    uiCalcTime.innerHTML = `<b>Path Compute:</b> ${dt.toFixed(2)} ms`;
    document.getElementById('ui-node-count').innerHTML =
        `<b>Waypoints:</b> ${waypoints.length}`;

    currentIdx = 0;
    progress = 0;
}

function resetAll() {
    pathSegments.forEach(s => scene.remove(s)); pathSegments = [];
    draggableNodes.forEach(n => scene.remove(n)); draggableNodes = [];
    if (startMarker) scene.remove(startMarker);
    if (endMarker) scene.remove(endMarker);
    startPoint = null; endPoint = null;
    waypoints = []; manualOverrides = {};
    groundUGV.visible = false;
    updateStatus('IDLE', '#00ff66');
}

function updateStatus(text, color) {
    uiRiskStatus.innerText = `STATUS: ${text}`;
    uiRiskStatus.style.borderColor = color;
    uiRiskStatus.style.color = color;
    uiRiskStatus.style.background = `${color}22`;
}

function animateLoop() {
    requestAnimationFrame(animateLoop);

    if (waypoints.length < 2 || currentIdx >= waypoints.length - 1) return;

    const a = waypoints[currentIdx];
    const b = waypoints[currentIdx + 1];
    groundUGV.position.lerpVectors(a, b, progress);
    groundUGV.lookAt(b);

    const nearCar = groundUGV.position.distanceTo(carObstacle.center)
        < carObstacle.radius * 1.3;
    updateStatus(nearCar ? 'AVOIDING OBSTACLE ⚠️' : 'NAVIGATING',
        nearCar ? '#ff0033' : '#00ff66');

    progress += traversalSpeed;
    if (progress >= 1) { progress = 0; currentIdx++; }
}