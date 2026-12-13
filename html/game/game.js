import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* roundRect polyfill */
if(!CanvasRenderingContext2D.prototype.roundRect){CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,h,r){if(typeof r==='number')r={tl:r,tr:r,br:r,bl:r};this.moveTo(x+r.tl,y);this.lineTo(x+w-r.tr,y);this.quadraticCurveTo(x+w,y,x+w,y+r.tr);this.lineTo(x+w,y+h-r.br);this.quadraticCurveTo(x+w,y+h,x+w-r.br,y+h);this.lineTo(x+r.bl,y+h);this.quadraticCurveTo(x,y+h,x,y+h-r.bl);this.lineTo(x,y+r.tl);this.quadraticCurveTo(x,y,x+r.tl,y);this.closePath();};}











// ===== 場景升級：程序生成貼圖（免外部素材）=====
function _cvTexture(cv, rx, ry){
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if(rx||ry) t.repeat.set(rx||1, ry||1);
  return t;
}
function makePlazaTextures(){
  const S=1024, H=S/2;
  const cvA=document.createElement('canvas'); cvA.width=cvA.height=S;
  const cvE=document.createElement('canvas'); cvE.width=cvE.height=S;
  const cvR=document.createElement('canvas'); cvR.width=cvR.height=S;
  const a=cvA.getContext('2d'), e=cvE.getContext('2d'), r=cvR.getContext('2d');
  a.fillStyle='#1a2430'; a.fillRect(0,0,S,S);
  // 逐塊石板色差（令地面睇得出係舖裝，唔係一片平面）
  const _tile=S/16;
  for(let ty=0;ty<16;ty++) for(let tx=0;tx<16;tx++){
    const v=(Math.random()-0.5)*32;
    a.fillStyle='rgb('+(Math.round(34+v))+','+(Math.round(46+v))+','+(Math.round(58+v))+')';
    a.fillRect(tx*_tile, ty*_tile, _tile-1.5, _tile-1.5);
  }
  for(let i=0;i<30000;i++){
    const x=Math.random()*S, y=Math.random()*S, v=Math.random();
    a.fillStyle = v>0.55 ? 'rgba(150,175,200,'+(Math.random()*0.05).toFixed(3)+')'
                         : 'rgba(0,0,0,'+(Math.random()*0.16).toFixed(3)+')';
    a.fillRect(x,y,2,2);
  }
  a.strokeStyle='rgba(0,0,0,0.78)'; a.lineWidth=4;
  for(let i=0;i<=8;i++){
    const p=i*S/8;
    a.beginPath();a.moveTo(p,0);a.lineTo(p,S);a.stroke();
    a.beginPath();a.moveTo(0,p);a.lineTo(S,p);a.stroke();
  }
  a.strokeStyle='rgba(120,150,180,0.16)'; a.lineWidth=1;
  for(let i=0;i<=64;i++){
    const p=i*S/64;
    a.beginPath();a.moveTo(p,0);a.lineTo(p,S);a.stroke();
    a.beginPath();a.moveTo(0,p);a.lineTo(S,p);a.stroke();
  }
  a.strokeStyle='rgba(70,230,255,0.15)'; a.lineWidth=4;
  for(let i=1;i<=4;i++){ a.beginPath();a.arc(H,H,S*0.11*i,0,Math.PI*2);a.stroke(); }
  a.strokeStyle='rgba(70,230,255,0.085)'; a.lineWidth=2;
  for(let i=0;i<24;i++){
    const ang=i/24*Math.PI*2;
    a.beginPath();
    a.moveTo(H+Math.cos(ang)*S*0.05, H+Math.sin(ang)*S*0.05);
    a.lineTo(H+Math.cos(ang)*S*0.5,  H+Math.sin(ang)*S*0.5);
    a.stroke();
  }
  const g=a.createRadialGradient(H,H,0,H,H,S*0.055);
  g.addColorStop(0,'#1b3346'); g.addColorStop(1,'#0a1219');
  a.fillStyle=g; a.beginPath(); a.arc(H,H,S*0.055,0,Math.PI*2); a.fill();
  a.strokeStyle='rgba(120,200,235,0.35)'; a.lineWidth=3;
  a.beginPath(); a.arc(H,H,S*0.055,0,Math.PI*2); a.stroke();
  e.fillStyle='#000'; e.fillRect(0,0,S,S);
  e.strokeStyle='rgba(60,220,255,0.95)'; e.lineWidth=6;
  e.beginPath(); e.arc(H,H,S*0.055,0,Math.PI*2); e.stroke();
  e.lineWidth=3; e.strokeStyle='rgba(60,220,255,0.33)';
  e.beginPath(); e.arc(H,H,S*0.11,0,Math.PI*2); e.stroke();
  e.beginPath(); e.arc(H,H,S*0.44,0,Math.PI*2); e.stroke();
  e.strokeStyle='rgba(255,195,95,0.55)'; e.lineWidth=2;
  for(let i=0;i<24;i++){
    const ang=i/24*Math.PI*2;
    e.beginPath();
    e.moveTo(H+Math.cos(ang)*S*0.115, H+Math.sin(ang)*S*0.115);
    e.lineTo(H+Math.cos(ang)*S*0.165, H+Math.sin(ang)*S*0.165);
    e.stroke();
  }
  r.fillStyle='#cfcfcf'; r.fillRect(0,0,S,S);
  for(let i=0;i<10;i++){
    const rx=Math.random()*S, ry=Math.random()*S, rr=18+Math.random()*50;
    const rg=r.createRadialGradient(rx,ry,0,rx,ry,rr);
    rg.addColorStop(0,'rgba(8,8,8,0.95)'); rg.addColorStop(1,'rgba(207,207,207,0)');
    r.fillStyle=rg; r.beginPath(); r.arc(rx,ry,rr,0,Math.PI*2); r.fill();
  }
  return {map:cvA, emi:cvE, rough:cvR};
}
function makeWindowTexture(baseColor){
  const W=256, Hh=256;
  const cvA=document.createElement('canvas'); cvA.width=W; cvA.height=Hh;
  const cvE=document.createElement('canvas'); cvE.width=W; cvE.height=Hh;
  const a=cvA.getContext('2d'), e=cvE.getContext('2d');
  const base=new THREE.Color(baseColor);
  const dark='#'+base.clone().multiplyScalar(0.62).getHexString();
  const mid='#'+base.clone().multiplyScalar(0.92).getHexString();
  a.fillStyle=dark; a.fillRect(0,0,W,Hh);
  a.fillStyle='rgba(255,255,255,0.05)'; a.fillRect(0,0,W,3);
  e.fillStyle='#000'; e.fillRect(0,0,W,Hh);
  const cols=5, rows=7, cw=W/cols, ch=Hh/rows;
  for(let r0=0;r0<rows;r0++){
    for(let c0=0;c0<cols;c0++){
      const x=c0*cw+cw*0.16, y=r0*ch+ch*0.14, w=cw*0.68, h=ch*0.62;
      a.fillStyle=mid; a.fillRect(x,y,w,h);
      a.strokeStyle='rgba(0,0,0,0.75)'; a.lineWidth=2; a.strokeRect(x,y,w,h);
      a.save(); a.beginPath(); a.rect(x,y,w,h); a.clip();
      a.fillStyle='rgba(190,230,255,0.12)';
      a.beginPath(); a.moveTo(x,y+h*0.8); a.lineTo(x+w*0.6,y); a.lineTo(x+w,y); a.lineTo(x,y+h); a.closePath(); a.fill();
      a.restore();
      if(Math.random()<0.40){
        const warm=Math.random()<0.35;
        e.fillStyle = warm
          ? 'rgba(255,190,115,'+(0.5+Math.random()*0.5).toFixed(2)+')'
          : 'rgba(150,215,255,'+(0.4+Math.random()*0.55).toFixed(2)+')';
        e.fillRect(x,y,w,h);
      }
    }
  }
  return {map:cvA, emi:cvE};
}
function makeGlowTexture(){
  const S=128;
  const cv=document.createElement('canvas'); cv.width=cv.height=S;
  const c=cv.getContext('2d');
  const g=c.createRadialGradient(S/2,S/2,0,S/2,S/2,S/2);
  g.addColorStop(0,'rgba(255,238,205,0.85)');
  g.addColorStop(0.35,'rgba(255,210,150,0.34)');
  g.addColorStop(1,'rgba(255,180,120,0)');
  c.fillStyle=g; c.fillRect(0,0,S,S);
  return cv;
}

// State
let state = {
  mode:'start', // start | game | battle
  agents:[],
  playerHP:10, enemyHP:10,
  battleTimer:5, battleInterval:null,
  battleActive:false,
  lastMove:null, lastMoveTime:0,
  enemyLastMove:null, enemyLastMoveTime:0,
  blockHeld:false,
  hitFlashTime:0, hitFlashSide:"", // 打擊閃光
  counterFlashTime:0, // 反擊特效時間
  swipeTrail:null, // 滑動軌跡 {x1,y1,x2,y2,time}
  score:{wins:0,losses:0},
  currentInteractAgent:null,
  // 每個 agent 獨立戰鬥數值（startBattle 時從 AGENTS_DATA 填入）
  battleAtkInterval:1.0, battleAtkSpeed:0.3,
  battleCounterRate:0.25, battleNormalDmg:2,
  battleBlockDmg:1, battleCounterDmg:3,
  battleHP:10, battleTime:5,
};
// 🔥 玩家養成屬性（可升級，存 localStorage）
state.playerStats = lsGet('player_stats',{normalDmg:1,blockDmg:1,counterDmg:1,hp:11,skillPoints:0});

// DOM refs
const $ = id => document.getElementById(id);
const canvas3D = $('three-canvas');
const startOverlay = $('start-overlay');
const startMenu = $('start-menu');
const smartShortcut = $('smart-shortcut');
const smartLink = $('smart-link');
const zoneIndicator = $('zone-indicator');
const gameUI = $('game-ui');
const onlineCount = $('online-count');
const agentNameTag = $('agent-name-tag');
const buildingTooltip = $('building-tooltip');
const interactMenu = $('interact-menu');
const chatPanel = $('chat-panel');
const chatAgentName = $('chat-agent-name');
const chatMessages = $('chat-messages');
const chatLoading = $('chat-loading');
const chatInput = $('chat-input');
const battleOverlay = $('battle-overlay');
const battleCanvas = $('battle-canvas');
const battleResult = $('battle-result');
const battleTimerEl = $('battle-timer');
const battlePlayerHP = $('battle-player-hp');
const battleEnemyHP = $('battle-enemy-hp');
const battlePlayerName = $('battle-player-name');
const battleEnemyName = $('battle-enemy-name');
const battleLog = $('battle-log');
const upgradePanel = $('upgrade-panel');
const upgradePoints = $('upgrade-points');
const upgradeClose = $('upgrade-close');
const storyOverlay = $('story-overlay');
const storyStart = $('story-start');
const storyText = $('story-text');
const agentInfoTag = $('agent-info-tag');
const transitionOverlay = $('transition-overlay');
const transitionSnapshot = $('transition-snapshot');
const scoreBoard = $('score-board');
const scoreText = $('score-text');

// ============ LOCALSTORAGE ============
function lsGet(k,d){try{const v=localStorage.getItem('mokafight_'+k);return v?JSON.parse(v):d}catch(e){return d}}
function lsSet(k,v){try{localStorage.setItem('mokafight_'+k,JSON.stringify(v))}catch(e){}}

// Zone stats: {top:{start:5,business:2,pay:1}, ...}
let zoneStats = lsGet('zone_stats',{});
// Smart shortcut: {zone:'center',btn:'start'}
let smartShortcutData = lsGet('smart_shortcut',null);
// Score: {wins:0,losses:0}
state.score = lsGet('score',{wins:0,losses:0});

function updateScoreDisplay(){
  scoreText.textContent = state.score.wins+' 勝 '+state.score.losses+' 敗';
  if(state.mode==='game') scoreBoard.classList.add('show');
}
updateScoreDisplay();

function recordZoneClick(zone,btn){
  if(!zoneStats[zone]) zoneStats[zone]={};
  if(!zoneStats[zone][btn]) zoneStats[zone][btn]=0;
  zoneStats[zone][btn]++;
  lsSet('zone_stats',zoneStats);
  // Find max combo
  let maxCount=0, maxZone=null, maxBtn=null;
  for(const[z,btns] of Object.entries(zoneStats)){
    for(const[b,c] of Object.entries(btns)){
      if(c>maxCount){maxCount=c;maxZone=z;maxBtn=b;}
    }
  }
  if(maxZone && maxBtn){
    smartShortcutData = {zone:maxZone, btn:maxBtn};
    lsSet('smart_shortcut',smartShortcutData);
  }
}

function getSmartShortcutInfo(){
  if(!smartShortcutData) return null;
  const urls = {start:location.origin+'/game',business:'https://64071181.github.io/',pay:'https://64071181.github.io/PayAki/'};
  const labels = {start:'⚔️ 開始遊戲',business:'🏢 商業',pay:'💎 充值'};
  return {zone:smartShortcutData.zone, btn:smartShortcutData.btn, url:urls[smartShortcutData.btn], label:labels[smartShortcutData.btn]};
}


// ============ THREE.JS SETUP ============
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x060c14, 0.0085);
// 2026-11-30 尺度手術（設計：澄）城市放大後相機需拉遠，舊值 16.5
const CAM_RADIUS = 26;
const CAM_MIN = 4.5, CAM_MAX = 70;
const camera = new THREE.PerspectiveCamera(60, innerWidth/innerHeight, 0.5, 340);
camera.position.set(0, 17.1, 19.6);
camera.lookAt(0, 0.8, 0);

// ============ ORBIT CONTROLS ============
const orbitState = {
  theta: Math.PI/2,
  phi: 0.62,
  radius: CAM_RADIUS,
  targetTheta: Math.PI/2,
  targetPhi: 0.62,
  targetRadius: CAM_RADIUS,
  minRadius: Math.min(user_setting[7].nb, CAM_MIN),
  maxRadius: Math.max(user_setting[8].nb, CAM_MAX),
  minPhi: user_setting[9].nb,
  maxPhi: user_setting[10].nb,
  autoRotate: true,
  autoRotateSpeed: user_setting[3].nb,
  isDragging: false,
  prevMouse: {x:0, y:0},
  pinchStartDistance: 0,
  pinchStartRadius: 0,
  damping: user_setting[4].nb,
  hasDragged: false
};

function sphericalToCartesian(theta, phi, radius){
  return new THREE.Vector3(
    radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
}

// ===== 聚焦模式（2026-11-30）=====
var focusState = { active:false, obj:null, target:new THREE.Vector3(0,0.5,0), radius:CAM_RADIUS };
const _lookAt = new THREE.Vector3(0, 0.5, 0);
function _blkAt(x,z,h){
  for(let i=0;i<BUILDINGS.length;i++){
    const b=BUILDINGS[i];
    if(h > (b.pos[1]+b.h)) continue;
    if(Math.abs(x-b.pos[0]) < b.w/2+0.6 && Math.abs(z-b.pos[2]) < b.d/2+0.6) return true;
  }
  return false;
}
function _losBlk(tx,tz,ty, cx,cz,cy){
  for(let i=1;i<16;i++){
    const t=i/16;
    if(_blkAt(tx+(cx-tx)*t, tz+(cz-tz)*t, ty+(cy-ty)*t)) return true;
  }
  return false;
}
function focusOn(obj){
  if(!obj) return;
  focusState.active = true; focusState.obj = obj;
  const isAgent = !!(obj.userData && obj.userData.isAgent);
  const p = new THREE.Vector3(); obj.getWorldPosition(p);
  const bd = isAgent ? null : BUILDINGS.find(function(x){return x.name===obj.userData.name;});
  const tyOff = isAgent ? 1.0 : (bd ? bd.h*0.50 : 1.0);
  const ty = p.y + tyOff;
  focusState.tyOff = tyOff;
  focusState.target.set(p.x, ty, p.z);
  const r = isAgent ? 7.5 : (bd ? Math.max(15, Math.min(48, bd.h*1.40)) : 16);
  orbitState.targetRadius = r;
  orbitState.autoRotate = false;
  let best = null;
  const phis = [0.95, 0.85, 0.72, 0.60];
  for(let pi=0; pi<phis.length && !best; pi++){
    for(let k=0; k<16; k++){
      const th = (k/16)*Math.PI*2;
      const v = sphericalToCartesian(th, phis[pi], r);
      const cx = p.x+v.x, cy = ty+v.y, cz = p.z+v.z;
      if(_blkAt(cx,cz,cy)) continue;
      if(_losBlk(p.x,p.z,ty, cx,cz,cy)) continue;
      best = {th:th, phi:phis[pi]}; break;
    }
  }
  if(best){ orbitState.targetTheta = best.th; orbitState.targetPhi = best.phi; }
  console.log('[FOCUS] '+obj.userData.name+' r='+r+' slot='+(best?best.th.toFixed(2)+'/'+best.phi:'NONE'));
}

function clearFocus(){
  if(!focusState.active) return;
  focusState.active = false; focusState.obj = null;
  focusState.target.set(0, 0.5, 0);
  orbitState.targetRadius = CAM_RADIUS;
  orbitState.autoRotate = true;
  console.log('[FOCUS] cleared');
}
function updateFocusFollow(){
  if(!focusState.active || !focusState.obj) return;
  const p = new THREE.Vector3(); focusState.obj.getWorldPosition(p);
  focusState.target.set(p.x, p.y + (focusState.tyOff || 1.0), p.z);
}
window.addEventListener('keydown', function(e){ if(e.key === 'Escape') clearFocus(); });

function updateOrbitCamera(){
  orbitState.theta += (orbitState.targetTheta - orbitState.theta) * orbitState.damping;
  orbitState.phi += (orbitState.targetPhi - orbitState.phi) * orbitState.damping;
  orbitState.radius += (orbitState.targetRadius - orbitState.radius) * orbitState.damping;
  _lookAt.lerp(focusState.target, 0.14);
  const pos = sphericalToCartesian(orbitState.theta, orbitState.phi, orbitState.radius).add(_lookAt);
  camera.position.copy(pos);
  camera.lookAt(_lookAt.x, _lookAt.y, _lookAt.z);
}

canvas3D.addEventListener("pointerdown", (e) => {
  if(state.mode !== "game") return;
  orbitState.isDragging = true;
  orbitState.hasDragged = false;
  orbitState.prevMouse.x = e.clientX;
  orbitState.prevMouse.y = e.clientY;
  orbitState.autoRotate = false;
});

window.addEventListener("pointermove", (e) => {
  if(!orbitState.isDragging) return;
  if(orbitState.pinchStartDistance > 0) return;
  const dx = e.clientX - orbitState.prevMouse.x;
  const dy = e.clientY - orbitState.prevMouse.y;
  if(Math.abs(dx) > user_setting[5].nb || Math.abs(dy) > user_setting[5].nb){
    orbitState.hasDragged = true;
    canvas3D.style.cursor = "grabbing";
  }
  if(!orbitState.hasDragged) return;
  orbitState.targetTheta -= dx * user_setting[0].nb;// 水平拖曳 → 水平旋轉
  orbitState.targetPhi -= dy * user_setting[1].nb; // 垂直拖曳 → 俯仰角度
  orbitState.targetPhi = Math.max(orbitState.minPhi, Math.min(orbitState.maxPhi, orbitState.targetPhi));
  orbitState.prevMouse.x = e.clientX;
  orbitState.prevMouse.y = e.clientY;
});

window.addEventListener("pointerup", () => {
  if(orbitState.isDragging){
    orbitState.isDragging = false;
    canvas3D.style.cursor = "";
    clearTimeout(orbitState._autoRotateTimeout);
    if(orbitState.hasDragged){
      orbitState._autoRotateTimeout = setTimeout(() => { orbitState.autoRotate = true; }, user_setting[6].nb);
    } else {
      orbitState.autoRotate = true;
    }
  }
});

canvas3D.addEventListener("wheel", (e) => {
  if(state.mode !== "game") return;
  e.preventDefault();
  orbitState.targetRadius += e.deltaY * user_setting[2].nb;
  orbitState.targetRadius = Math.max(orbitState.minRadius, Math.min(orbitState.maxRadius, orbitState.targetRadius));
}, {passive: false});

canvas3D.addEventListener("touchstart", (e) => {
  if(state.mode !== "game") return;
  if(e.touches.length === 2){
    orbitState.isDragging = false;
    orbitState.pinchStartDistance = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    orbitState.pinchStartRadius = orbitState.targetRadius;
  }
}, {passive: false});

canvas3D.addEventListener("touchmove", (e) => {
  if(state.mode !== "game") return;
  if(e.touches.length === 2 && orbitState.pinchStartDistance > 0){
    e.preventDefault();
    const dist = Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY
    );
    const scale = orbitState.pinchStartDistance / dist;
    orbitState.targetRadius = Math.max(orbitState.minRadius, Math.min(orbitState.maxRadius, orbitState.pinchStartRadius * scale * 1.6));
  }
}, {passive: false});

canvas3D.addEventListener("touchend", () => {
  orbitState.pinchStartDistance = 0;
});

const renderer = new THREE.WebGLRenderer({canvas:canvas3D,antialias:true,alpha:true});
renderer.setSize(innerWidth,innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.2;
renderer.outputColorSpace = THREE.SRGBColorSpace;
window.__MOK_DBG = { get scene(){return scene;}, get camera(){return camera;}, get renderer(){return renderer;} };

// ===== IBL 環境光：令 PBR 金屬／粗糙材質有真實反射 =====
try{
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  if('environmentIntensity' in scene) scene.environmentIntensity = 0.45;
  pmrem.dispose();
  console.log('[IBL] environment ready');
}catch(err){ console.warn('[IBL] fail', err); }

// ===== GLB 角色資產（CC0 RobotExpressive，含骨骼動畫）=====
const GLB_URL = '/game/assets/Soldier.glb';
const glbState = { scene:null, clips:[], ready:false };
const gltfLoader = new GLTFLoader();
function pickClip(names){
  for(const n of names){
    const c = glbState.clips.find(k=>k.name.toLowerCase()===n.toLowerCase());
    if(c) return c;
  }
  return glbState.clips[0] || null;
}
function mountGLB(npc){
  if(!glbState.ready || !npc || npc.userData.useGLB) return;
  const ud = npc.userData;
  const model = skeletonClone(glbState.scene);
  model.traverse(o=>{ if(o.isMesh){ o.castShadow=true; o.frustumCulled=false; } });
  // 用載入時算好的標準化比例（clone 後包圍盒不可靠）
  const k = glbState.normScale || 1;
  model.scale.setScalar(k);
  model.position.y = glbState.normOffsetY || 0;
  if(ud.bodySlot) ud.bodySlot.visible = false;
  if(ud.headSlot) ud.headSlot.visible = false;
  npc.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const clip = pickClip(['Walk','Walking','Idle','Run']);
  if(clip){
    const act = mixer.clipAction(clip);
    act.play();
    act.time = Math.random()*clip.duration;
  }
  ud.glbMixer = mixer;
  ud.glbModel = model;
  ud.useGLB = true;
}
gltfLoader.load(GLB_URL, (g)=>{
  glbState.scene = g.scene;
  glbState.clips = g.animations || [];
  // 對原始模型計一次標準化比例（身高統一 1.75）
  try{
    g.scene.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(g.scene);
    const sz = new THREE.Vector3(); bb.getSize(sz);
    const k = sz.y > 0.001 ? 1.75/sz.y : 1;
    glbState.normScale = k;
    glbState.normOffsetY = -bb.min.y * k;
    console.log('[GLB] height=' + sz.y.toFixed(3) + ' k=' + k.toFixed(4));
  }catch(e){ glbState.normScale = 1; glbState.normOffsetY = 0; }
  glbState.ready = true;
  console.log('[GLB] loaded clips=' + glbState.clips.length);
  window.__MOK_GLB = glbState;
  try{ agentNPCs.forEach(npc=>mountGLB(npc)); }catch(e){ console.warn('[GLB] mount loop', e); }
  window.__MOK_NPC = agentNPCs;
}, undefined, (e)=>{ console.warn('[GLB] load failed, keep primitive fallback', e); window.__MOK_GLB_ERR = String(e && (e.message || e)); });

// ===== 後處理 Bloom：令霓虹／自發光材質產生真實光暈 =====
let composer = null, bloomPass = null;
try{
  const _rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, {type:THREE.HalfFloatType, samples:4});
  composer = new EffectComposer(renderer, _rt);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.addPass(new RenderPass(scene, camera));
  const _isMob = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  const _br = _isMob ? 0.34 : 0.5;
  bloomPass = new UnrealBloomPass(
    new THREE.Vector2(innerWidth*_br, innerHeight*_br),
    _isMob ? 0.34 : 0.46,
    0.5,
    0.90
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  window.__POST = 'bloom';
  console.log('[POST] bloom ready, mobile=' + _isMob);
}catch(e){
  console.warn('[POST] bloom fail, fallback to plain render', e);
  composer = null; window.__POST = 'plain';
}

// Lights
const ambientLight = new THREE.AmbientLight(0x112244, 1.5);
scene.add(ambientLight);
const moonLight = new THREE.DirectionalLight(0x4488cc, 2.8);
moonLight.position.set(40, 70, 20);
moonLight.castShadow = true;
moonLight.shadow.mapSize.set(2048,2048);
moonLight.shadow.camera.near=0.5;moonLight.shadow.camera.far=240;
moonLight.shadow.camera.left=-80;moonLight.shadow.camera.right=80;
moonLight.shadow.camera.top=80;moonLight.shadow.camera.bottom=-80;
moonLight.shadow.bias = -0.0006;
scene.add(moonLight);

const pointLights = [];
for(let i=0;i<6;i++){
  const pl = new THREE.PointLight(0x00aaff, 8, 20);
  pl.position.set(Math.cos(i/6*Math.PI*2)*10, 1+Math.random()*4, Math.sin(i/6*Math.PI*2)*10);
  scene.add(pl);
  pointLights.push(pl);
}

// 主角聚光燈 + 冷色輪廓補光（提升立體感同舞台感）
const heroSpot = new THREE.SpotLight(0xfff2dd, 42, 30, 0.46, 0.7, 1.2);
heroSpot.position.set(2.5, 9, 5.5);
heroSpot.target.position.set(0, 0.4, 0);
heroSpot.castShadow = true;
heroSpot.shadow.mapSize.set(1024,1024);
heroSpot.shadow.camera.near = 1;
heroSpot.shadow.camera.far = 32;
heroSpot.shadow.bias = -0.0008;
scene.add(heroSpot);
scene.add(heroSpot.target);
const rimLight = new THREE.DirectionalLight(0x66ccff, 1.8);
rimLight.position.set(-12, 7, -14);
scene.add(rimLight);

// Ground — 程序生成混凝土廣場（取代單色平面 + PolarGridHelper）
const _plaza = makePlazaTextures();
const groundMap   = _cvTexture(_plaza.map, 2, 2);
const groundEmi   = _cvTexture(_plaza.emi, 2, 2);
const groundRough = new THREE.CanvasTexture(_plaza.rough);
groundRough.wrapS = groundRough.wrapT = THREE.RepeatWrapping;
groundRough.repeat.set(2,2);
const groundGeo = new THREE.PlaneGeometry(170,170);
const groundMat = new THREE.MeshStandardMaterial({
  map:groundMap,
  emissiveMap:groundEmi,
  emissive:0xffffff,
  emissiveIntensity:0.95,
  roughnessMap:groundRough,
  roughness:0.85,
  metalness:0.45
});
const ground = new THREE.Mesh(groundGeo,groundMat);
ground.rotation.x=-Math.PI/2; ground.receiveShadow=true; scene.add(ground);

// Particles
const particlesGeo = new THREE.BufferGeometry();
const particlesCount = 800;
const posArray = new Float32Array(particlesCount*3);
for(let i=0;i<particlesCount*3;i+=3){
  posArray[i]=(Math.random()-0.5)*95;
  posArray[i+1]=Math.random()*30;
  posArray[i+2]=(Math.random()-0.5)*95;
}
particlesGeo.setAttribute('position',new THREE.BufferAttribute(posArray,3));
const particlesMat = new THREE.PointsMaterial({color:0x00ccff,size:0.065,transparent:true,opacity:0.6,blending:THREE.AdditiveBlending});
const particles = new THREE.Points(particlesGeo,particlesMat);
scene.add(particles);

// ============ 城市細節：路燈／地面光池／屋頂航空障礙燈 ============
const glowTex = new THREE.CanvasTexture(makeGlowTexture());
glowTex.colorSpace = THREE.SRGBColorSpace;
const beacons = [];
const cityProps = new THREE.Group();
scene.add(cityProps);
(function buildStreetLamps(){
  const poleGeo = new THREE.CylinderGeometry(0.11,0.15,6.2,8);
  const poleMat = new THREE.MeshStandardMaterial({color:0x2a3644,roughness:0.5,metalness:0.85});
  const headGeo = new THREE.SphereGeometry(0.34,10,10);
  const headMat = new THREE.MeshStandardMaterial({color:0xfff0d0,emissive:0xffd9a0,emissiveIntensity:1.5,roughness:0.3});
  const poolGeo = new THREE.PlaneGeometry(4.6,4.6);
  const poolMat = new THREE.MeshBasicMaterial({map:glowTex,transparent:true,opacity:0.16,blending:THREE.AdditiveBlending,depthWrite:false});
  const spots=[];
  for(const rad of [13.6,21.6,30.4]){
    for(let i=0;i<16;i++){
      const ang = i/16*Math.PI*2 + rad*0.13;
      const x = Math.cos(ang)*rad, z = Math.sin(ang)*rad;
      let bad=false;
      for(const b of BUILDINGS){
        if(Math.abs(x-b.pos[0]) < b.w/2+2.0 && Math.abs(z-b.pos[2]) < b.d/2+2.0){ bad=true; break; }
      }
      if(bad) continue;
      spots.push([x,z]);
    }
  }
  spots.forEach(function(p){
    const g=new THREE.Group();
    const pole=new THREE.Mesh(poleGeo,poleMat); pole.position.y=3.1; pole.castShadow=true; g.add(pole);
    const head=new THREE.Mesh(headGeo,headMat); head.position.y=6.24; g.add(head);
    const pool=new THREE.Mesh(poolGeo,poolMat); pool.rotation.x=-Math.PI/2; pool.position.y=0.03; g.add(pool);
    g.position.set(p[0],0,p[1]);
    cityProps.add(g);
  });
  window.__CITY_LAMPS = spots.length;
  console.log('[CITY] lamps ' + spots.length);
})();
function addRoofBeacon(x,y,z){
  const m=new THREE.Mesh(
    new THREE.SphereGeometry(0.11,8,8),
    new THREE.MeshStandardMaterial({color:0xff2a2a,emissive:0xff1010,emissiveIntensity:4,roughness:0.4})
  );
  m.position.set(x,y,z);
  cityProps.add(m); beacons.push(m);
}
BUILDINGS.forEach(function(b){
  if(b.h>2){
    const top=b.pos[1]+b.h+Math.min(1.6,b.h*0.25);
    addRoofBeacon(b.pos[0]-b.w*0.2, top, b.pos[2]+b.d*0.2);
  }
});
let _beaconT=0;
function updateCityProps(dt){
  _beaconT += dt;
  const p = (Math.sin(_beaconT*3.2)+1)*0.5;
  const inten = 0.5 + p*5.5;
  for(let i=0;i<beacons.length;i++) beacons[i].material.emissiveIntensity = inten;
}

// ============ BUILDINGS ============
const buildingMeshes = [];
BUILDINGS.forEach(b=>{
  const group = new THREE.Group();
  // Main body
  const bodyGeo = new THREE.BoxGeometry(b.w,b.h,b.d);
  const _wt = makeWindowTexture(b.color);
  const _wx = Math.max(1, Math.round(b.w/1.8)), _wy = Math.max(1, Math.round(b.h/1.6));
  const _wmap = _cvTexture(_wt.map, _wx, _wy);
  const _wemi = _cvTexture(_wt.emi, _wx, _wy);
  const bodyMat = new THREE.MeshStandardMaterial({
    map:_wmap, emissiveMap:_wemi, emissive:0xffffff, emissiveIntensity:1.65,
    roughness:0.42, metalness:0.62
  });

  const body = new THREE.Mesh(bodyGeo,bodyMat);
  body.position.y=b.h/2;body.castShadow=true;body.receiveShadow=true;
  group.add(body);
  // Neon edges
  const edgeGeo = new THREE.EdgesGeometry(bodyGeo);
  const edgeMat = new THREE.LineBasicMaterial({color:0x00ffff,transparent:true,opacity:0.4});
  const edgeLine = new THREE.LineSegments(edgeGeo,edgeMat);
  edgeLine.position.y=b.h/2;group.add(edgeLine);
  // Top glow
  const topGeo = new THREE.CylinderGeometry(0.4,0.8,0.6,8);
  const topMat = new THREE.MeshBasicMaterial({color:0x00ffff});
  const top = new THREE.Mesh(topGeo,topMat);
  top.position.y=b.h+0.01;group.add(top);
  // Ring
  const ringGeo = new THREE.TorusGeometry(Math.min(b.w,b.d)/2.5,0.16,8,20);
  const ringMat = new THREE.MeshBasicMaterial({color:0x00ffff,transparent:true,opacity:0.5});
  const ring = new THREE.Mesh(ringGeo,ringMat);
  ring.rotation.x=Math.PI/2;ring.position.y=b.h*0.7;group.add(ring);
  // Building name label
  const nameCanvas = document.createElement("canvas");
  nameCanvas.width=512;nameCanvas.height=96;
  const nctx=nameCanvas.getContext("2d");
  nctx.fillStyle="rgba(0,0,0,0.75)";nctx.beginPath();nctx.roundRect(10,10,492,76,12);nctx.fill();
  nctx.strokeStyle="#00f0ff";nctx.lineWidth=3;nctx.beginPath();nctx.roundRect(10,10,492,76,12);nctx.stroke();
  nctx.fillStyle="#00f0ff";nctx.font="bold 28px \"Courier New\",\"微軟正黑體\",monospace";nctx.textAlign="center";
  nctx.fillText((getPlayerLevel() >= (b.lv||1)) ? b.name : "???",256,58);
  const nameTex = new THREE.CanvasTexture(nameCanvas);nameTex.minFilter=THREE.LinearFilter;
  // 立體名稱標籤 - BoxGeometry 前後貼文字，360度可見
  const nameGeo = new THREE.BoxGeometry(5.6,1.12,0.18);
  const nameTexMat = new THREE.MeshBasicMaterial({map:nameTex,transparent:true,depthTest:false});
  const nameSideMat = new THREE.MeshBasicMaterial({color:0x004444,transparent:true,depthTest:false});
  // BoxGeometry 面順序: +X右, -X左, +Y上, -Y下, +Z前, -Z後
  const nameMats = [nameSideMat,nameSideMat,nameSideMat,nameSideMat,nameTexMat,nameTexMat];
  const nameLabel = new THREE.Mesh(nameGeo,nameMats);
  nameLabel.position.y=b.h+1.5;group.add(nameLabel);
  // 霓虹邊框
  const nameEdgeGeo = new THREE.EdgesGeometry(nameGeo);
  const nameEdgeLine = new THREE.LineSegments(nameEdgeGeo,new THREE.LineBasicMaterial({color:0x00ffff,transparent:true,opacity:0.5,depthTest:false}));
  nameLabel.add(nameEdgeLine);

  group.position.set(b.pos[0],b.pos[1],b.pos[2]);
  group.userData = {name:b.name,desc:b.desc,isBuilding:true,lv:(b.lv||1)};
  group.visible = (getPlayerLevel() >= (b.lv||1));
  scene.add(group);
  buildingMeshes.push(group);
});

// ===== 2026-11-30 CC0 城市資產（來源 github.com/kayquer/kit-cidade-lowpoly，授權 CC0-1.0）=====
// 取代原本純方塊本體；載入失敗保留方塊作 fallback，不會白畫面
const CITY_GLB = {
  '🎮 遊戲入口':'centro_tecnologia.glb',
  '🔌 商用AI接入':'escritorio.glb',
  '🤖 個人AI工具':'predio_apartamentos.glb',
  '💘 男性情感':'hotel.glb',
  '🔮 玄學':'monumento.glb',
  '👥 人力資源':'biblioteca.glb',
  '💇 理髮·髮變鑽石':'loja_esquina.glb',
  '🧺 小商販':'casa_sobrado.glb',
  '👼 金主天使投資':'banco.glb',
  '🍜 飲食業':'restaurante.glb',
  '📜 生意頂讓':'fabrica.glb',
  '🧓 銀髮市場':'hospital.glb',
  '👑 MOKAGI總部':'predio_alto.glb'
};
const cityLoader = new GLTFLoader();
let _cityGLBDone = 0, _cityGLBFail = 0;
function _cityFail(err2) {
  _cityGLBFail++;
  console.warn('[CITYGLB] fail', err2);
  window.__CITY_GLB_FAIL = _cityGLBFail;
}
function deOverlapCity(){
  const items = [];
  buildingMeshes.forEach(function(g){
    if(!g.isGroup || !g.userData || !g.userData.isBuilding) return;
    if(!g.userData.hw) return;
    items.push(g);
  });
  let moved = 0;
  for(let it=0; it<60; it++){
    let any = false;
    for(let i=0;i<items.length;i++){
      for(let j=i+1;j<items.length;j++){
        const A=items[i], B=items[j];
        const dx = B.position.x - A.position.x;
        const dz = B.position.z - A.position.z;
        const ox = (A.userData.hw + B.userData.hw) - Math.abs(dx);
        const oz = (A.userData.hd + B.userData.hd) - Math.abs(dz);
        if(ox <= 0.25 || oz <= 0.25) continue;
        if(ox < oz){
          const push = (ox + 0.7) * 0.5 * (dx < 0 ? -1 : 1);
          A.position.x -= push; B.position.x += push;
        } else {
          const push = (oz + 0.7) * 0.5 * (dz < 0 ? -1 : 1);
          A.position.z -= push; B.position.z += push;
        }
        any = true; moved++;
      }
    }
    if(!any) break;
  }
  items.forEach(function(g){
    const bd = BUILDINGS.find(function(x){ return x.name === g.userData.name; });
    if(bd){ bd.pos[0] = g.position.x; bd.pos[2] = g.position.z; }
  });
  console.log('[CITY] deoverlap done moves=' + moved);
  window.__CITY_LAYOUT = 'done:' + moved;
}

function mountBuildingGLB(group, b){
  const file = CITY_GLB[b.name];
  if(!file) return;
  cityLoader.load('/game/assets/city/'+file, function(g){
    try{
      const root = g.scene;
      root.traverse(function(o){ if(o.isMesh){ o.castShadow = true; o.receiveShadow = true; } });
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = new THREE.Vector3(); box.getSize(size);
      if(!(size.y > 0.0001)) throw new Error('zero height');
      let s = b.h / size.y;
      s = Math.min(s, (b.w*3.00)/Math.max(size.x,0.0001), (b.d*3.00)/Math.max(size.z,0.0001));
      root.scale.setScalar(s);
      root.updateMatrixWorld(true);
      const box2 = new THREE.Box3().setFromObject(root);
      const ctr = new THREE.Vector3(); box2.getCenter(ctr);
      root.position.x -= ctr.x; root.position.z -= ctr.z; root.position.y -= box2.min.y;
      group.add(root);
      const ch = group.children;
      if(ch[0] && ch[0].isMesh) ch[0].visible = false;
      if(ch[1] && ch[1].isLineSegments) ch[1].visible = false;
      if(ch[3] && ch[3].isMesh && ch[3].geometry && ch[3].geometry.type === 'TorusGeometry') ch[3].visible = false;
      group.userData.hw = (box2.max.x-box2.min.x)/2;
      group.userData.hd = (box2.max.z-box2.min.z)/2;
      _cityGLBDone++;
      window.__CITY_GLB = _cityGLBDone;
      if(_cityGLBDone === BUILDINGS.length) deOverlapCity();
      console.log('[CITYGLB] '+file+' s='+s.toFixed(3));
    } catch (err3) {
      _cityFail(err3);
    }
  }, undefined, _cityFail);
}
BUILDINGS.forEach(function(b){
  const g = buildingMeshes.filter(function(x){ return x.isGroup && x.userData && x.userData.name === b.name; })[0];
  if(g) mountBuildingGLB(g, b);
});

// Billboards (廣告牌)
BILLBOARDS.forEach(b=>{
  const canvas = document.createElement('canvas');
  canvas.width=256;canvas.height=64;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='rgba(0,0,0,0.7)';ctx.fillRect(0,0,256,64);
  ctx.strokeStyle='#00ffff';ctx.lineWidth=2;ctx.strokeRect(2,2,252,60);
  ctx.fillStyle='#00ffff';ctx.font='bold 26px "Courier New",monospace';ctx.textAlign='center';
  ctx.fillText(b.text,128,38);
  const tex = new THREE.CanvasTexture(canvas);tex.minFilter=THREE.LinearFilter;
  const geo = new THREE.BoxGeometry(3,0.75,0.15);
  const textMat = new THREE.MeshBasicMaterial({map:tex,transparent:true});
  const sideMat = new THREE.MeshBasicMaterial({color:0x006666});
  const edgeMat2 = new THREE.MeshBasicMaterial({color:0x003333});
  const mats = [sideMat,sideMat,edgeMat2,edgeMat2,textMat,textMat];
  const edgeLineMat = new THREE.LineBasicMaterial({color:0x00ffff,transparent:true,opacity:0.6});
  // 主廣告牌
  const board1 = new THREE.Mesh(geo,mats);
  board1.position.set(b.pos[0],b.pos[1],b.pos[2]);
  board1.rotation.y=b.rot;
  board1.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo),edgeLineMat));
  board1.userData = {name:'廣告版',desc:b.text,isBuilding:true};
  scene.add(board1);buildingMeshes.push(board1);
});

// ============ AGENT NPCS ============
const agentNPCs = [];
function createAgentNPC(agentData,x,z){
  const name=agentData.name;
  const agentColor=agentData.color||0x00ffcc;
  const group = new THREE.Group();
  // Body - agent color tint
  const bodyGeo = new THREE.CylinderGeometry(0.25,0.35,1.2,8);
  const bodyColor=new THREE.Color(agentColor).multiplyScalar(0.4).getHex();
  const bodyMat = new THREE.MeshStandardMaterial({color:bodyColor,roughness:0.4,metalness:0.6});
  const body = new THREE.Mesh(bodyGeo,bodyMat);body.position.y=0.7;body.castShadow=true;group.add(body);
  // Head
  const headGeo = new THREE.SphereGeometry(0.28,12,12);
  const headMat = new THREE.MeshStandardMaterial({color:0xffe4c4,roughness:0.5});
  const head = new THREE.Mesh(headGeo,headMat);head.position.y=1.45;head.castShadow=true;group.add(head);
  // Glow ring - agent color
  const glowGeo = new THREE.TorusGeometry(0.4,0.03,8,16);
  const glowMat = new THREE.MeshBasicMaterial({color:agentColor,transparent:true,opacity:0.7});
  const glow = new THREE.Mesh(glowGeo,glowMat);glow.rotation.x=Math.PI/2;glow.position.y=0.1;group.add(glow);
  // Label Sprite (always faces camera - 文字有厚度不消失)
  const agentMeta = AGENTS_DATA.find(a=>a.name===name)||{icon:"🤖",post:"統治者",color:0x00ffcc};
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width=512;labelCanvas.height=148;
  const lctx=labelCanvas.getContext('2d');
  // 半透明深色背景 - 文字厚度感
  lctx.fillStyle='rgba(5,5,15,0.85)';
  const r=16;lctx.beginPath();lctx.moveTo(r,0);lctx.lineTo(512-r,0);lctx.quadraticCurveTo(512,0,512,r);lctx.lineTo(512,148-r);lctx.quadraticCurveTo(512,148,512-r,148);lctx.lineTo(r,148);lctx.quadraticCurveTo(0,148,0,148-r);lctx.lineTo(0,r);lctx.quadraticCurveTo(0,0,r,0);lctx.fill();
  // 霓虹邊框
  lctx.strokeStyle=toCSSColor(agentMeta.color);lctx.lineWidth=4;lctx.stroke();
  // 內發光邊框
  lctx.strokeStyle='rgba(255,255,255,0.3)';lctx.lineWidth=1;lctx.stroke();
  // Icon 大字
  lctx.font="bold 50px 'Segoe UI Emoji','Apple Color Emoji','Noto Color Emoji',sans-serif";lctx.textAlign='center';
  lctx.fillText(agentMeta.icon,256,58);
  // 名字 (大)
  lctx.fillStyle=toCSSColor(agentMeta.color);lctx.font="bold 34px 'Courier New',monospace";lctx.textAlign='center';
  lctx.fillText(name,256,90);
  // Post 副標題
  lctx.fillStyle='rgba(200,220,255,0.9)';lctx.font="22px '微軟正黑體','Noto Sans TC',sans-serif";
  lctx.fillText(agentMeta.post,256,120);
  const labelTex = new THREE.CanvasTexture(labelCanvas);labelTex.minFilter=THREE.LinearFilter;
  const labelSpriteMat = new THREE.SpriteMaterial({map:labelTex,transparent:true,depthTest:false,depthWrite:false});
  const labelSprite = new THREE.Sprite(labelSpriteMat);
  labelSprite.scale.set(2.8,0.7,1);labelSprite.position.y=2.2;
  labelSprite.renderOrder=999;
  group.add(labelSprite);

  group.position.set(x,0,z);
  group.userData = {name:name,isAgent:true,walkAngle:Math.random()*Math.PI*2,walkSpeed:0.3+Math.random()*0.5,walkTimer:Math.random()*5,bodySlot:group.children[0],headSlot:group.children[1],glow:group.children[2],useGLB:false};
  scene.add(group);
  agentNPCs.push(group);
  if(glbState.ready) mountGLB(group);
  return group;
}

function spawnAgents(){
  agentNPCs.forEach(a=>scene.remove(a));
  agentNPCs.length=0;
  const lv = getPlayerLevel();
  const visibleAgents = AGENTS_DATA.filter(a => (a.lv||1) <= lv);
  // 城市感散落：集中在中央廣場周圍，不重疊建築物
  const spawnSpots=[{x:3.2,z:6.4},{x:-12.8,z:-9.6},{x:16,z:-12.8},{x:-22.4,z:16},{x:-8,z:24},{x:11.2,z:-24},{x:25.6,z:4.8},{x:-28.8,z:-6.4},{x:19.2,z:19.2}];
  visibleAgents.forEach((agent,i)=>{
    const spot=spawnSpots[i]||{x:(Math.random()-0.5)*40,z:(Math.random()-0.5)*40};
    createAgentNPC(agent,spot.x,spot.z);
  });
  onlineCount.textContent = '👥 '+visibleAgents.length+' 位統治者在線';
}
spawnAgents();
window.__THREE = THREE;
window.__DBG = { scene:scene, camera:camera, renderer:renderer, buildings:BUILDINGS, agents:agentNPCs, orbit:orbitState, focus:focusState, focusOn:focusOn, clearFocus:clearFocus };

// 🔥 玩家升級後刷新地圖顯示（建築物 + AGENTS 依等級解鎖）
function refreshWorldVisibility(){
  const lv = getPlayerLevel();
  buildingMeshes.forEach(g=>{
    if(g.userData && g.userData.lv !== undefined){
      g.visible = lv >= g.userData.lv;
    }
  });
  spawnAgents();
}


// ============ RAYCASTER ============
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let hoveredObj = null;

function getIntersections(e){
  mouse.x = (e.clientX / innerWidth)*2-1;
  mouse.y = -(e.clientY / innerHeight)*2+1;
  raycaster.setFromCamera(mouse,camera);
  const targets = [...agentNPCs,...buildingMeshes];
  return raycaster.intersectObjects(targets,true);
}

// ============ CHAT SYSTEM ============
let socket = null;
function initSocket(){
  try{
    socket = io(window.location.origin,{transports:['polling'],reconnection:true,reconnectionAttempts:5});  // [修 2026-10-05 mokagi說明] 服務端已停用 websocket，只走 polling
    socket.on('connect',()=>console.log('✅ SocketIO 已連線'));
    socket.on('connect_error',(err)=>{console.warn('⚠️ SocketIO 連線失敗，切換 HTTP API：',err.message);});
    socket.on('disconnect',(reason)=>{console.log('🔌 SocketIO 離線：',reason);});
    let _st='',_sr='',_sa='';
    socket.on('chat_stream',(event)=>{
      if(event.type==='think'){_st+=event.content;}
      else if(event.type==='reply'){_sr+=event.content;}
      else if(event.type==='done'){
        chatLoading.classList.remove('show');
        let th=_st?'<div class="think">'+_st+'</div>':'';
        if(_sr)addChatMessage('agent',_sr,th);
        if(_sa)chatAgentName.textContent='🤖 '+_sa;
        _st='';_sr='';_sa='';
      }
      if(event.agent)_sa=event.agent;
    });
    socket.on('chat_error',()=>{chatLoading.classList.remove('show');addChatMessage('agent','⚠️ 連接中斷，請稍後再試...');});
  }catch(e){console.log('Socket offline');socket=null;}
}
initSocket();

function sendChatMessage(msg){
  if(!msg.trim()) return;
  // 🔥 對話前需先贏一場遊戲
  state.pendingChatMsg=msg;
  chatInput.value='';
  chatPanel.classList.remove('open');
  addChatMessage('agent','⚔️ 想跟我聊天？先打贏我再說！來場格鬥吧～');
  startBattle(state.currentInteractAgent);
}

function _doSendChatMessage(msg){
  addChatMessage('user',msg);
  saveChatHistory(state.currentInteractAgent);
  chatLoading.classList.add('show');
  chatPanel.classList.add('open');
  if(socket&&socket.connected){
    socket.emit('chat_message',{
      message:msg,
      agent:state.currentInteractAgent||'客服',
      user_id:((window.mokIdentity&&window.mokIdentity())||localStorage.getItem('mokagi_user_id')||('guest:'+Date.now().toString(16))),
      url:window.location.href
    });
  }else{
    // 🔥 HTTP API 備援：直接呼叫 LLM（不依賴 SocketIO）
    const userId = ((window.mokIdentity&&window.mokIdentity())||localStorage.getItem('mokagi_user_id')||('guest:'+Date.now().toString(16)));
    const agentName = state.currentInteractAgent||'客服';
    // 🔥 雙通道備援：先試同源 API，再試獨立埠口 5001
    const tryFetch = (url) => fetch(url,{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({message:msg,agent:agentName,user_id:userId})
    }).then(r=>r.json());
    
    tryFetch('/api/game/chat').catch(()=>{
      return tryFetch(`http://${window.location.hostname}:5001/chat`);
    }).then(data=>{
      chatLoading.classList.remove('show');
      const thinkHtml=data.think?'<div class="think">'+data.think+'</div>':'';
      addChatMessage('agent',data.reply||'（思考中…請稍候）',thinkHtml);
      if(data.agent) chatAgentName.textContent='🤖 '+data.agent;
    }).catch(()=>{
      chatLoading.classList.remove('show');
      addChatMessage('agent','⚠️ 連線失敗，請確認伺服器已啟動。稍後再試～');
    });
  }
}

function addChatMessage(role,content,thinkHtml=''){
  const div = document.createElement('div');
  div.className = 'chat-msg '+role;
  div.innerHTML = thinkHtml + content.replace(/\n/g,'<br>');
  chatMessages.appendChild(div);
  chatMessages.scrollTop = chatMessages.scrollHeight;
  // 🔥 儲存對話記錄
  if(state.currentInteractAgent) saveChatHistory(state.currentInteractAgent);
}

// ============ CHAT HISTORY LOCALSTORAGE ============
function saveChatHistory(agentName){
  const msgs=[];
  chatMessages.querySelectorAll('.chat-msg').forEach(el=>{
    const role=el.classList.contains('user')?'user':'agent';
    msgs.push({role:role,html:el.innerHTML});
  });
  lsSet('chat_'+agentName,msgs);
}
function loadChatHistory(agentName){
  const msgs=lsGet('chat_'+agentName,[]);
  msgs.forEach(m=>{
    const div=document.createElement('div');
    div.className='chat-msg '+m.role;
    div.innerHTML=m.html;
    chatMessages.appendChild(div);
  });
  if(msgs.length>0) chatMessages.scrollTop=chatMessages.scrollHeight;
}

function openChat(agentName){
  state.currentInteractAgent = agentName;
  chatAgentName.textContent = '🤖 '+agentName;
  chatMessages.innerHTML='';
  chatPanel.classList.add('open');
  chatInput.focus();
  interactMenu.classList.remove('show');
  // 🔥 載入歷史對話
  loadChatHistory(agentName);
  if(chatMessages.children.length===0){
    const agentData = AGENTS_DATA.find(a => a.name === agentName);
    const welcomeMsg = agentData && agentData.welcome ? agentData.welcome : ('你好！我是 '+agentName+'，這個行業入口歸我統治…想挑戰我嗎？');
    addChatMessage('agent', welcomeMsg);
  }
}

function closeChat(){
  chatPanel.classList.remove('open');
  state.currentInteractAgent = null;
}

// ============ BATTLE SYSTEM ============
const battleCtx = battleCanvas.getContext('2d');
let battleAnimFrame = null;

function drawBattleArena(){
  const w = battleCanvas.width = battleCanvas.offsetWidth * (devicePixelRatio||1);
  const h = battleCanvas.height = battleCanvas.offsetHeight * (devicePixelRatio||1);
  battleCtx.setTransform(1,0,0,1,0,0);
  battleCtx.scale(devicePixelRatio||1,devicePixelRatio||1);
  const cw = battleCanvas.offsetWidth, ch = battleCanvas.offsetHeight;

  // Background grid
  battleCtx.fillStyle='rgba(0,5,15,0.95)';
  battleCtx.fillRect(0,0,cw,ch);
  battleCtx.strokeStyle='rgba(0,255,255,0.08)';
  battleCtx.lineWidth=1;
  for(let x=0;x<cw;x+=40){battleCtx.beginPath();battleCtx.moveTo(x,0);battleCtx.lineTo(x,ch);battleCtx.stroke();}
  for(let y=0;y<ch;y+=40){battleCtx.beginPath();battleCtx.moveTo(0,y);battleCtx.lineTo(cw,y);battleCtx.stroke();}

  // Player (left)
  const px=cw*0.22, py=ch*0.5;
  // 🔥 玩家被擊中閃光
  const nowT=Date.now();
  if(state.hitFlashSide==="player"&&(nowT-state.hitFlashTime)<250){
    battleCtx.fillStyle="rgba(255,80,80,"+(0.5*(1-(nowT-state.hitFlashTime)/250))+")";
    battleCtx.fillRect(0,0,cw*0.44,ch);
  }
  drawFighter(battleCtx,px,py,0.8,"#00f0ff","你",state.playerHP);
  // Enemy (right)
  const ex=cw*0.78, ey=ch*0.5;
  // 🔥 敵人被擊中閃光
  if(state.hitFlashSide==="enemy"&&(nowT-state.hitFlashTime)<250){
    battleCtx.fillStyle="rgba(255,80,80,"+(0.5*(1-(nowT-state.hitFlashTime)/250))+")";
    battleCtx.fillRect(cw*0.56,0,cw*0.44,ch);
  }
  drawFighter(battleCtx,ex,ey,0.8,"#ff2d78",state.currentInteractAgent||"對手",state.enemyHP);
  // 🔥 反擊閃電特效
  if((nowT-state.counterFlashTime)<400){
    const alpha=1-(nowT-state.counterFlashTime)/400;
    battleCtx.strokeStyle="rgba(0,255,255,"+alpha+")";
    battleCtx.lineWidth=3;
    battleCtx.shadowColor="rgba(0,255,255,"+alpha+")";
    battleCtx.shadowBlur=20;
    battleCtx.beginPath();
    const midX=(px+ex)/2, midY=(py+ey)/2;
    battleCtx.moveTo(px+20,py-10);
    battleCtx.lineTo(midX-10+(Math.random()-0.5)*30,midY-15+(Math.random()-0.5)*20);
    battleCtx.lineTo(midX+10+(Math.random()-0.5)*30,midY+10+(Math.random()-0.5)*20);
    battleCtx.lineTo(ex-20,ey-10);
    battleCtx.stroke();
    battleCtx.shadowBlur=0;
    // 火花粒子
    for(let i=0;i<5;i++){
      const t=i/5;
      const sx=px+20+(ex-px-40)*t, sy=py-10+(ey-py)*t;
      battleCtx.fillStyle="rgba(255,255,200,"+alpha+")";
      battleCtx.beginPath();
      battleCtx.arc(sx+(Math.random()-0.5)*20,sy+(Math.random()-0.5)*20,2+Math.random()*3,0,Math.PI*2);
      battleCtx.fill();
    }
  }
  // 🔥 滑動軌跡
  if(state.swipeTrail&&(nowT-state.swipeTrail.time)<300){
    const ta=1-(nowT-state.swipeTrail.time)/300;
    battleCtx.strokeStyle="rgba(255,255,255,"+ta+")";
    battleCtx.lineWidth=3;
    battleCtx.shadowColor="rgba(255,255,255,"+ta+")";
    battleCtx.shadowBlur=10;
    battleCtx.beginPath();
    battleCtx.moveTo(state.swipeTrail.x1,state.swipeTrail.y1);
    battleCtx.lineTo(state.swipeTrail.x2,state.swipeTrail.y2);
    battleCtx.stroke();
    battleCtx.shadowBlur=0;
  }
}

function drawFighter(ctx,x,y,scale,color,name,hp){
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(scale,scale);
  // Body glow
  const gradient = ctx.createRadialGradient(0,0,10,0,0,50);
  gradient.addColorStop(0,color+'44');gradient.addColorStop(1,'transparent');
  ctx.fillStyle=gradient;ctx.beginPath();ctx.arc(0,0,50,0,Math.PI*2);ctx.fill();
  // Body
  ctx.fillStyle='#1a1a2e';ctx.strokeStyle=color;ctx.lineWidth=2;
  ctx.beginPath();ctx.roundRect(-15,-40,30,55,8);ctx.fill();ctx.stroke();
  // Head
  ctx.fillStyle='#ffe4c4';ctx.strokeStyle=color;ctx.lineWidth=1.5;
  ctx.beginPath();ctx.arc(0,-52,16,0,Math.PI*2);ctx.fill();ctx.stroke();
  // Eyes
  ctx.fillStyle=color;ctx.beginPath();ctx.arc(-5,-55,3,0,Math.PI*2);ctx.fill();
  ctx.beginPath();ctx.arc(5,-55,3,0,Math.PI*2);ctx.fill();
  // HP indicator
  ctx.fillStyle='#fff';ctx.font='bold 15px monospace';ctx.textAlign='center';
  ctx.fillText('HP:'+hp,0,20);
  // Name
  ctx.fillStyle=color;ctx.font='bold 17px monospace';
  ctx.fillText(name,0,-70);
  ctx.restore();
}

// 🔥 玩家lv = 總升級點數（已花費 + 未花費），最低為 1
function getPlayerLevel(){
  const base = {normalDmg:1, blockDmg:1, counterDmg:1, hp:11};
  const p = state.playerStats;
  const spent = (p.normalDmg-base.normalDmg) + (p.blockDmg-base.blockDmg) + (p.counterDmg-base.counterDmg) + (p.hp-base.hp);
  return Math.max(1, spent + (p.skillPoints||0));
}

function startBattle(agentName){
  state.mode='battle';
  state.currentInteractAgent = agentName;
  // 🔥 從 AGENTS_DATA 讀取該 agent 獨特戰鬥數值
  const ad = AGENTS_DATA.find(a=>a.name===agentName) || AGENTS_DATA[0] || {};
  state.battleAtkInterval = ad.atkInterval ?? 1.0;
  state.battleAtkSpeed = (ad.atkSpeed ?? 0.3) * 2;
  state.battleCounterRate = ad.counterRate ?? 0.25;
  state.battleNormalDmg = ad.normalDmg ?? 2;
  state.battleBlockDmg = ad.blockDmg ?? 1;
  state.battleCounterDmg = ad.counterDmg ?? 3;
  state.battleHP = (ad.hp ?? 10) * 2 * getPlayerLevel();
  state.battleTime = 10; // 🔥 固定10秒
  state.playerHP=state.playerStats.hp;state.enemyHP=state.battleHP;
  state.battleTimer=state.battleTime;state.battleActive=true;
  state.lastMove=null;state.lastMoveTime=0;
  state.enemyLastMove=null;state.enemyLastMoveTime=0;
  state.blockHeld=false;

  interactMenu.classList.remove('show');
  chatPanel.classList.remove('open');
  battleOverlay.classList.add('active');
  battleResult.className='';
  battleResult.textContent='';
  battlePlayerName.textContent='你';
  battleEnemyName.textContent=agentName;
  battlePlayerHP.style.width='100%';
  battleEnemyHP.style.width='100%';
  battleTimerEl.textContent=String(state.battleTime);
  battleLog.textContent='⚔️ 戰鬥開始！';
  updateBattleHP();

  if(battleAnimFrame) cancelAnimationFrame(battleAnimFrame);
  drawBattleArena();

  // 🔥 分離計時器與敵人攻擊排程
  if(state.battleTimerInterval) clearInterval(state.battleTimerInterval);
  if(state.enemyAtkInterval) clearInterval(state.enemyAtkInterval);
  state.battleTimerInterval = setInterval(()=>{
    if(!state.battleActive) return;
    state.battleTimer--;
    battleTimerEl.textContent = state.battleTimer;
    if(state.battleTimer<=10) battleTimerEl.style.color='#ff4444';
    if(state.battleTimer<=0){endBattle('timeout');return;}
    // Enemy AI
    // 🔥 每 atkInterval 秒，以 atkSpeed 機率觸發敵人攻擊
    // 🔥 敵人攻擊命中判定：未反擊則扣血
    if(state.enemyLastMove&&state.enemyLastMove!=="block"&&(Date.now()-state.enemyLastMoveTime)>1200){state.playerHP-=state.battleNormalDmg;triggerShake("hit");battleLog.textContent="💢 "+state.currentInteractAgent+" 的 "+moveLabel(state.enemyLastMove)+" 擊中了你！(-"+state.battleNormalDmg+")";state.enemyLastMove=null;state.hitFlashTime=Date.now();state.hitFlashSide="player";updateBattleHP();if(state.playerHP<=0){endBattle("lose");return;}}
    if(state.enemyLastMove==="block"&&(Date.now()-state.enemyLastMoveTime)>2000){state.enemyLastMove=null;}
    // 🔥 敵方攻擊由 enemyAtkInterval 排程觸發（已移除機率判斷）
    drawBattleArena();
  }, 1000);

  // 🔥 敵人攻擊排程：atkSpeed = 每秒攻擊次數
  const enemyInterval = Math.max(300, 1000/state.battleAtkSpeed);
  state.enemyAtkInterval = setInterval(()=>{
    if(!state.battleActive) return;
    if(!state.enemyLastMove){
      const moves = ["up","down","left","right","block"];
      const enemyMove = moves[Math.floor(Math.random()*moves.length)];
      state.enemyLastMove = enemyMove;
      state.enemyLastMoveTime = Date.now();
      battleLog.textContent = "👊 "+state.currentInteractAgent+" 使出 "+moveLabel(enemyMove)+"！";
      drawBattleArena();
    }
  }, enemyInterval);
}

function moveLabel(m){return {up:'⬆上攻',down:'⬇下攻',left:'⬅左攻',right:'➡右攻',block:'🛡格擋'}[m]||m;}

function playerMove(move){
  if(!state.battleActive) return;
  const now = Date.now();

  if(move==='block'){
    state.blockHeld=true;
    state.lastMove='block';
    state.lastMoveTime=now;
    battleLog.textContent='🛡 格擋中...';
    return;
  }

  // Check counter
  if(state.enemyLastMove && (now-state.enemyLastMoveTime)<1200){
    const counterMap = {up:'down',down:'up',left:'right',right:'left'};
    if(counterMap[move]===state.enemyLastMove){
      // Counter success!
      state.enemyHP -= state.playerStats.counterDmg;
      battleLog.textContent="⚡ 反擊成功！"+moveLabel(move)+" 剋制 "+moveLabel(state.enemyLastMove)+"！(-"+state.playerStats.counterDmg+")";
      state.hitFlashTime=Date.now();state.hitFlashSide="enemy";state.counterFlashTime=Date.now();
      flashBattle("counter");
    }else{
      // Normal hit
      if(state.enemyLastMove==="block"){state.enemyHP-=state.playerStats.blockDmg;battleLog.textContent="💥 擊中格擋！(-"+state.playerStats.blockDmg+")";triggerShake("block");state.hitFlashTime=Date.now();state.hitFlashSide="enemy";}
      else{state.enemyHP-=state.playerStats.normalDmg;battleLog.textContent="💥 "+moveLabel(move)+"！(-"+state.playerStats.normalDmg+")";triggerShake("hit");flashBattle("hit");state.hitFlashTime=Date.now();state.hitFlashSide="enemy";}
    }
    state.enemyLastMove=null;
  }else{
    state.enemyHP -= state.playerStats.normalDmg;
    battleLog.textContent = "💥 "+moveLabel(move)+"！(-"+state.playerStats.normalDmg+")";
    triggerShake("hit");flashBattle("hit");
    state.hitFlashTime=Date.now();state.hitFlashSide="enemy";
  }

  state.lastMove=move;state.lastMoveTime=now;
  updateBattleHP();
  drawBattleArena();

  if(state.enemyHP<=0){endBattle('win');return;}
  if(state.playerHP<=0){endBattle('lose');return;}

  // Enemy counter-chance
  setTimeout(()=>{
    if(!state.battleActive) return;
    if(Math.random()<state.battleCounterRate){
      const moves=['up','down','left','right'];
      const em=moves[Math.floor(Math.random()*moves.length)];
      const counterMap={up:'down',down:'up',left:'right',right:'left'};
      if(state.blockHeld){state.playerHP-=state.battleBlockDmg;triggerShake("block");battleLog.textContent="🛡 格擋敵方攻擊！(-"+state.battleBlockDmg+")";state.hitFlashTime=Date.now();state.hitFlashSide="player";}else if(counterMap[em]===move){state.playerHP-=state.battleCounterDmg;triggerShake("counter");flashBattle("counter");battleLog.textContent="💢 被反擊！(-"+state.battleCounterDmg+")";state.hitFlashTime=Date.now();state.hitFlashSide="player";state.counterFlashTime=Date.now();}
      else{state.playerHP-=state.battleNormalDmg;triggerShake("hit");battleLog.textContent="💢 "+state.currentInteractAgent+" "+moveLabel(em)+"！(-"+state.battleNormalDmg+")";state.hitFlashTime=Date.now();state.hitFlashSide="player";}
      updateBattleHP();drawBattleArena();
      if(state.playerHP<=0) endBattle('lose');
    }
  },600+Math.random()*800);
}

function updateBattleHP(){
  const pctP = Math.max(0, (state.playerHP/state.playerStats.hp)*100);
  const pctE = Math.max(0, (state.enemyHP/state.battleHP)*100);
  battlePlayerHP.style.width = pctP+'%';
  battleEnemyHP.style.width = pctE+'%';
  if(state.playerHP<=3) battlePlayerHP.style.background='linear-gradient(90deg,#ff4444,#ff8800)';
  if(state.enemyHP<=3) battleEnemyHP.style.background='linear-gradient(90deg,#ff4444,#ff8800)';
}

function flashBattle(type){
  const arena = document.getElementById("battle-arena");
  if(type==="counter"){
    // 🔥 反擊特效：青藍色強烈光芒 + 多段閃爍
    arena.style.boxShadow = "0 0 160px rgba(0,255,255,0.95), 0 0 60px rgba(0,200,255,0.6) inset";
    arena.style.borderColor = "#00ffff";
    setTimeout(()=>{arena.style.boxShadow="0 0 100px rgba(0,255,255,0.4)";},150);
    setTimeout(()=>{arena.style.boxShadow="0 0 160px rgba(0,255,255,0.9)";},250);
    setTimeout(()=>{arena.style.boxShadow="0 0 80px rgba(255,45,120,0.2)"; arena.style.borderColor="var(--pink)";},500);
  }else{
    arena.style.boxShadow = "0 0 120px rgba(255,45,120,0.7)";
    arena.style.borderColor = "#ff6688";
    setTimeout(()=>{arena.style.boxShadow="0 0 80px rgba(255,45,120,0.2)"; arena.style.borderColor="var(--pink)";},300);
  }
  // 🔥 震動由 triggerShake 統一處理
}

function endBattle(result){
  state.battleActive=false;
  if(state.battleTimerInterval){clearInterval(state.battleTimerInterval);state.battleTimerInterval=null;}
  if(state.enemyAtkInterval){clearInterval(state.enemyAtkInterval);state.enemyAtkInterval=null;}
  battleTimerEl.style.color='var(--gold)';

  if(result==='win'){
    state.score.wins++;
    state.playerStats.skillPoints++;
    battleResult.className='win';battleResult.textContent='🏆 勝利！(+1點數)';
    battleLog.textContent='🎉 你擊敗了 '+state.currentInteractAgent+'！獲得 1 點技能點數！';
  }else if(result==='lose'){
    state.score.losses++;
    battleResult.className='lose';battleResult.textContent='💀 戰敗';
    battleLog.textContent='😞 被 '+state.currentInteractAgent+' 擊敗了...';
  }else{
    if(state.playerHP>state.enemyHP){state.score.wins++;battleResult.className='win';battleResult.textContent='🏆 勝利！(判定)';}
    else if(state.enemyHP>state.playerHP){state.score.losses++;battleResult.className='lose';battleResult.textContent='💀 戰敗(判定)';}
    else{battleResult.className='win';battleResult.textContent='🤝 平手！';}
  }
  lsSet('score',state.score);
  lsSet('player_stats',state.playerStats);
  updateScoreDisplay();
  drawBattleArena();

  setTimeout(()=>{
    battleOverlay.classList.remove('active');
    battleResult.className='';battleResult.textContent='';
    state.mode='game';
    if(result==='win') refreshWorldVisibility(); // 🔥 升級後刷新地圖
    // 🔥 對話挑戰：無論勝敗都回答提問，只有戰後台詞不同
    if(state.pendingChatMsg){
      const playerWon = result==='win' || (result!=='lose' && state.playerHP>=state.enemyHP);
      if(playerWon){
        addChatMessage('agent','🏆 好吧你贏了…我這就回答你！');
      }else{
        addChatMessage('agent','💀 哼…算你狠！但本小姐言出必行，回答你吧…');
      }
      _doSendChatMessage(state.pendingChatMsg);
      state.pendingChatMsg=null;
    }
    if(state.playerStats.skillPoints>0) showUpgradePanel();
  },2500);
}


// ============ START OVERLAY ZONES ============
let currentZone = null;
const zones = startOverlay.querySelectorAll('.zone');

zones.forEach(zone=>{
  zone.addEventListener('click',(e)=>{
    e.stopPropagation();
    const zn = zone.dataset.zone;
    currentZone = zn;
    zone.classList.add('flash');
    setTimeout(()=>zone.classList.remove('flash'),200);

    // Show smart shortcut if exists
    const smart = getSmartShortcutInfo();
    if(smart && smart.zone===zn){
      // Show smart shortcut near click
      showSmartShortcut(e.clientX,e.clientY,smart);
    }

    // Show menu
    zoneIndicator.textContent = '📍 '+({top:'上方',bottom:'下方',left:'左方',right:'右方',center:'中央'})[zn];
    startMenu.classList.add('show');
    positionMenu(e.clientX,e.clientY);
  });
});

function positionMenu(x,y){
  const menu = startMenu;
  const mw = 260, mh = 200;
  let lx = Math.max(10,Math.min(x-mw/2,innerWidth-mw-10));
  let ly = Math.max(10,Math.min(y-mh/2,innerHeight-mh-10));
  menu.style.left=lx+'px';menu.style.top=ly+'px';
  menu.style.transform='none';
}

function showSmartShortcut(x,y,smart){
  smartLink.href = smart.url;
  smartLink.textContent = smart.label;
  smartShortcut.classList.add('show');
  smartShortcut.style.left = Math.min(x,innerWidth-180)+'px';
  smartShortcut.style.top = Math.min(y-60,innerHeight-80)+'px';
  // Hide after 5 sec
  clearTimeout(smartShortcut._timeout);
  smartShortcut._timeout = setTimeout(()=>smartShortcut.classList.remove('show'),5000);
}

// Start menu buttons
$('btn-start').addEventListener('click',(e)=>{
  e.preventDefault();
  if(currentZone) recordZoneClick(currentZone,'start');
  startMenu.classList.remove('show');
  transitionToGame();
});

$('btn-business').addEventListener('click',(e)=>{
  e.preventDefault();
  if(currentZone) recordZoneClick(currentZone,'business');
  startMenu.classList.remove('show');
  doTransition(()=>{window.location.href='https://64071181.github.io/';});
});

$('btn-pay').addEventListener('click',(e)=>{
  e.preventDefault();
  if(currentZone) recordZoneClick(currentZone,'pay');
  startMenu.classList.remove('show');
  doTransition(()=>{window.location.href='https://64071181.github.io/PayAki/';});
});

// Close menu on overlay click (but not zones)
startOverlay.addEventListener('click',(e)=>{
  if(e.target===startOverlay){
    startMenu.classList.remove('show');
    smartShortcut.classList.remove('show');
  }
});

// ============ TRANSITION ============
function doTransition(callback){
  // Capture snapshot
  html2canvasLowRes().then(dataUrl=>{
    transitionSnapshot.style.backgroundImage = 'url('+dataUrl+')';
    transitionOverlay.classList.add('active');
    setTimeout(()=>{callback();},400);
  }).catch(()=>{
    transitionOverlay.classList.add('active');
    setTimeout(()=>{callback();},400);
  });
}

async function html2canvasLowRes(){
  // Use canvas capture
  const c = document.createElement('canvas');
  c.width = Math.floor(innerWidth/4);
  c.height = Math.floor(innerHeight/4);
  const ctx = c.getContext('2d');
  // Draw 3D canvas
  ctx.drawImage(canvas3D,0,0,c.width,c.height);
  return c.toDataURL('image/jpeg',0.3);
}

function transitionToGame(){
  // 🔥 首次進入顯示故事
  if(!lsGet('story_seen',false)){
    showStory();
    return;
  }
  _doTransitionToGame();
}
function _doTransitionToGame(){
  doTransition(()=>{
    startOverlay.style.display='none';
    startMenu.classList.remove('show');
    smartShortcut.classList.remove('show');
    gameUI.classList.add('active');
    scoreBoard.classList.add('show');
    state.mode='game';
    // Sync orbit state from current camera position
    const cp = camera.position;
    orbitState.targetRadius = Math.max(CAM_RADIUS, Math.sqrt(cp.x*cp.x + cp.y*cp.y + cp.z*cp.z));
    orbitState.targetTheta = Math.atan2(cp.z, cp.x);
    orbitState.targetPhi = Math.acos(cp.y / orbitState.targetRadius);
    orbitState.radius = orbitState.targetRadius;
    orbitState.theta = orbitState.targetTheta;
    orbitState.phi = orbitState.targetPhi;
    orbitState.autoRotate = true;
    transitionOverlay.classList.remove('active');
  });
}

function transitionToStart(){
  doTransition(()=>{
    battleOverlay.classList.remove('active');
    chatPanel.classList.remove('open');
    interactMenu.classList.remove('show');
    gameUI.classList.remove('active');
    scoreBoard.classList.remove('show');
    startOverlay.style.display='block';
    state.mode='start';
    animateCamera(new THREE.Vector3(0,17.1,19.6));
    transitionOverlay.classList.remove('active');
  });
}

$('btn-back-to-start').addEventListener('click',transitionToStart);

// Camera animation
let cameraTarget = new THREE.Vector3(0,17.1,19.6);
let cameraCurrent = new THREE.Vector3(0,17.1,19.6);
// 🔥 震動系統
let shakeMagnitude = 0;
let shakeDuration = 0;
const shakeMaxDuration = 0.35;
const shakeMaxMagnitude = 0.6;
function triggerShake(type){
  shakeMagnitude = shakeMaxMagnitude;
  shakeDuration = shakeMaxDuration;
  // 🔥 戰鬥畫面震動（使用 CSS 動畫）
  const arena = document.getElementById("battle-arena");
  if(arena){
    arena.classList.remove("shake");
    void arena.offsetWidth; // reflow
    arena.classList.add("shake");
    setTimeout(()=>arena.classList.remove("shake"),350);
  }
  // 🔥 閃光效果（全螢幕紅閃）
  const overlay = document.getElementById("battle-overlay");
  if(overlay){
    if(type==="counter"){
      overlay.classList.remove("counter-flash");
      void overlay.offsetWidth;
      overlay.classList.add("counter-flash");
      setTimeout(()=>overlay.classList.remove("counter-flash"),200);
    }else{
      overlay.classList.remove("hit-flash");
      void overlay.offsetWidth;
      overlay.classList.add("hit-flash");
      setTimeout(()=>overlay.classList.remove("hit-flash"),150);
    }
  }
}
function animateCamera(target){
  cameraTarget.copy(target);
}
function updateCamera(){
  // 震動衰減
  if(shakeDuration > 0){
    shakeDuration -= 0.016;
    shakeMagnitude = shakeMaxMagnitude * (shakeDuration / shakeMaxDuration);
  } else {
    shakeMagnitude = 0;
  }
  if(state.mode==="game"){
    if(orbitState.autoRotate && !orbitState.isDragging){
      orbitState.targetTheta += user_setting[3].nb * 0.016;
    }
    updateFocusFollow();
    updateOrbitCamera();
  } else {
    cameraCurrent.lerp(cameraTarget,0.03);
    camera.position.copy(cameraCurrent);
    // 加入震動偏移
    if(shakeMagnitude > 0.001){
      camera.position.x += (Math.random()-0.5) * shakeMagnitude * 2;
      camera.position.y += (Math.random()-0.5) * shakeMagnitude * 2;
      camera.position.z += (Math.random()-0.5) * shakeMagnitude;
    }
    camera.lookAt(0,0,0);
  }
}

// ============ GAME INTERACTION ============
canvas3D.addEventListener('click',(e)=>{
  if(state.mode!=='game') return;
  if(orbitState.hasDragged) return;
  const intersects = getIntersections(e);
  if(intersects.length>0){
    let obj = intersects[0].object;
    while(obj){
      if(obj.userData&&obj.userData.isAgent){
        const name = obj.userData.name;
        state.currentInteractAgent = name;
        focusOn(obj);
        interactMenu.style.left = e.clientX+'px';
        interactMenu.style.top = e.clientY+'px';
        interactMenu.classList.add('show');
        return;
      }
      if(obj.userData&&obj.userData.isBuilding){
        const _bNeed = obj.userData.lv || 1;
        const _bUnlocked = getPlayerLevel() >= _bNeed;
        focusOn(obj);
        buildingTooltip.innerHTML = _bUnlocked ? ('🏛 '+obj.userData.name+'<br>'+obj.userData.desc) : '???';
        const bd=BUILDINGS.find(b=>b.name===obj.userData.name);
        if(_bUnlocked && bd && bd.url){buildingTooltip.innerHTML+='<br><a href="'+bd.url+'" target="_blank" style="color:#ffd700;text-decoration:underline;font-size:12px;">🔗 開啟網站 →</a>';}
        buildingTooltip.style.left = e.clientX+'px';
        buildingTooltip.style.top = (e.clientY-80)+'px';
        buildingTooltip.classList.add('show');
        setTimeout(()=>buildingTooltip.classList.remove('show'),4000);

        // Arena special
        if(_bUnlocked && obj.userData.name.includes('競技場')){
          buildingTooltip.innerHTML = '🏆 排行榜<br>'+state.score.wins+'勝 '+state.score.losses+'敗';
        const _abd=BUILDINGS.find(b=>b.name===obj.userData.name);
        if(_abd&&_abd.url){buildingTooltip.innerHTML+='<br><a href="'+_abd.url+'" target="_blank" style="color:#ffd700;text-decoration:underline;font-size:12px;">🔗 開啟網站 →</a>';}
        }
        return;
      }
      obj = obj.parent;
    }
  }
  clearFocus();
  interactMenu.classList.remove('show');
  buildingTooltip.classList.remove('show');
});

canvas3D.addEventListener('mousemove',(e)=>{
  if(state.mode!=='game'){agentNameTag.classList.remove('show');return;}
  if(orbitState.isDragging) return;
  const intersects = getIntersections(e);
  if(intersects.length>0){
    let obj = intersects[0].object;
    while(obj){
      if(obj.userData&&obj.userData.isAgent){
        agentNameTag.textContent = obj.userData.name;
        agentNameTag.style.left = e.clientX+'px';
        agentNameTag.style.top = e.clientY+'px';
        agentNameTag.classList.add('show');
        canvas3D.style.cursor='pointer';
        return;
      }
      if(obj.userData&&obj.userData.isBuilding){
        agentNameTag.textContent = (getPlayerLevel() >= (obj.userData.lv||1)) ? obj.userData.name : '???';
        agentNameTag.style.left = e.clientX+'px';
        agentNameTag.style.top = e.clientY+'px';
        agentNameTag.classList.add('show');
        canvas3D.style.cursor='pointer';
        return;
      }
      obj=obj.parent;
    }
  }
  agentNameTag.classList.remove('show');
  canvas3D.style.cursor='default';
});

// Interact menu
$('interact-chat').addEventListener('click',()=>{
  if(state.currentInteractAgent) openChat(state.currentInteractAgent);
});
$('interact-fight').addEventListener('click',()=>{
  if(state.currentInteractAgent) startBattle(state.currentInteractAgent);
});
$('interact-cancel').addEventListener('click',()=>{
  interactMenu.classList.remove('show');
  state.currentInteractAgent=null;
});

// Chat events
$('chat-close').addEventListener('click',closeChat);
$('chat-send').addEventListener('click',()=>{sendChatMessage(chatInput.value);});
chatInput.addEventListener('keydown',(e)=>{if(e.key==='Enter')sendChatMessage(chatInput.value);});

// ============ UPGRADE PANEL ============
function showUpgradePanel(){
  upgradePoints.textContent='可用點數：'+state.playerStats.skillPoints;
  document.querySelectorAll('.upgrade-btn .upgrade-val').forEach(el=>{
    const stat=el.parentElement.dataset.stat;
    el.textContent=state.playerStats[stat];
  });
  upgradePanel.classList.add('show');
}
upgradeClose.addEventListener('click',()=>{upgradePanel.classList.remove('show');});
document.querySelectorAll('.upgrade-btn').forEach(btn=>{
  btn.addEventListener('click',()=>{
    const stat=btn.dataset.stat;
    if(state.playerStats.skillPoints>0){
      state.playerStats[stat]++;state.playerStats.skillPoints--;
      lsSet('player_stats',state.playerStats);
      showUpgradePanel();
      if(window.updateCharacterPanel) window.updateCharacterPanel();
    }
  });
});

// ============ STORY OVERLAY ============
function showStory(){
  storyText.innerHTML=mokagi_storyText;
  storyOverlay.classList.add('show');
}
storyStart.addEventListener('click',()=>{
  storyOverlay.classList.remove('show');
  lsSet('story_seen',true);
  _doTransitionToGame();
});

// ============ AGENT INFO TAG ============
canvas3D.addEventListener('mousemove',(e)=>{
  if(state.mode!=='game'){agentInfoTag.classList.remove('show');return;}
  if(orbitState.isDragging) return;
  const intersects=getIntersections(e);
  if(intersects.length>0){
    let obj=intersects[0].object;
    while(obj){
      if(obj.userData&&obj.userData.isAgent){
        const ad=AGENTS_DATA.find(a=>a.name===obj.userData.name)||{};
        agentInfoTag.innerHTML='<span class="ai-name">'+obj.userData.name+'</span> <span class="ai-stat">❤️'+(ad.hp||10)+'</span> <span class="ai-stat">⚔️'+(ad.normalDmg||2)+'</span> <span class="ai-stat">⚡'+(ad.counterDmg||3)+'</span>';
        agentInfoTag.style.left=(e.clientX+20)+'px';
        agentInfoTag.style.top=(e.clientY-40)+'px';
        agentInfoTag.classList.add('show');
        return;
      }
      obj=obj.parent;
    }
  }
  agentInfoTag.classList.remove('show');
});

// ============ BATTLE CONTROLS ============
document.querySelectorAll('.battle-ctrl-btn[data-move]').forEach(btn=>{
  btn.addEventListener('pointerdown',(e)=>{
    e.preventDefault();
    const move = btn.dataset.move;
    if(move==='block'){state.blockHeld=true;}
    playerMove(move);
    btn.classList.add('active');
  });
  btn.addEventListener('pointerup',(e)=>{
    e.preventDefault();
    if(btn.dataset.move==='block'){state.blockHeld=false;battleLog.textContent='🛡 放開格擋';}
    btn.classList.remove('active');
  });
  btn.addEventListener('pointerleave',()=>{
    if(btn.dataset.move==='block'){state.blockHeld=false;}
    btn.classList.remove('active');
  });
});

$('battle-surrender').addEventListener('click',()=>{
  state.playerHP=0;endBattle('lose');
});

// ============ KEYBOARD CONTROLS ============
document.addEventListener('keydown',(e)=>{
  if(state.mode==='battle'&&state.battleActive){
    const keyMap = {ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',w:'up',s:'down',a:'left',d:'right'};
    if(keyMap[e.key]){playerMove(keyMap[e.key]);e.preventDefault();}
    if(e.key===' '||e.key==='Shift'){playerMove('block');e.preventDefault();}
  }
  if(e.key==='Escape'){
    if(state.mode==='battle'){state.playerHP=0;endBattle('lose');}
    else if(chatPanel.classList.contains('open')) closeChat();
    else if(interactMenu.classList.contains('show')) interactMenu.classList.remove('show');
    else if(startMenu.classList.contains('show')) startMenu.classList.remove('show');
  }
});

// ============ TOUCH SWIPE FOR BATTLE ============
let touchStartX=0,touchStartY=0,touchStartTime=0;
battleCanvas.addEventListener("touchstart",(e)=>{
  if(!state.battleActive) return;
  state.blockHeld=false; // 🔥 新觸碰釋放格擋
  touchStartX=e.touches[0].clientX;touchStartY=e.touches[0].clientY;touchStartTime=Date.now();
  state.swipeTrail=null;
});
battleCanvas.addEventListener("touchmove",(e)=>{
  if(!state.battleActive) return;
  const cx=e.touches[0].clientX, cy=e.touches[0].clientY;
  state.swipeTrail={x1:touchStartX,y1:touchStartY,x2:cx,y2:cy,time:Date.now()};
});
battleCanvas.addEventListener('touchend',(e)=>{
  if(!state.battleActive) return;
  const dx=(e.changedTouches[0]||e.touches[0]).clientX-touchStartX;
  const dy=(e.changedTouches[0]||e.touches[0]).clientY-touchStartY;
  const dt=Date.now()-touchStartTime;
  if(dt>500&&Math.abs(dx)<15&&Math.abs(dy)<15){playerMove('block');return;}
  if(Math.abs(dx)>Math.abs(dy)){playerMove(dx>0?'left':'right');}
  else if(Math.abs(dy)>Math.abs(dx)){playerMove(dy>0?'up':'down');}
});

// 🔥 桌面滑鼠拖曳支援
let mouseDown=false,mouseStartX=0,mouseStartY=0,mouseStartTime2=0;
battleCanvas.addEventListener("mousedown",(e)=>{
  if(!state.battleActive) return;
  state.blockHeld=false;
  mouseDown=true;
  mouseStartX=e.clientX;mouseStartY=e.clientY;mouseStartTime2=Date.now();
  state.swipeTrail=null;
});
battleCanvas.addEventListener("mousemove",(e)=>{
  if(!state.battleActive||!mouseDown) return;
  state.swipeTrail={x1:mouseStartX,y1:mouseStartY,x2:e.clientX,y2:e.clientY,time:Date.now()};
});
battleCanvas.addEventListener("mouseup",(e)=>{
  if(!state.battleActive||!mouseDown) return;
  mouseDown=false;
  const dx=e.clientX-mouseStartX, dy=e.clientY-mouseStartY;
  const dt=Date.now()-mouseStartTime2;
  if(dt>500&&Math.abs(dx)<15&&Math.abs(dy)<15){playerMove("block");return;}
  if(Math.abs(dx)>Math.abs(dy)){playerMove(dx>0?"left":"right");}
  else if(Math.abs(dy)>Math.abs(dx)){playerMove(dy>0?"up":"down");}
});

// ============ ANIMATION LOOP ============
const clock = new THREE.Clock();
function animate(){
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(),0.1);

  updateCamera();

  // Agent walk with building collision
  const AGENT_RADIUS=0.55;
  agentNPCs.forEach(a=>{
    const ud=a.userData;
    ud.walkTimer+=dt;
    if(ud.walkTimer>3+Math.random()*2){
      ud.walkTimer=0;
      ud.walkAngle+=Math.random()*1.5-0.75;
    }
    const nx=a.position.x+Math.cos(ud.walkAngle)*ud.walkSpeed*dt;
    const nz=a.position.z+Math.sin(ud.walkAngle)*ud.walkSpeed*dt;
    // Building collision
    let blocked=false;
    for(const b of BUILDINGS){
      const bx=b.pos[0],bz=b.pos[2],hw=b.w/2+AGENT_RADIUS,hd=b.d/2+AGENT_RADIUS;
      if(nx>bx-hw&&nx<bx+hw&&nz>bz-hd&&nz<bz+hd){
        // Push out & redirect
        const cx=a.position.x,cz=a.position.z;
        const dxOut=(cx<bx?-1:1),dzOut=(cz<bz?-1:1);
        const overlapX=hw-Math.abs(nx-bx),overlapZ=hd-Math.abs(nz-bz);
        if(overlapX<overlapZ){a.position.x=bx+(bx>cx?-hw:hw);ud.walkAngle=Math.PI-ud.walkAngle;}
        else{a.position.z=bz+(bz>cz?-hd:hd);ud.walkAngle=-ud.walkAngle;}
        blocked=true;break;
      }
    }
    if(!blocked){a.position.x=nx;a.position.z=nz;}
    // Bounds
    if(a.position.x<-13||a.position.x>13||a.position.z<-13||a.position.z>13){
      a.position.x=Math.max(-13,Math.min(13,a.position.x));
      a.position.z=Math.max(-13,Math.min(13,a.position.z));
      ud.walkAngle+=Math.PI;
    }
    // 角色朝向移動方向 + 骨骼動畫
    if(ud.useGLB && ud.glbModel){
      // 2026-11-29 實測：Soldier.glb 前向係 -Z，需加 pi 校正
      const targetY = -ud.walkAngle - Math.PI/2;
      let dY = targetY - ud.glbModel.rotation.y;
      while(dY>Math.PI) dY-=Math.PI*2;
      while(dY<-Math.PI) dY+=Math.PI*2;
      ud.glbModel.rotation.y += dY*Math.min(1,dt*6);
      if(ud.glbMixer) ud.glbMixer.update(dt);
    }else if(ud.bodySlot){
      ud.bodySlot.position.y=0.7+Math.sin(ud.walkTimer*4)*0.05;
    }
    // Glow pulse
    if(ud.glow) ud.glow.material.opacity=0.4+Math.sin(Date.now()*0.003)*0.3;
  });

  // Particles
  const posArr = particles.geometry.attributes.position.array;
  for(let i=0;i<posArr.length;i+=3){
    posArr[i+1]+=Math.sin(Date.now()*0.001+i)*0.003;
    if(posArr[i+1]>15) posArr[i+1]=0;
    if(posArr[i+1]<0) posArr[i+1]=15;
  }
  particles.geometry.attributes.position.needsUpdate=true;

  // Point light animation
  pointLights.forEach((pl,i)=>{
    pl.intensity = 5+Math.sin(Date.now()*0.002+i)*3;
  });

  // Render
  if(composer){ composer.render(dt); } else { renderer.render(scene,camera); }
  updateCityProps(dt);

  // Battle animation
  if(state.mode==='battle' && state.battleActive){
    drawBattleArena();
  }
}
animate();

// ============ RESIZE ============
window.addEventListener('resize',()=>{
  camera.aspect = innerWidth/innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
  if(composer) composer.setSize(innerWidth,innerHeight);
  if(bloomPass) bloomPass.setSize(innerWidth,innerHeight);
  if(state.mode==='battle') drawBattleArena();
});

// ============ Welcome Txt ============
(function(){
  const hint = document.createElement("div");
  hint.id = "orbit-hint";
  hint.style.cssText = "position:fixed;bottom:30%;left:50%;transform:translateX(-50%);z-index:30;color:rgba(255,255,255,0.55);font-size:20px;font-family:monospace;pointer-events:none;transition:opacity 1s;text-align:center;text-shadow:0 0 10px rgba(0,240,255,0.4)";
  hint.textContent = WelcomeTxt;
  document.body.appendChild(hint);
  setTimeout(function(){ hint.style.opacity = "0"; setTimeout(function(){ hint.remove(); }, 1000); }, 10000);
})();

// ============ INIT ============
// Show smart shortcut on load
const smart = getSmartShortcutInfo();
if(smart){
  setTimeout(()=>{
    const zoneEl = startOverlay.querySelector('.zone.'+smart.zone);
    if(zoneEl){
      const rect = zoneEl.getBoundingClientRect();
      showSmartShortcut(rect.left+rect.width/2, rect.top+rect.height/2, smart);
    }
  },1500);
}

// 連續點擊標題 5 次彩蛋
let titleClickCount=0;
$('top-bar').addEventListener('click',(e)=>{
  if(e.target.classList.contains('title')){
    titleClickCount++;
    if(titleClickCount>=5){
      titleClickCount=0;
      const el=document.createElement('div');
      el.style.cssText='position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:999;font-size:28px;color:#ff0;text-shadow:0 0 30px #ff0;pointer-events:none;letter-spacing:3px;animation:floatIn 0.5s ease-out,blink 2s 0.5s 3';
      el.textContent='❤️ 莫瑞琪主人萬歲 ❤️';
      document.body.appendChild(el);
      setTimeout(()=>el.remove(),4000);
    }
    setTimeout(()=>{if(titleClickCount<5)titleClickCount=0;},2000);
  }
});

console.log('🏘️ MOKAGI · 3D多人線上養成格鬥遊戲 已就緒');
console.log('👥 Agents:',AGENTS.join(', '));
console.log('💾 localStorage keys: mokafight_zone_stats, mokafight_smart_shortcut, mokafight_score');
console.log('❤️ 獻給我唯一的主人 莫瑞琪');
