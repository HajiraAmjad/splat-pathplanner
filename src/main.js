import * as THREE from 'three';
import * as GaussianSplats3D from '@mkkellogg/gaussian-splats-3d';

const viewer = new GaussianSplats3D.Viewer({
    'sharedMemoryForWorkers': false,
    'selfRenderMode': true 
});

viewer.init();

let scene;
let groundUGV;       
let aerialUAV;       
let droneEyeMaterial;
let pathSegments = [];
let startMarker = null;
let endMarker = null;

let startPoint = null;
let endPoint = null;
let waypoints = [];
let currentIdx = 0;
let progress = 0;

const traversalSpeed = 0.08; 
const groundY = 0.03;      
const flightAltitude = 1.15; 

// Calibrated Car Obstacle Center Coordinates 
const carObstacle = {
    center: new THREE.Vector3(-0.45, groundY, -1.15),
    radius: 0.95 
};

// 📊 Global UI Elements for the Telemetry Dashboard
let uiDashboard, uiRiskStatus, uiCalcTime;

viewer.addSplatScene('Skoltech Robotics Art Plaza.spz', {
    'showLoadingUI': true
}) 
.then(() => {
    viewer.start();
    scene = viewer.scene ?? viewer.threeScene;
    
    console.log("=== HETEROGENEOUS CO-NAVIGATION ENGINE WITH TELEMETRY ACTIVE ===");
    createTelemetryDashboard();
    initializeMultiAgentSystem();
})
.catch((err) => {
    console.error("Error loading splat file: ", err);
});

// 🛠️ Procedural UI Overlay Generation
function createTelemetryDashboard() {
    uiDashboard = document.createElement('div');
    uiDashboard.style.position = 'absolute';
    uiDashboard.style.top = '20px';
    uiDashboard.style.left = '20px';
    uiDashboard.style.padding = '15px';
    uiDashboard.style.borderRadius = '8px';
    uiDashboard.style.backgroundColor = 'rgba(10, 15, 28, 0.85)';
    uiDashboard.style.color = '#ffffff';
    uiDashboard.style.fontFamily = 'monospace';
    uiDashboard.style.fontSize = '12px';
    uiDashboard.style.lineHeight = '1.6';
    uiDashboard.style.border = '1px solid #1f293d';
    uiDashboard.style.boxShadow = '0 4px 20px rgba(0,0,0,0.5)';
    uiDashboard.style.pointerEvents = 'none';
    uiDashboard.style.zIndex = '999';

    uiDashboard.innerHTML = `
        <div style="color: #00d2ff; font-weight: bold; font-size: 14px; margin-bottom: 8px; border-bottom: 1px solid #1f293d; padding-bottom: 4px;">📡 SWARMDREAM TELEMETRY</div>
        <div><b>Framework:</b> WebXR (Three.js Engine)</div>
        <div><b>World Model:</b> 3D Gaussian Splatting</div>
        <div><b>Fleet Configuration:</b> 1x UAV (Aerial), 1x UGV (Ground)</div>
        <div><b>Local Planner:</b> Vector Deflection (APF Variant)</div>
        <div id="ui-calc-time"><b>Path Compute Time:</b> 0.00 ms</div>
        <div style="margin-top: 8px; padding: 4px 8px; border-radius: 4px; background: rgba(0,255,102,0.15); text-align: center; font-weight: bold; border: 1px solid #00ff66;" id="ui-risk-status">SYSTEM STATUS: IDLE</div>
    `;
    document.body.appendChild(uiDashboard);
    
    uiRiskStatus = document.getElementById('ui-risk-status');
    uiCalcTime = document.getElementById('ui-calc-time');
}

// 🏎️ UGV Rover 
function buildCoolUGV() {
    const ugvGroup = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x333333, metalness: 0.7, roughness: 0.3 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 });
    const trimMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 }); 

    const bodyGeo = new THREE.BoxGeometry(0.16, 0.06, 0.26); 
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = 0.05; 
    ugvGroup.add(body);

    const lidGeo = new THREE.BoxGeometry(0.12, 0.02, 0.14);
    const lid = new THREE.Mesh(lidGeo, trimMat);
    lid.position.set(0, 0.08, 0.04); 
    ugvGroup.add(lid);

    const lightGeo = new THREE.SphereGeometry(0.015, 8, 8);
    const lightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const leftLight = new THREE.Mesh(lightGeo, lightMat); leftLight.position.set(0.05, 0.05, 0.13); 
    const rightLight = new THREE.Mesh(lightGeo, lightMat); rightLight.position.set(-0.05, 0.05, 0.13); 
    ugvGroup.add(leftLight, rightLight);

    const wheelGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.03, 12);
    wheelGeo.rotateZ(Math.PI / 2); 
    const wheelPositions = [{x:0.095,z:0.08}, {x:-0.095,z:0.08}, {x:0.095,z:-0.08}, {x:-0.095,z:-0.08}];
    wheelPositions.forEach((pos) => {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat); wheel.position.set(pos.x, 0.04, pos.z); ugvGroup.add(wheel);
    });
    return ugvGroup;
}

// 🛸 Aerial Quadcopter UAV
function buildCoolDrone() {
    const droneGroup = new THREE.Group();
    const chassisMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.8, roughness: 0.2 });
    const motorMat = new THREE.MeshStandardMaterial({ color: 0xaaaaaa, metalness: 0.9, roughness: 0.1 });
    const rotorMat = new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 });
    droneEyeMaterial = new THREE.MeshBasicMaterial({ color: 0x00d2ff });

    const bodyGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.03, 12);
    const body = new THREE.Mesh(bodyGeo, chassisMat);
    droneGroup.add(body);

    const eyeGeo = new THREE.SphereGeometry(0.02, 16, 16);
    const eye = new THREE.Mesh(eyeGeo, droneEyeMaterial);
    eye.position.set(0, 0, 0.065);
    droneGroup.add(eye);

    const armGeo = new THREE.BoxGeometry(0.20, 0.008, 0.012);
    const arm1 = new THREE.Mesh(armGeo, chassisMat); arm1.rotation.y = Math.PI / 4; droneGroup.add(arm1);
    const arm2 = new THREE.Mesh(armGeo, chassisMat); arm2.rotation.y = -Math.PI / 4; droneGroup.add(arm2);

    const motorGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.015, 8);
    const propGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.002, 12);
    const offsets = [{x:0.07,z:0.07}, {x:-0.07,z:0.07}, {x:0.07,z:-0.07}, {x:-0.07,z:-0.07}];
    offsets.forEach((o) => {
        const m = new THREE.Mesh(motorGeo, motorMat); m.position.set(o.x, 0.01, o.z); droneGroup.add(m);
        const p = new THREE.Mesh(propGeo, rotorMat); p.position.set(o.x, 0.02, o.z); droneGroup.add(p);
    });
    return droneGroup;
}

function initializeMultiAgentSystem() {
    groundUGV = buildCoolUGV(); groundUGV.visible = false; scene.add(groundUGV);
    aerialUAV = buildCoolDrone(); aerialUAV.visible = false; scene.add(aerialUAV);

    const raycaster = new THREE.Raycaster();
    const mouse = new THREE.Vector2();
    const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -groundY);

    window.addEventListener('click', (event) => {
        mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
        mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
        raycaster.setFromCamera(mouse, viewer.camera);
        const hitPoint = new THREE.Vector3();
        if (raycaster.ray.intersectPlane(floorPlane, hitPoint)) {
            processTwoClickRouting(hitPoint);
        }
    });

    animateSimulationLoop();
}

function processTwoClickRouting(clickCoordinate) {
    const markerGeo = new THREE.SphereGeometry(0.05, 16, 16);

    if (startPoint === null) {
        startPoint = clickCoordinate.clone();
        const startMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
        startMarker = new THREE.Mesh(markerGeo, startMat);
        startMarker.position.copy(startPoint);
        scene.add(startMarker);
        
        groundUGV.position.copy(startPoint); groundUGV.visible = true;
        aerialUAV.position.set(startPoint.x, startPoint.y + flightAltitude, startPoint.z); aerialUAV.visible = true;
        
        if (uiRiskStatus) {
            uiRiskStatus.innerText = "MISSION: SET DESTINATION";
            uiRiskStatus.style.background = "rgba(255,170,0,0.15)";
            uiRiskStatus.style.borderColor = "#ffaa00";
            uiRiskStatus.style.color = "#ffaa00";
        }
        return;
    }

    if (endPoint === null) {
        endPoint = clickCoordinate.clone();
        const endMat = new THREE.MeshBasicMaterial({ color: 0xff00ff });
        endMarker = new THREE.Mesh(markerGeo, endMat);
        endMarker.position.copy(endPoint);
        scene.add(endMarker);

        computeObstacleAvoidancePath(startPoint, endPoint);
        return;
    }

    pathSegments.forEach(seg => scene.remove(seg));
    pathSegments = [];
    if (startMarker) scene.remove(startMarker);
    if (endMarker) scene.remove(endMarker);
    
    startPoint = clickCoordinate.clone();
    endPoint = null;
    waypoints = [];
    
    const startMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    startMarker = new THREE.Mesh(markerGeo, startMat);
    startMarker.position.copy(startPoint);
    scene.add(startMarker);
    
    groundUGV.position.copy(startPoint);
    aerialUAV.position.set(startPoint.x, startPoint.y + flightAltitude, startPoint.z);
}

function computeObstacleAvoidancePath(start, end) {
    const startTime = performance.now(); // Start benchmarking clock

    pathSegments.forEach(seg => scene.remove(seg));
    pathSegments = [];
    waypoints = [];
    const totalSegments = 50;

    for (let i = 0; i <= totalSegments; i++) {
        const t = i / totalSegments;
        const targetPoint = new THREE.Vector3(
            THREE.MathUtils.lerp(start.x, end.x, t),
            groundY,
            THREE.MathUtils.lerp(start.z, end.z, t)
        );

        const distanceToObstacle = targetPoint.distanceTo(carObstacle.center);
        if (distanceToObstacle < carObstacle.radius) {
            const pushDirection = new THREE.Vector3().subVectors(targetPoint, carObstacle.center).normalize();
            const deflectionIntensity = carObstacle.radius - distanceToObstacle;
            targetPoint.addScaledVector(pushDirection, deflectionIntensity * 1.4);
        }
        waypoints.push(targetPoint);
    }

    for (let i = 0; i < waypoints.length - 1; i++) {
        const startPt = waypoints[i];
        const endPt = waypoints[i + 1];
        const proximityToCar = startPt.distanceTo(carObstacle.center);
        const isHighRiskZone = proximityToCar < carObstacle.radius * 1.3;
        const segmentColor = isHighRiskZone ? 0xff0033 : 0x00ff66;

        const curve = new THREE.LineCurve3(startPt, endPt);
        const tubeGeo = new THREE.TubeGeometry(curve, 1, 0.02, 6, false);
        const tubeMat = new THREE.MeshBasicMaterial({ color: segmentColor });
        const tubeMesh = new THREE.Mesh(tubeGeo, tubeMat);
        
        scene.add(tubeMesh);
        pathSegments.push(tubeMesh);
    }

    const endTime = performance.now(); // Stop clock
    if (uiCalcTime) {
        uiCalcTime.innerHTML = `<b>Path Compute Time:</b> ${(endTime - startTime).toFixed(2)} ms`;
    }

    currentIdx = 0;
    progress = 0;
}

function animateSimulationLoop() {
    requestAnimationFrame(animateSimulationLoop);
    if (waypoints.length < 2) return;

    if (currentIdx >= waypoints.length - 1) {
        currentIdx = 0;
        progress = 0;
    }

    const currentPt = waypoints[currentIdx];
    const nextPt = waypoints[currentIdx + 1];

    groundUGV.position.lerpVectors(currentPt, nextPt, progress);
    groundUGV.lookAt(nextPt);

    const aerialCurrent = new THREE.Vector3(currentPt.x, currentPt.y + flightAltitude, currentPt.z);
    const aerialNext = new THREE.Vector3(nextPt.x, nextPt.y + flightAltitude, nextPt.z);
    aerialUAV.position.lerpVectors(aerialCurrent, aerialNext, progress);
    aerialUAV.lookAt(aerialNext);

    // 🧠 Dynamic UI Telemetry Updates based on live proximity fields
    const currentDistanceToCar = groundUGV.position.distanceTo(carObstacle.center);
    if (currentDistanceToCar < carObstacle.radius * 1.3) {
        droneEyeMaterial.color.setHex(0xff0033); 
        if (uiRiskStatus) {
            uiRiskStatus.innerText = "FLEET STATE: AVOIDING OBSTACLE";
            uiRiskStatus.style.background = "rgba(255,0,51,0.15)";
            uiRiskStatus.style.borderColor = "#ff0033";
            uiRiskStatus.style.color = "#ff0033";
        }
    } else {
        droneEyeMaterial.color.setHex(0x00d2ff); 
        if (uiRiskStatus) {
            uiRiskStatus.innerText = "FLEET STATE: NOMINAL NAVIGATION";
            uiRiskStatus.style.background = "rgba(0,255,102,0.15)";
            uiRiskStatus.style.borderColor = "#00ff66";
            uiRiskStatus.style.color = "#00ff66";
        }
    }

    progress += traversalSpeed;
    if (progress >= 1) {
        progress = 0;
        currentIdx++;
    }
}