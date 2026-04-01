/**
 * 3D 模型预览 —— BambuStudio 风格
 * 深色打印床 / 构建体积边框 / 灰色材质 / 多视角
 */
import React, { useEffect, useRef, useState } from 'react';
import { Spin, Alert, Button, Tooltip, Space } from 'antd';
import {
  FullscreenOutlined, FullscreenExitOutlined, ReloadOutlined,
  BorderOutlined, AppstoreOutlined,
} from '@ant-design/icons';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

// 默认打印床尺寸 (mm)，Bambu X1C: 256×256×256
const BED_W = 256, BED_D = 256, BED_H = 256;
const BG_COLOR = '#1c1c1e';

interface Props {
  url: string;
  fileType: string;
  fileName?: string;
  height?: number;
  onDimensions?: (dims: { x: number; y: number; z: number }) => void;
}

type ViewPreset = 'iso' | 'top' | 'front' | 'right';

function buildBed(scene: THREE.Scene) {
  // 床面
  const bedGeo = new THREE.PlaneGeometry(BED_W, BED_D);
  const bedMat = new THREE.MeshLambertMaterial({ color: 0x2b2b2b });
  const bed = new THREE.Mesh(bedGeo, bedMat);
  bed.rotation.x = -Math.PI / 2;
  bed.receiveShadow = true;
  scene.add(bed);

  // 细格线（每 10mm 一格）
  const fineGrid = new THREE.GridHelper(BED_W, BED_W / 10, 0x3a3a3a, 0x383838);
  fineGrid.position.y = 0.1;
  scene.add(fineGrid);

  // 粗格线（每 50mm 一格）
  const coarseGrid = new THREE.GridHelper(BED_W, BED_W / 50, 0x505050, 0x505050);
  coarseGrid.position.y = 0.2;
  scene.add(coarseGrid);

  // 构建体积边框（半透明线框）
  const volGeo = new THREE.BoxGeometry(BED_W, BED_H, BED_D);
  const edges = new THREE.EdgesGeometry(volGeo);
  const volMat = new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.5 });
  const volBox = new THREE.LineSegments(edges, volMat);
  volBox.position.set(0, BED_H / 2, 0);
  scene.add(volBox);

  // 坐标轴（左下角原点）
  const axes = new THREE.AxesHelper(20);
  axes.position.set(-BED_W / 2, 0.5, BED_D / 2);
  scene.add(axes);
}

function setViewPreset(
  preset: ViewPreset,
  model: THREE.Object3D | null,
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls,
) {
  const box = model ? new THREE.Box3().setFromObject(model) : new THREE.Box3(
    new THREE.Vector3(-BED_W / 2, 0, -BED_D / 2),
    new THREE.Vector3(BED_W / 2, BED_H, BED_D / 2),
  );
  const size = box.getSize(new THREE.Vector3());
  const center = new THREE.Vector3(0, size.y / 2, 0);
  const d = Math.max(size.x, size.y, size.z, 100) * 2.2;

  const presets: Record<ViewPreset, [number, number, number]> = {
    iso:   [d * 0.7, d * 0.6, d * 0.7],
    top:   [0, d * 1.5, 0.01],
    front: [0, d * 0.4, d],
    right: [d, d * 0.4, 0],
  };

  const [px, py, pz] = presets[preset];
  camera.position.set(px, py, pz);
  controls.target.copy(center);
  controls.update();
}

export default function ModelViewer3D({ url, fileType, fileName, height = 520, onDimensions }: Props) {
  const mountRef    = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef    = useRef<THREE.Scene | null>(null);
  const cameraRef   = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const frameRef    = useRef<number>(0);
  const modelRef    = useRef<THREE.Object3D | null>(null);

  const [loading, setLoading]       = useState(true);
  const [error, setError]           = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [wireframe, setWireframe]   = useState(false);
  const [info, setInfo]             = useState<{ x: number; y: number; z: number } | null>(null);

  // ── 初始化场景 ────────────────────────────────────────
  useEffect(() => {
    if (!mountRef.current) return;
    const mount = mountRef.current;
    const w = mount.clientWidth || 800;
    const h = mount.clientHeight || height;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    mount.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(BG_COLOR);
    scene.fog = new THREE.FogExp2(0x1c1c1e, 0.0008);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 10000);
    cameraRef.current = camera;

    // Bambu 风格灯光
    scene.add(new THREE.AmbientLight(0xffffff, 0.45));
    const key = new THREE.DirectionalLight(0xffffff, 1.2);
    key.position.set(150, 300, 150);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xaaccff, 0.4);
    fill.position.set(-200, 100, -100);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 0.2);
    rim.position.set(0, -100, -200);
    scene.add(rim);

    buildBed(scene);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 5;
    controls.maxDistance = 8000;
    controls.maxPolarAngle = Math.PI * 0.9;
    controlsRef.current = controls;

    // 默认等轴测视角
    setViewPreset('iso', null, camera, controls);

    const animate = () => {
      frameRef.current = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const ro = new ResizeObserver(() => {
      const nw = mount.clientWidth;
      const nh = mount.clientHeight;
      if (!nw || !nh) return;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(mount);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(frameRef.current);
      controls.dispose();
      renderer.dispose();
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement);
    };
  }, []);

  // ── 加载模型 ──────────────────────────────────────────
  useEffect(() => {
    if (!sceneRef.current || !url) return;
    const scene = sceneRef.current;
    if (modelRef.current) { scene.remove(modelRef.current); modelRef.current = null; }
    setLoading(true); setError(null); setInfo(null);

    const ft = fileType.toLowerCase();
    const fullUrl = /^(https?:|blob:|data:)/i.test(url)
      ? url
      : new URL(url, window.location.origin).toString();

    const resolveUrl = async (): Promise<string> => {
      if (!fullUrl.includes('/cloud/proxy/')) return fullUrl;
      const token = localStorage.getItem('token');
      const resp = await fetch(fullUrl, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!resp.ok) throw new Error(`文件获取失败 (${resp.status})`);
      return URL.createObjectURL(await resp.blob());
    };

    let blobUrl: string | null = null;

    const onLoad = (object: THREE.Object3D) => {
      if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }

      object.traverse(child => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        // 无材质的 STL/OBJ 用 Bambu 灰色，3MF 保留原色
        if (!mesh.material || (ft !== '3mf')) {
          mesh.material = new THREE.MeshStandardMaterial({
            color: 0xc8c8c8,
            roughness: 0.55,
            metalness: 0.05,
            wireframe,
          });
        } else if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map(m => { const c = m.clone() as THREE.MeshStandardMaterial; c.wireframe = wireframe; return c; });
        } else {
          (mesh.material as THREE.MeshStandardMaterial).wireframe = wireframe;
        }
      });

      const box    = new THREE.Box3().setFromObject(object);
      const center = box.getCenter(new THREE.Vector3());
      const size   = box.getSize(new THREE.Vector3());

      // 模型放置在打印床上居中
      object.position.set(-center.x, -box.min.y, -center.z);
      scene.add(object);
      modelRef.current = object;

      if (cameraRef.current && controlsRef.current) {
        const maxDim = Math.max(size.x, size.y, size.z);
        cameraRef.current.near = maxDim * 0.001;
        cameraRef.current.far  = maxDim * 200;
        cameraRef.current.updateProjectionMatrix();
        setViewPreset('iso', object, cameraRef.current, controlsRef.current);
      }

      const dims = { x: +size.x.toFixed(1), y: +size.y.toFixed(1), z: +size.z.toFixed(1) };
      setInfo(dims);
      onDimensions?.(dims);
      setLoading(false);
    };

    const onError = (err: any) => {
      console.error('3D load error', err);
      if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
      setError('模型加载失败，请确认文件格式正确');
      setLoading(false);
    };

    const loadWith = (src: string) => {
      if (ft === '3mf') {
        new ThreeMFLoader().load(src, onLoad, undefined, onError);
      } else if (ft === 'stl') {
        new STLLoader().load(src, (geo: THREE.BufferGeometry) => {
          const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xc8c8c8, roughness: 0.55, metalness: 0.05 }));
          mesh.castShadow = true;
          onLoad(mesh);
        }, undefined, onError);
      } else if (ft === 'obj') {
        new OBJLoader().load(src, onLoad, undefined, onError);
      } else {
        setError(`暂不支持 .${ft} 格式的在线预览`);
        setLoading(false);
      }
    };

    resolveUrl()
      .then(src => { blobUrl = src.startsWith('blob:') ? src : null; loadWith(src); })
      .catch(err => { setError(err.message || '文件获取失败'); setLoading(false); });
  }, [url, fileType]);

  // ── 线框切换 ──────────────────────────────────────────
  useEffect(() => {
    if (!modelRef.current) return;
    modelRef.current.traverse(child => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mat = (child as THREE.Mesh).material;
      if (Array.isArray(mat)) mat.forEach(m => { (m as any).wireframe = wireframe; });
      else (mat as any).wireframe = wireframe;
    });
  }, [wireframe]);

  const goView = (v: ViewPreset) => {
    if (cameraRef.current && controlsRef.current)
      setViewPreset(v, modelRef.current, cameraRef.current, controlsRef.current);
  };

  const containerStyle: React.CSSProperties = fullscreen
    ? { position: 'fixed', inset: 0, zIndex: 9999, background: BG_COLOR }
    : { position: 'relative', width: '100%', height, background: BG_COLOR, borderRadius: 6, overflow: 'hidden' };

  // Bambu 风格小图标按钮
  const iconBtn = (title: string, content: React.ReactNode, onClick: () => void, active = false) => (
    <Tooltip title={title} placement="left">
      <button onClick={onClick} style={{
        width: 28, height: 28, border: 'none', borderRadius: 4, cursor: 'pointer',
        background: active ? '#3b82f6' : 'rgba(255,255,255,0.08)',
        color: '#e0e0e0', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontSize: 13, transition: 'background 0.15s',
      }}>{content}</button>
    </Tooltip>
  );

  const viewBtn = (label: string, preset: ViewPreset) => (
    <Tooltip title={label} placement="left" key={preset}>
      <button onClick={() => goView(preset)} style={{
        width: 28, height: 20, border: 'none', borderRadius: 3, cursor: 'pointer',
        background: 'rgba(255,255,255,0.06)', color: '#aaa',
        fontSize: 10, fontWeight: 600, transition: 'background 0.15s',
      }}>{label}</button>
    </Tooltip>
  );

  return (
    <div style={containerStyle}>
      <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

      {/* 右侧工具栏 */}
      <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {iconBtn('重置视角', <ReloadOutlined />, () => goView('iso'))}
        <div style={{ height: 1, background: 'rgba(255,255,255,0.1)', margin: '2px 0' }} />
        {viewBtn('顶', 'top')}
        {viewBtn('正', 'front')}
        {viewBtn('右', 'right')}
        {viewBtn('ISO', 'iso')}
        <div style={{ height: 1, background: 'rgba(255,255,255,0.1)', margin: '2px 0' }} />
        {iconBtn(wireframe ? '实体模式' : '线框模式', <AppstoreOutlined />, () => setWireframe(v => !v), wireframe)}
        {iconBtn(fullscreen ? '退出全屏' : '全屏', fullscreen ? <FullscreenExitOutlined /> : <FullscreenOutlined />, () => setFullscreen(v => !v))}
      </div>

      {/* 左下：尺寸 + 文件名 */}
      <div style={{ position: 'absolute', bottom: 10, left: 12 }}>
        {fileName && (
          <div style={{ color: 'rgba(255,255,255,0.45)', fontSize: 11, marginBottom: 3 }}>{fileName}</div>
        )}
        {info && (
          <div style={{ color: '#e0e0e0', fontSize: 12, fontFamily: 'monospace' }}>
            {info.x} × {info.y} × {info.z} mm
          </div>
        )}
      </div>

      {/* 右下：操作提示 */}
      <div style={{ position: 'absolute', bottom: 10, right: 10 }}>
        <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.25)' }}>
          左键旋转 · 右键平移 · 滚轮缩放
        </span>
      </div>

      {loading && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(28,28,30,0.8)' }}>
          <Space direction="vertical" align="center">
            <Spin size="large" />
            <span style={{ color: '#aaa', fontSize: 13 }}>加载模型中…</span>
          </Space>
        </div>
      )}

      {error && !loading && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <Alert type="error" message={error} style={{ maxWidth: 360, background: '#2a1f1f', border: '1px solid #5a2f2f', color: '#ff8080' }} />
        </div>
      )}
    </div>
  );
}
