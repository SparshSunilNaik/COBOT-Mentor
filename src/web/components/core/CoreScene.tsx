import { Canvas, useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CoreState } from './IntelligenceCore';

/** Per-state targets the scene eases toward, so state changes read as motion rather than cuts. */
const STATE: Record<CoreState, { color: string; accent: string; spin: number; pulse: number; jitter: number; spread: number }> = {
  idle: { color: '#f2b544', accent: '#5ed6e8', spin: 0.12, pulse: 0.6, jitter: 0, spread: 1 },
  processing: { color: '#e07b24', accent: '#f2b544', spin: 0.9, pulse: 2.4, jitter: 0, spread: 0.86 },
  responding: { color: '#ffd27a', accent: '#5ed6e8', spin: 0.35, pulse: 1.4, jitter: 0, spread: 1.22 },
  error: { color: '#ff6159', accent: '#ff6159', spin: 0.05, pulse: 0.3, jitter: 0.035, spread: 0.94 },
};

function Lattice({ state }: { state: CoreState }) {
  const group = useRef<THREE.Group>(null);
  const shell = useRef<THREE.LineSegments>(null);
  const heart = useRef<THREE.Mesh>(null);
  const halo = useRef<THREE.Mesh>(null);
  const rings = useRef<THREE.Group>(null);
  const sparks = useRef<THREE.Points>(null);
  const color = useMemo(() => new THREE.Color(STATE.idle.color), []);
  const accent = useMemo(() => new THREE.Color(STATE.idle.accent), []);
  const live = useRef({ spin: STATE.idle.spin, pulse: STATE.idle.pulse, spread: 1, phase: 0 });

  const shellGeometry = useMemo(() => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.05, 1)), []);
  const innerGeometry = useMemo(() => new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(0.62, 0)), []);

  const sparkData = useMemo(() => {
    const count = 520;
    const base = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      // Fibonacci sphere distribution with radial noise: a neural "cloud" around the core.
      const y = 1 - (i / (count - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const theta = i * 2.399963;
      const radius = 1.45 + Math.random() * 0.55;
      base[i * 3] = Math.cos(theta) * r * radius;
      base[i * 3 + 1] = y * radius;
      base[i * 3 + 2] = Math.sin(theta) * r * radius;
      seeds[i] = Math.random() * Math.PI * 2;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
    return { base, seeds, geometry, count };
  }, []);

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05);
    const target = STATE[state];
    const l = live.current;
    const k = 1 - Math.exp(-delta * 3);
    l.spin += (target.spin - l.spin) * k;
    l.pulse += (target.pulse - l.pulse) * k;
    l.spread += (target.spread - l.spread) * k;
    l.phase += delta * l.pulse;
    color.lerp(new THREE.Color(target.color), k);
    accent.lerp(new THREE.Color(target.accent), k);

    if (group.current) {
      group.current.rotation.y += delta * l.spin;
      group.current.rotation.x = Math.sin(l.phase * 0.25) * 0.12;
      if (target.jitter) {
        group.current.position.x = (Math.random() - 0.5) * target.jitter;
        group.current.position.y = (Math.random() - 0.5) * target.jitter;
      } else {
        group.current.position.set(0, 0, 0);
      }
    }
    const beat = 1 + Math.sin(l.phase * 2) * 0.05;
    heart.current?.scale.setScalar(beat);
    halo.current?.scale.setScalar(1.15 + Math.sin(l.phase * 2) * 0.12);
    (shell.current?.material as THREE.LineBasicMaterial | undefined)?.color.copy(color);
    (heart.current?.material as THREE.MeshBasicMaterial | undefined)?.color.copy(color);
    (halo.current?.material as THREE.MeshBasicMaterial | undefined)?.color.copy(color);

    if (rings.current) {
      rings.current.children.forEach((ring, i) => {
        ring.rotation.z += delta * l.spin * (i % 2 ? -1.6 : 1.1) * (1 + i * 0.35);
        const mat = (ring as THREE.Mesh).material as THREE.MeshBasicMaterial;
        mat.color.copy(i === 1 ? accent : color);
      });
    }

    if (sparks.current) {
      const pos = sparks.current.geometry.getAttribute('position') as THREE.BufferAttribute;
      const { base, seeds, count } = sparkData;
      for (let i = 0; i < count; i++) {
        const wobble = 1 + Math.sin(l.phase + seeds[i]!) * 0.035;
        const s = l.spread * wobble;
        pos.setXYZ(i, base[i * 3]! * s, base[i * 3 + 1]! * s, base[i * 3 + 2]! * s);
      }
      pos.needsUpdate = true;
      sparks.current.rotation.y -= delta * l.spin * 0.4;
      (sparks.current.material as THREE.PointsMaterial).color.copy(accent);
    }
  });

  return (
    <group ref={group}>
      <lineSegments ref={shell} geometry={shellGeometry}>
        <lineBasicMaterial transparent opacity={0.55} />
      </lineSegments>
      <lineSegments geometry={innerGeometry}>
        <lineBasicMaterial color="#5ed6e8" transparent opacity={0.35} />
      </lineSegments>
      <mesh ref={heart}>
        <icosahedronGeometry args={[0.3, 3]} />
        <meshBasicMaterial transparent opacity={0.95} />
      </mesh>
      <mesh ref={halo}>
        <sphereGeometry args={[0.42, 32, 32]} />
        <meshBasicMaterial transparent opacity={0.12} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <group ref={rings}>
        {[
          { r: 1.55, tilt: [1.25, 0.2, 0], w: 0.006 },
          { r: 1.8, tilt: [1.0, -0.6, 0], w: 0.004 },
          { r: 2.15, tilt: [1.45, 0.75, 0], w: 0.003 },
        ].map((ring, i) => (
          <mesh key={i} rotation={ring.tilt as [number, number, number]}>
            <torusGeometry args={[ring.r, ring.w, 6, 160]} />
            <meshBasicMaterial transparent opacity={0.6 - i * 0.12} blending={THREE.AdditiveBlending} depthWrite={false} />
          </mesh>
        ))}
      </group>
      <points ref={sparks} geometry={sparkData.geometry}>
        <pointsMaterial size={0.022} transparent opacity={0.75} sizeAttenuation blending={THREE.AdditiveBlending} depthWrite={false} />
      </points>
    </group>
  );
}

export default function CoreScene({ state }: { state: CoreState }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 0, 6.6], fov: 42 }}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      aria-hidden
    >
      <Lattice state={state} />
    </Canvas>
  );
}
