"use client";

import { useEffect, useRef, useState } from "react";
import type * as T from "three";

const PHASES = [
  { at: 0, name: "Normal", text: "Daily operations are signed with ML-DSA-87. The LMS recovery key stays offline." },
  { at: 4.5, name: "Key copied", text: "Someone copies the ML-DSA key. On its own, the copy can spend only a capped budget." },
  { at: 9, name: "Incident", text: "One signature from the offline LMS key, from one leaf of its hash tree, declares an incident." },
  { at: 13.5, name: "Retired", text: "The ML-DSA root is retired. The copy is refused, and anything it left pending is void." },
  { at: 18, name: "Running", text: "The application keeps running on the LMS root. Users keep what they own." },
];
const LOOP = 22.5;
// The frame each step shows when motion is reduced.
const STILL = [2, 7, 11.5, 16, 20];

const COLORS = { app: 0x6b6862, mldsa: 0x22394a, lms: 0x4f3a2a, appEdge: 0xd8d4cc, mldsaEdge: 0x93b5d3, lmsEdge: 0xd9a878, signal: 0xffd9a8, copy: 0xec8b80, ghost: 0x808993 };
const LABELS = [
  { name: "Application", role: "your contract" },
  { name: "ML-DSA-87", role: "daily" },
  { name: "LMS", role: "recovery · offline" },
];

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const span = (t: number, a: number, b: number) => clamp((t - a) / (b - a));

/** The Bedrock mark as an object: an application slab over an ML-DSA root and an LMS root whose hash tree hangs below. */
export function Hero3D() {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const roles = useRef<(HTMLSpanElement | null)[]>([]);
  const jump = useRef<(i: number) => void>(() => {});
  const [phase, setPhase] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [reduced, setReduced] = useState(false);
  const [fallback, setFallback] = useState(false);
  const playingRef = useRef(true);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(still);
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three");
      const { RoundedBoxGeometry } = await import("three/examples/jsm/geometries/RoundedBoxGeometry.js");
      const { RoomEnvironment } = await import("three/examples/jsm/environments/RoomEnvironment.js");
      if (disposed) return;

      let renderer: T.WebGLRenderer;
      try {
        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
      } catch {
        setFallback(true);
        return;
      }
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      const canvas = renderer.domElement;
      canvas.setAttribute("aria-hidden", "true");
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
      el.prepend(canvas);

      const scene = new THREE.Scene();
      const pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      scene.environment = env;
      scene.environmentIntensity = 0.55;

      const camera = new THREE.PerspectiveCamera(29, 1, 0.1, 50);
      const target = new THREE.Vector3(0, -0.45, 0);
      const key = new THREE.DirectionalLight(0xeef4ff, 1.3);
      key.position.set(3, 6, 4);
      const warm = new THREE.DirectionalLight(0xffd9b8, 0.4);
      warm.position.set(-5, -1, -3);
      scene.add(key, warm);

      const rig = new THREE.Group();
      scene.add(rig);

      const W = 1.7, H = 0.2, GAP = 0.17;
      const slab = new RoundedBoxGeometry(W, H, W, 4, 0.03);
      const outline = new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, W));
      const stone = (color: number, metalness = 0.1) =>
        new THREE.MeshPhysicalMaterial({ color, roughness: 0.62, metalness, clearcoat: 0.18, clearcoatRoughness: 0.6, transparent: true });
      const line = (color: number, opacity: number) => new THREE.LineBasicMaterial({ color, transparent: true, opacity });

      const appMat = stone(COLORS.app);
      const mldsaMat = stone(COLORS.mldsa);
      const lmsMat = stone(COLORS.lms, 0.3);
      const appEdge = line(COLORS.appEdge, 0.3);
      const mldsaEdge = line(COLORS.mldsaEdge, 0.45);
      const lmsEdge = line(COLORS.lmsEdge, 0.4);
      const app = new THREE.Mesh(slab, appMat);
      const mldsa = new THREE.Mesh(slab, mldsaMat);
      const lms = new THREE.Mesh(slab, lmsMat);
      app.position.y = H + GAP;
      lms.position.y = -(H + GAP);
      app.add(new THREE.LineSegments(outline, appEdge));
      mldsa.add(new THREE.LineSegments(outline, mldsaEdge));
      lms.add(new THREE.LineSegments(outline, lmsEdge));
      rig.add(app, mldsa, lms);

      // A retired root leaves a dashed outline where it was.
      const ghostMat = new THREE.LineDashedMaterial({ color: COLORS.ghost, dashSize: 0.06, gapSize: 0.045, transparent: true, opacity: 0 });
      const ghost = new THREE.LineSegments(outline, ghostMat);
      ghost.computeLineDistances();
      rig.add(ghost);

      // The copied key: a translucent twin of the ML-DSA slab that drifts away from it.
      const copyMat = new THREE.MeshBasicMaterial({ color: COLORS.copy, transparent: true, opacity: 0, depthWrite: false });
      const copyEdge = line(COLORS.copy, 0);
      const copy = new THREE.Mesh(slab, copyMat);
      copy.add(new THREE.LineSegments(outline, copyEdge));
      scene.add(copy);

      // LMS hash tree, drawn flat and facing the viewer: the public key is the root, one-time keys are the 8 leaves.
      const tree = new THREE.Group();
      tree.position.y = lms.position.y - H / 2;
      scene.add(tree);
      const nodes: { p: T.Vector3; parent: number }[] = [{ p: new THREE.Vector3(0, -0.24, 0), parent: -1 }];
      let level = [0];
      for (const sx of [0.46, 0.23, 0.115]) {
        const next: number[] = [];
        for (const i of level)
          for (const s of [-1, 1]) {
            nodes.push({ p: nodes[i].p.clone().add(new THREE.Vector3(s * sx, -0.27, 0)), parent: i });
            next.push(nodes.length - 1);
          }
        level = next;
      }
      const leaves = level;
      const stick = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
      const up = new THREE.Vector3(0, 1, 0);
      const edge = (a: T.Vector3, b: T.Vector3, mat: T.Material, r: number) => {
        const m = new THREE.Mesh(stick, mat);
        const d = b.clone().sub(a);
        m.scale.set(r, d.length(), r);
        m.position.copy(a).addScaledVector(d, 0.5);
        m.quaternion.setFromUnitVectors(up, d.normalize());
        return m;
      };
      const treeMat = new THREE.MeshBasicMaterial({ color: COLORS.lmsEdge, transparent: true, opacity: 0.4 });
      const dot = new THREE.SphereGeometry(1, 12, 8);
      const top = new THREE.Vector3(0, 0, 0);
      tree.add(edge(top, nodes[0].p, treeMat, 0.006));
      for (const n of nodes) {
        if (n.parent >= 0) tree.add(edge(nodes[n.parent].p, n.p, treeMat, 0.006));
        const d = new THREE.Mesh(dot, treeMat);
        d.position.copy(n.p);
        d.scale.setScalar(n.parent < 0 ? 0.026 : 0.02);
        tree.add(d);
      }
      // The signing path: one leaf up to the root, then into the LMS slab.
      const path: number[] = [];
      for (let i = leaves[5]; i >= 0; i = nodes[i].parent) path.push(i);
      const signal = path.slice(0, -1).map((i) => {
        const mat = new THREE.MeshBasicMaterial({ color: COLORS.signal, transparent: true, opacity: 0 });
        tree.add(edge(nodes[i].p, nodes[nodes[i].parent].p, mat, 0.011));
        return mat;
      });
      const stemMat = new THREE.MeshBasicMaterial({ color: COLORS.signal, transparent: true, opacity: 0 });
      tree.add(edge(nodes[0].p, top, stemMat, 0.011));
      const leafMat = new THREE.MeshBasicMaterial({ color: COLORS.signal, transparent: true, opacity: 0 });
      const leaf = new THREE.Mesh(dot, leafMat);
      leaf.position.copy(nodes[leaves[5]].p);
      leaf.scale.setScalar(0.036);
      tree.add(leaf);

      const lmsBase = new THREE.Color(COLORS.lmsEdge);
      const glow = new THREE.Color(COLORS.signal);
      const right = new THREE.Vector3();
      const corner = new THREE.Vector3();
      const slabs = [app, mldsa, lms];

      let t = still ? STILL[4] : 0;
      let clock = 0;
      let px = 0, py = 0, tx = 0, ty = 0;
      let width = 0, height = 0;

      const pose = () => {
        // Normal, then the copy from 4.5, the incident from 9, retirement from 13.5, running from 18; the root returns as the loop ends.
        const back = ease(span(t, LOOP - 1.5, LOOP));
        const retired = ease(span(t, 13.5, 14.8)) * (1 - back);
        const out = ease(span(t, 4.5, 6.2));
        const copied = span(t, 4.5, 5.2) * (1 - span(t, 13.5, 14.5));

        rig.rotation.y = -0.62 + 0.16 * Math.sin(clock * 0.3);
        camera.position.set(4.4 + px * 0.4, 2.4 + py * 0.25, 5.0);
        camera.lookAt(target);
        camera.updateMatrixWorld();

        right.setFromMatrixColumn(camera.matrixWorld, 0);
        copy.quaternion.copy(rig.quaternion);
        copy.position.copy(right).multiplyScalar(0.55 * out).add(new THREE.Vector3(0, 0.12 * out, 0));
        copy.scale.setScalar(1 - 0.12 * out);
        copyMat.opacity = 0.16 * copied;
        copyEdge.opacity = 0.75 * copied;
        copy.visible = copied > 0.01;

        mldsaMat.opacity = 1 - 0.94 * retired;
        mldsaEdge.opacity = 0.45 * (1 - retired);
        mldsa.visible = mldsaMat.opacity > 0.07;
        ghostMat.opacity = 0.55 * retired;

        const sig = span(t, 9, 10.6);
        const fade = 1 - span(t, 14.5, 16);
        signal.forEach((m, k) => (m.opacity = clamp(sig * (signal.length + 1) - k) * fade));
        stemMat.opacity = clamp(sig * (signal.length + 1) - signal.length) * fade;
        leafMat.opacity = span(t, 8.8, 9.1) * fade;
        const lit = span(t, 10.4, 11) * fade;
        lmsEdge.color.copy(lmsBase).lerp(glow, lit);
        lmsEdge.opacity = 0.4 + 0.5 * lit;
        treeMat.opacity = 0.4 + 0.2 * span(t, 8.8, 9.4) * fade;
        const running = Math.sin(Math.PI * span(t, 18, 20.5));
        appEdge.opacity = 0.3 + 0.35 * running;

        tree.quaternion.copy(camera.quaternion);
        app.position.y = H + GAP + Math.sin(t * 0.8) * 0.01;
        rig.updateMatrixWorld();

        slabs.forEach((s, i) => {
          const node = labels.current[i];
          if (!node) return;
          let minX = Infinity;
          for (const x of [-W / 2, W / 2])
            for (const z of [-W / 2, W / 2]) {
              corner.set(x, 0, z);
              s.localToWorld(corner).project(camera);
              minX = Math.min(minX, corner.x);
            }
          corner.set(0, 0, 0);
          s.localToWorld(corner).project(camera);
          const lx = Math.max(node.offsetWidth, ((minX + 1) / 2) * width - 14);
          const ly = ((1 - corner.y) / 2) * height;
          node.style.transform = `translate(${lx.toFixed(1)}px, ${ly.toFixed(1)}px) translate(-100%, -50%)`;
        });
        const role = roles.current[1];
        if (role) {
          const label = retired > 0.5 ? "retired" : LABELS[1].role;
          if (role.textContent !== label) role.textContent = label;
          labels.current[1]!.style.opacity = String(1 - 0.45 * retired);
        }
      };

      const resize = () => {
        ({ width, height } = el.getBoundingClientRect());
        if (!width || !height) return;
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.setViewOffset(width, height, -width * 0.06, 0, width, height);
        camera.updateProjectionMatrix();
        pose();
        renderer.render(scene, camera);
      };

      let visible = true;
      let frame = 0;
      let last = performance.now();
      let shown = -1;
      const show = () => {
        const p = Math.max(0, PHASES.findLastIndex((x) => t >= x.at));
        if (p !== shown) setPhase((shown = p));
      };
      const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;
        if (!visible || document.hidden) return;
        px += (tx - px) * 0.04;
        py += (ty - py) * 0.04;
        if (playingRef.current) {
          t = (t + dt) % LOOP;
          clock += dt;
        }
        show();
        pose();
        renderer.render(scene, camera);
      };
      jump.current = (i) => {
        t = still ? STILL[i] : PHASES[i].at;
        show();
        pose();
        renderer.render(scene, camera);
      };

      const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
      io.observe(el);
      const ro = new ResizeObserver(resize);
      ro.observe(el);
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      };
      if (!still) window.addEventListener("pointermove", move, { passive: true });

      show();
      resize();
      if (!still) frame = requestAnimationFrame(tick);

      cleanup = () => {
        cancelAnimationFrame(frame);
        io.disconnect();
        ro.disconnect();
        window.removeEventListener("pointermove", move);
        jump.current = () => {};
        scene.traverse((o) => {
          const m = o as T.Mesh;
          if (m.isMesh || (o as T.LineSegments).isLineSegments) (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
        });
        [slab, outline, stick, dot].forEach((g) => g.dispose());
        env.dispose();
        pmrem.dispose();
        renderer.dispose();
        canvas.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, []);

  return (
    <figure className="relative">
      <div
        ref={host}
        className="relative aspect-[6/5] w-full overflow-hidden bg-[radial-gradient(ellipse_55%_50%_at_50%_42%,rgb(224_174_120/0.07),transparent_70%)]"
        role="img"
        aria-label="Illustration: three stacked slabs. The application on top, an ML-DSA-87 daily root in the middle, and an offline LMS recovery root below with its hash tree. A copy of the ML-DSA key is made; one LMS signature retires the ML-DSA root; the application keeps running."
      >
        {!fallback &&
          LABELS.map((l, i) => (
            <span
              key={l.name}
              ref={(n) => {
                labels.current[i] = n;
              }}
              aria-hidden="true"
              className="pointer-events-none absolute top-0 left-0 text-right font-mono text-[0.66rem] leading-tight whitespace-nowrap transition-opacity duration-500"
            >
              <span className={`block ${i === 1 ? "text-mldsa" : i === 2 ? "text-lms" : "text-ink-2"}`}>{l.name}</span>
              <span
                ref={(n) => {
                  roles.current[i] = n;
                }}
                className="block text-idle"
              >
                {l.role}
              </span>
            </span>
          ))}
        {fallback && (
          <svg viewBox="0 0 200 160" className="absolute inset-0 m-auto h-2/3 w-2/3" aria-hidden="true">
            <rect x="30" y="30" width="140" height="22" rx="3" fill="var(--ink-2)" opacity="0.5" />
            <rect x="30" y="62" width="140" height="22" rx="3" fill="var(--mldsa)" opacity="0.6" />
            <rect x="30" y="94" width="140" height="22" rx="3" fill="var(--lms)" opacity="0.7" />
          </svg>
        )}
      </div>
      <figcaption className="mt-3 text-[0.84rem] leading-snug text-muted">
        <div className="flex items-center gap-3">
          <span className="shrink-0 font-mono text-[0.66rem] tracking-[0.12em] text-idle uppercase">Illustration</span>
          {!fallback && (
            <ol className="flex flex-1 gap-1">
              {PHASES.map((p, i) => (
                <li key={p.name} className="flex-1">
                  <button
                    type="button"
                    onClick={() => jump.current(i)}
                    aria-label={`Step ${i + 1}: ${p.name}`}
                    aria-current={i === phase ? "step" : undefined}
                    className="group block w-full py-2"
                  >
                    <span className={`block h-[2px] rounded-full transition-colors ${i === phase ? "bg-ink-2" : i < phase ? "bg-muted/50" : "bg-rule"} group-hover:bg-ink`} />
                  </button>
                </li>
              ))}
            </ol>
          )}
          {!reduced && !fallback && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              className="shrink-0 rounded-full px-2 py-0.5 font-mono text-[0.66rem] tracking-[0.08em] text-muted uppercase hover:text-ink"
              aria-pressed={!playing}
            >
              {playing ? "Pause" : "Play"}
            </button>
          )}
        </div>
        <p aria-live={reduced ? "polite" : "off"} className="mt-1 min-h-[2.6em] text-ink-2">
          {fallback ? (
            "An application over two roots from different signature families: ML-DSA-87 for daily work, an offline LMS key for recovery."
          ) : (
            <>
              <span className="mr-2 font-mono text-[0.7rem] text-idle">
                {phase + 1}/5 · {PHASES[phase].name}
              </span>
              {PHASES[phase].text}
            </>
          )}
        </p>
      </figcaption>
    </figure>
  );
}
