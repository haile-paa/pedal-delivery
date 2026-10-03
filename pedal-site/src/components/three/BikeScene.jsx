import { useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useFrame } from '@react-three/fiber'
import { ContactShadows, Float, RoundedBox } from '@react-three/drei'

const C = { violet: '#8b5cf6', deep: '#5b2fd0', orange: '#ff9d1c', ink: '#15103a', tire: '#0d0a26', leaf: '#1e4a2e' }

/** A cylinder stretched between two points. */
function Bar({ a, b, r = 0.045, color = C.violet, metal = 0.45 }) {
  const { pos, quat, len } = useMemo(() => {
    const va = new THREE.Vector3(...a)
    const vb = new THREE.Vector3(...b)
    const dir = vb.clone().sub(va)
    return {
      len: dir.length(),
      pos: va.clone().add(vb).multiplyScalar(0.5),
      quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
    }
  }, [a, b])
  return (
    <mesh position={pos} quaternion={quat}>
      <cylinderGeometry args={[r, r, len, 12]} />
      <meshStandardMaterial color={color} metalness={metal} roughness={0.35} />
    </mesh>
  )
}

function Wheel({ position, dist }) {
  const g = useRef()
  const spokes = useMemo(() => Array.from({ length: 12 }, (_, i) => (i / 12) * Math.PI), [])
  useFrame(() => { g.current.rotation.z = -dist.current / 1.02 })
  return (
    <group position={position}>
      <group ref={g}>
        <mesh>
          <torusGeometry args={[0.95, 0.07, 16, 72]} />
          <meshStandardMaterial color={C.tire} roughness={0.85} />
        </mesh>
        <mesh>
          <torusGeometry args={[0.86, 0.022, 8, 72]} />
          <meshStandardMaterial color={C.orange} metalness={0.6} roughness={0.3} emissive={C.orange} emissiveIntensity={0.35} />
        </mesh>
        {spokes.map((a, i) => (
          <mesh key={i} rotation={[0, 0, a]}>
            <cylinderGeometry args={[0.008, 0.008, 1.72, 6]} />
            <meshStandardMaterial color="#d9d2ff" metalness={0.8} roughness={0.3} />
          </mesh>
        ))}
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.08, 0.08, 0.2, 16]} />
          <meshStandardMaterial color="#d9d2ff" metalness={0.8} roughness={0.25} />
        </mesh>
      </group>
    </group>
  )
}

// frame geometry (x forward, y up)
const RA = [-1.5, 0], FA = [1.5, 0], BB = [-0.15, -0.2], ST = [-0.6, 1.15], HT = [0.95, 1.15], HB = [0.88, 0.85]
const p = ([x, y], z = 0) => [x, y, z]
const FRAME = [
  [p(BB), p(ST)], [p(BB), p(HB)], [p(ST), p(HT)], [p(HB), p(HT)],
  [p(RA, 0.11), p(BB, 0.11)], [p(RA, -0.11), p(BB, -0.11)],
  [p(RA, 0.11), p(ST)], [p(RA, -0.11), p(ST)],
  [p(HB, 0.11), p(FA, 0.11)], [p(HB, -0.11), p(FA, -0.11)],
]
const STEM = [p(HT), [1.0, 1.5, 0]]
const BAR = [[1.0, 1.5, -0.4], [1.0, 1.5, 0.4]]
const POST = [p(ST), [-0.63, 1.3, 0]]

function Crank({ dist }) {
  const g = useRef()
  useFrame(() => { g.current.rotation.z = -dist.current / 1.6 })
  return (
    <group position={[BB[0], BB[1], 0]}>
      <group ref={g}>
        <mesh position={[0, 0, 0.1]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[0.2, 0.025, 8, 32]} />
          <meshStandardMaterial color={C.orange} metalness={0.7} roughness={0.3} />
        </mesh>
        <Bar a={[0, 0, 0.14]} b={[0, -0.36, 0.14]} r={0.03} color="#d9d2ff" />
        <Bar a={[0, 0, -0.14]} b={[0, 0.36, -0.14]} r={0.03} color="#d9d2ff" />
        <mesh position={[0, -0.36, 0.22]}><boxGeometry args={[0.2, 0.04, 0.1]} /><meshStandardMaterial color={C.tire} /></mesh>
        <mesh position={[0, 0.36, -0.22]}><boxGeometry args={[0.2, 0.04, 0.1]} /><meshStandardMaterial color={C.tire} /></mesh>
      </group>
    </group>
  )
}

function Bike({ dist }) {
  return (
    <group>
      <Wheel position={[RA[0], 0, 0]} dist={dist} />
      <Wheel position={[FA[0], 0, 0]} dist={dist} />
      {FRAME.map(([a, b], i) => <Bar key={i} a={a} b={b} />)}
      <Bar a={STEM[0]} b={STEM[1]} r={0.04} color="#d9d2ff" />
      <Bar a={BAR[0]} b={BAR[1]} r={0.035} color="#d9d2ff" />
      <Bar a={POST[0]} b={POST[1]} r={0.035} color="#d9d2ff" />
      {[-0.4, 0.4].map((z) => (
        <mesh key={z} position={[1.0, 1.5, z]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.055, 0.055, 0.22, 12]} />
          <meshStandardMaterial color={C.tire} roughness={0.9} />
        </mesh>
      ))}
      <RoundedBox args={[0.5, 0.1, 0.26]} radius={0.04} position={[-0.68, 1.34, 0]}>
        <meshStandardMaterial color={C.tire} roughness={0.7} />
      </RoundedBox>
      <mesh position={[1.05, 1.0, 0]} rotation={[0, 0, 0]}>
        <sphereGeometry args={[0.13, 16, 16]} />
        <meshStandardMaterial color={C.orange} emissive={C.orange} emissiveIntensity={0.9} />
      </mesh>
      <Crank dist={dist} />
      {/* rear rack and delivery box */}
      <mesh position={[-1.5, 1.2, 0]}>
        <boxGeometry args={[1.0, 0.05, 0.5]} />
        <meshStandardMaterial color={C.tire} metalness={0.5} roughness={0.5} />
      </mesh>
      <Bar a={[-1.5, 0, 0.2]} b={[-1.9, 1.2, 0.2]} r={0.025} color="#d9d2ff" />
      <Bar a={[-1.5, 0, -0.2]} b={[-1.9, 1.2, -0.2]} r={0.025} color="#d9d2ff" />
      <Bar a={[-1.5, 0, 0.2]} b={[-1.1, 1.2, 0.2]} r={0.025} color="#d9d2ff" />
      <Bar a={[-1.5, 0, -0.2]} b={[-1.1, 1.2, -0.2]} r={0.025} color="#d9d2ff" />
      <group position={[-1.5, 1.67, 0]}>
        <RoundedBox args={[1.1, 0.8, 0.85]} radius={0.09} smoothness={4}>
          <meshStandardMaterial color={C.deep} metalness={0.2} roughness={0.45} />
        </RoundedBox>
        <RoundedBox args={[1.12, 0.14, 0.87]} radius={0.05} position={[0, 0.12, 0]}>
          <meshStandardMaterial color={C.orange} roughness={0.5} />
        </RoundedBox>
        <RoundedBox args={[0.46, 0.28, 0.02]} radius={0.04} position={[0, -0.18, 0.435]}>
          <meshStandardMaterial color={C.leaf} roughness={0.6} />
        </RoundedBox>
        <RoundedBox args={[0.46, 0.28, 0.02]} radius={0.04} position={[0, -0.18, -0.435]}>
          <meshStandardMaterial color={C.leaf} roughness={0.6} />
        </RoundedBox>
      </group>
    </group>
  )
}

/** Something that slides along -x and wraps, so the bike looks like it is riding. */
function Mover({ x0, period, y = 0, z = 0, dist, factor = 1, children }) {
  const ref = useRef()
  useFrame(() => {
    const x = (((x0 - dist.current * factor) % period) + period) % period
    ref.current.position.x = x - period / 2
  })
  return <group ref={ref} position={[x0, y, z]}>{children}</group>
}

function Pin({ color, position }) {
  return (
    <Float speed={2.2} floatIntensity={1.2} rotationIntensity={0.3}>
      <group position={position} scale={0.55}>
        <mesh position={[0, 0.2, 0]} rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[0.36, 0.8, 24]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 0.72, 0]}>
          <sphereGeometry args={[0.4, 24, 24]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.5} />
        </mesh>
        <mesh position={[0, 0.72, 0.3]}>
          <sphereGeometry args={[0.14, 16, 16]} />
          <meshStandardMaterial color="white" />
        </mesh>
      </group>
    </Float>
  )
}

function World({ calm, narrow }) {
  const dist = useRef(0)
  const bike = useRef()
  const speed = calm ? 0 : 3.2
  useFrame((state, delta) => {
    dist.current += delta * speed
    const t = state.clock.elapsedTime
    const g = bike.current
    g.position.y = calm ? 0 : Math.sin(t * 6) * 0.025
    g.rotation.z = calm ? 0 : Math.sin(t * 3) * 0.012
    const targetY = -0.62 + state.pointer.x * 0.35
    g.rotation.y += (targetY - g.rotation.y) * 0.05
  })

  const buildings = useMemo(
    () => Array.from({ length: 16 }, (_, i) => ({ x: i * 3.4, h: 1.2 + ((i * 37) % 11) / 3, w: 1.4 + ((i * 17) % 5) / 4 })),
    [],
  )

  return (
    <>
      <fog attach="fog" args={[C.ink, 9, 30]} />
      <ambientLight intensity={0.9} />
      <directionalLight position={[4, 7, 5]} intensity={2.4} />
      <pointLight position={[-4, 2.5, 4]} intensity={40} color={C.orange} />
      <pointLight position={[4, 1.5, -4]} intensity={50} color={C.violet} />

      <group position={narrow ? [0, 0.15, 0] : [2.1, 0.1, 0]} scale={narrow ? 0.62 : 1}>
        <group ref={bike}>
          <Bike dist={dist} />
        </group>
        <ContactShadows position={[0, -1.02, 0]} opacity={0.55} scale={14} blur={2.6} far={3} color="#05030f" />
        {/* road dashes */}
        {Array.from({ length: 12 }, (_, i) => (
          <Mover key={i} x0={i * 3.4} period={40.8} y={-1.02} z={1.6} dist={dist}>
            <mesh><boxGeometry args={[1.5, 0.015, 0.14]} /><meshBasicMaterial color={C.violet} /></mesh>
          </Mover>
        ))}
        {/* skyline */}
        {buildings.map((b, i) => (
          <Mover key={i} x0={b.x} period={54.4} y={-1.02 + b.h / 2} z={-6} dist={dist} factor={0.45}>
            <mesh>
              <boxGeometry args={[b.w, b.h, 1.4]} />
              <meshStandardMaterial color={i % 3 === 0 ? '#2a1f73' : '#1c1552'} roughness={0.8} />
            </mesh>
            <mesh position={[0, b.h / 2 - 0.2, 0.72]}>
              <boxGeometry args={[b.w * 0.6, 0.08, 0.02]} />
              <meshBasicMaterial color={i % 2 ? C.orange : C.violet} />
            </mesh>
          </Mover>
        ))}
        <Pin color={C.orange} position={[0.4, 2.7, -0.5]} />
        <Pin color={C.violet} position={[-3.1, 2.9, -1.5]} />
        <Pin color="#34d399" position={[3.4, 2.1, -2]} />
      </group>
    </>
  )
}

export default function BikeScene({ calm = false, narrow = false, active = true }) {
  return (
    <Canvas
      dpr={[1, 1.75]}
      camera={{ position: [0, 1.4, 8.2], fov: 38 }}
      frameloop={active ? 'always' : 'never'}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      eventSource={document.getElementById('root')}
      eventPrefix="client"
      onCreated={({ camera }) => camera.lookAt(0.8, 0.5, 0)}
    >
      <World calm={calm} narrow={narrow} />
    </Canvas>
  )
}
