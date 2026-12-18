'use client'

import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import gsap from 'gsap'
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'

/*
  Site-wide fixed WebGL backdrop (Tenbin-style).
  ──────────────────────────────────────────────
  A viewport-pinned three.js scene at z-index -1 that every page scrolls
  over — replaces the old blurred-video layer. Four ingredients:

    1. 3D logo  — extruded from /images/brand/gravity-mark.svg when the file
       exists; otherwise a procedurally built bold "G" stands in. Dark
       metallic material lit by a studio environment map, so edges catch
       highlights like Tenbin's rock. Slow spin + bob + mouse parallax.
    2. Light rays — additive-blended planes with canvas-painted falloff
       gradients hanging from the top of the frame, swaying slowly.
    3. Dust — a few hundred point sprites drifting upward, wrapping.
    4. Grain + vignette — DOM overlays above the canvas (cheapest way to
       get the gritty film texture; see .gs-grain in globals.css).

  Scroll response is a lerped offset: the logo eases upward and the rays
  dim slightly as the page scrolls, so deeper sections read darker.
*/

const LOGO_SVG_URL = '/images/brand/gravity-mark.svg'

/* Procedural bold "G" — placeholder until the real mark SVG is dropped in.
   Annulus (R=1, thickness .42) opened on the right, with a horizontal bar
   capping the lower terminal. */
function buildFallbackLogoShapes(): THREE.Shape[] {
  const R = 1
  const r = 0.58
  const a = THREE.MathUtils.degToRad
  const shape = new THREE.Shape()
  shape.moveTo(Math.cos(a(30)) * R, Math.sin(a(30)) * R)
  // outer edge, counter-clockwise from the top of the gap around to the bottom
  shape.absarc(0, 0, R, a(30), a(330), false)
  // bottom edge of the bar, inward
  shape.lineTo(0.2, Math.sin(a(-30)) * R)
  // left cap of the bar
  shape.lineTo(0.2, -0.14)
  // top edge of the bar, back out to the inner circle
  shape.lineTo(Math.sqrt(r * r - 0.14 * 0.14), -0.14)
  // inner edge, clockwise back up to the gap
  shape.absarc(0, 0, r, Math.atan2(-0.14, Math.sqrt(r * r - 0.14 * 0.14)), a(30), true)
  shape.closePath()
  return [shape]
}

/* Soft vertical falloff texture for the light-ray planes. */
function makeRayTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 512
  const ctx = c.getContext('2d')!
  const v = ctx.createLinearGradient(0, 0, 0, c.height)
  v.addColorStop(0, 'rgba(255,255,255,0.9)')
  v.addColorStop(0.55, 'rgba(255,255,255,0.28)')
  v.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = v
  ctx.fillRect(0, 0, c.width, c.height)
  // fade the sides so beams have soft vertical edges
  const h = ctx.createLinearGradient(0, 0, c.width, 0)
  h.addColorStop(0, 'rgba(0,0,0,1)')
  h.addColorStop(0.25, 'rgba(0,0,0,0)')
  h.addColorStop(0.75, 'rgba(0,0,0,0)')
  h.addColorStop(1, 'rgba(0,0,0,1)')
  ctx.globalCompositeOperation = 'destination-out'
  ctx.fillStyle = h
  ctx.fillRect(0, 0, c.width, c.height)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/* Cheap 3D value noise (hash lattice + trilinear smoothstep blend) —
   used to knock the machined extrusion into a hewn-rock silhouette. */
function makeNoise3() {
  const hash = (x: number, y: number, z: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453
    return n - Math.floor(n)
  }
  const sm = (v: number) => v * v * (3 - 2 * v)
  return (x: number, y: number, z: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z)
    const xf = sm(x - xi), yf = sm(y - yi), zf = sm(z - zi)
    let v = 0
    for (let dz = 0; dz <= 1; dz++)
      for (let dy = 0; dy <= 1; dy++)
        for (let dx = 0; dx <= 1; dx++) {
          v += hash(xi + dx, yi + dy, zi + dz) *
            (dx ? xf : 1 - xf) * (dy ? yf : 1 - yf) * (dz ? zf : 1 - zf)
        }
    return v - 0.5
  }
}

/* Procedural asteroid maps: mottled gray-brown color + crater bump.
   Same canvas recipe for both, higher contrast on the bump. */
function makeRockTexture(kind: 'color' | 'bump'): THREE.CanvasTexture {
  const size = 512
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')!
  ctx.fillStyle = kind === 'color' ? '#5c564e' : '#808080'
  ctx.fillRect(0, 0, size, size)

  // mottling: layered soft blotches, dark and light
  for (let i = 0; i < 220; i++) {
    const x = Math.random() * size
    const y = Math.random() * size
    const r = 8 + Math.random() * 46
    const light = Math.random() > 0.5
    const a = kind === 'color' ? 0.05 + Math.random() * 0.08 : 0.1 + Math.random() * 0.16
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, light ? `rgba(190,180,165,${a})` : `rgba(20,16,12,${a})`)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  // craters: dark bowl + bright rim, offset for a lit-from-above read —
  // a few giants, plenty of mid-size, lots of small pockmarks
  for (let i = 0; i < 70; i++) {
    const x = Math.random() * size
    const y = Math.random() * size
    const r = i < 6 ? 40 + Math.random() * 40 : i < 30 ? 14 + Math.random() * 26 : 4 + Math.random() * 12
    const a = kind === 'color' ? 0.22 : 0.62
    const bowl = ctx.createRadialGradient(x, y, 0, x, y, r)
    bowl.addColorStop(0, `rgba(8,6,5,${a})`)
    bowl.addColorStop(0.75, `rgba(8,6,5,${a * 0.5})`)
    bowl.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = bowl
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
    const rim = ctx.createRadialGradient(x, y - r * 0.55, 0, x, y - r * 0.55, r * 0.8)
    rim.addColorStop(0, `rgba(210,200,185,${a * 0.55})`)
    rim.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = rim
    ctx.fillRect(x - r * 1.4, y - r * 1.4, r * 2.8, r * 2.8)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = tex.wrapT = THREE.MirroredRepeatWrapping
  if (kind === 'color') tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/* Soft round sprite for the dust particles. */
function makeDotTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.4, 'rgba(255,255,255,0.5)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(c)
}

export default function GravityScene() {
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch {
      return // no WebGL → the CSS gradient on the wrapper is the fallback
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75))
    renderer.setSize(window.innerWidth, window.innerHeight)
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.1
    wrap.prepend(renderer.domElement)

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x050505)
    scene.fog = new THREE.Fog(0x050505, 8, 16)

    const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 40)
    camera.position.set(0, 0, 7)

    // Studio environment → metallic edge highlights on the logo
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()

    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2)
    keyLight.position.set(0.5, 6, 2)
    scene.add(keyLight)
    const rimLight = new THREE.DirectionalLight(0x8899bb, 0.8)
    rimLight.position.set(-4, -2, -3)
    scene.add(rimLight)

    // Small color reflections on the metal (Trionn-style): a brand-gold
    // glint from the upper left, a cool blue counterpoint from the lower
    // right — they slide along the bevels as the mark swings.
    const goldLight = new THREE.PointLight(0xffcf00, 6, 12, 2)
    goldLight.position.set(-3.2, 1.8, 2.6)
    scene.add(goldLight)
    const coolLight = new THREE.PointLight(0x5a7cff, 4, 12, 2)
    coolLight.position.set(3.4, -1.6, 3)
    scene.add(coolLight)

    /* ── 3D logo ─────────────────────────────────── */
    const logoGroup = new THREE.Group()
    scene.add(logoGroup)

    // Asteroid surface: procedural mottled color + crater bump maps on a
    // matte rocky material. The gold/blue point lights still graze the
    // craters, so the color reflections survive the texture swap.
    const rockColor = makeRockTexture('color')
    const rockBump = makeRockTexture('bump')
    // Obsidian asteroid (Tenbin-style): near-black surface that swallows
    // light — only the creases and edges catch sharp specular streaks.
    const logoMaterial = new THREE.MeshStandardMaterial({
      map: rockColor,
      color: 0x141312, // near-black multiplier over the rock map
      bumpMap: rockBump,
      bumpScale: 3.2,
      roughnessMap: rockBump,
      roughness: 0.58, // dry stone sheen — creases catch light, faces stay dark
      metalness: 0.22,
      envMapIntensity: 0.4,
    })

    // Each SVG path becomes its own mesh so the mark can deconstruct on
    // scroll — every piece stores its assembled ("home") transform plus a
    // scatter direction/spin, and the tick lerps between the two.
    type Piece = { mesh: THREE.Mesh; home: THREE.Vector3; corner: THREE.Vector2; zOff: number; spin: THREE.Vector3 }
    const pieces: Piece[] = []
    // Scatter destinations are viewport corners (in -1..1 screen terms,
    // mapped to the camera frustum each frame): ring → bottom-left,
    // pill → top-right, swoosh → bottom-right. Top-left stays clear for
    // the header. Cycled if the SVG has more paths.
    // zOff pushes the scattered pieces deep behind the content plane —
    // perspective shrinks them and the scene fog dims them, so they read
    // as distant debris rather than foreground objects.
    const SCATTER = [
      { corner: new THREE.Vector2(-1, -1), zOff: -5.5, spin: new THREE.Vector3(0.5, 0.3, -0.9) },
      { corner: new THREE.Vector2(1, 1), zOff: -6.5, spin: new THREE.Vector3(-0.4, 0.6, 0.8) },
      { corner: new THREE.Vector2(1, -1), zOff: -4.8, spin: new THREE.Vector3(0.8, -0.3, 0.5) },
    ]

    const buildLogo = (shapes: THREE.Shape[]) => {
      // Overall bounds in source coordinates — extrusion depth/bevel scale
      // with the artboard (a 1024-unit SVG needs ~140 units of depth)
      const flat = new THREE.Box2()
      for (const s of shapes) for (const p of s.getPoints(12)) flat.expandByPoint(p)
      const span = Math.max(flat.max.x - flat.min.x, flat.max.y - flat.min.y) || 1
      const cx = (flat.min.x + flat.max.x) / 2
      const cy = (flat.min.y + flat.max.y) / 2
      const scale = 2.4 / span
      // ExtrudeGeometry UVs are raw source coordinates — scale the rock
      // maps so ~2.5 tiles span the mark regardless of SVG artboard size
      rockColor.repeat.setScalar(2.5 / span)
      rockBump.repeat.setScalar(2.5 / span)

      const noise = makeNoise3()
      shapes.forEach((shape, i) => {
        const geo = new THREE.ExtrudeGeometry(shape, {
          steps: 4, // subdivide the walls so displacement can bend them
          depth: span * 0.14,
          bevelEnabled: true,
          bevelThickness: span * 0.02,
          bevelSize: span * 0.016,
          bevelSegments: 4,
          curveSegments: 48,
        })
        // Hew the machined extrusion into rock: two octaves of value noise
        // push every vertex around, roughening the silhouette and bevels.
        // Displacement is keyed to position, so shared seams stay sealed.
        const posAttr = geo.attributes.position as THREE.BufferAttribute
        const f = 4.5 / span      // chunky low-frequency lumps
        const amp = span * 0.024  // rugged but the mark stays legible
        for (let v = 0; v < posAttr.count; v++) {
          const x = posAttr.getX(v), y = posAttr.getY(v), z = posAttr.getZ(v)
          const lump = (ox: number) =>
            noise(x * f + ox, y * f + ox, z * f + ox) +
            0.35 * noise(x * f * 3 + ox, y * f * 3 + ox, z * f * 3 + ox)
          posAttr.setXYZ(v, x + lump(0) * amp, y + lump(37.2) * amp, z + lump(91.7) * amp)
        }
        geo.computeVertexNormals()
        // Pivot each piece at its own centroid so scatter spins look natural
        geo.computeBoundingBox()
        const pc = new THREE.Vector3()
        geo.boundingBox!.getCenter(pc)
        geo.translate(-pc.x, -pc.y, -pc.z)

        const mesh = new THREE.Mesh(geo, logoMaterial)
        // SVG is y-down: mirror each piece locally and flip its offset —
        // together that's the same global flip as before
        mesh.scale.set(scale, -scale, scale)
        const home = new THREE.Vector3((pc.x - cx) * scale, -(pc.y - cy) * scale, 0)
        mesh.position.copy(home)
        logoGroup.add(mesh)
        const s = SCATTER[i % SCATTER.length]
        pieces.push({ mesh, home, corner: s.corner, zOff: s.zOff, spin: s.spin })
      })
    }

    // Try the real mark first; fall back to the procedural G
    fetch(LOGO_SVG_URL)
      .then(res => (res.ok ? res.text() : Promise.reject()))
      .then(text => {
        const data = new SVGLoader().parse(text)
        const shapes = data.paths.flatMap(p => SVGLoader.createShapes(p))
        if (!shapes.length) throw new Error('empty svg')
        buildLogo(shapes)
      })
      .catch(() => buildLogo(buildFallbackLogoShapes()))

    /* ── light rays ──────────────────────────────── */
    const rayTex = makeRayTexture()
    const rays: THREE.Mesh[] = []
    const rayGroup = new THREE.Group()
    const RAY_DEFS = [
      { x: -2.6, w: 1.6, o: 0.11, tilt: 0.14 },
      { x: -1.1, w: 2.4, o: 0.19, tilt: 0.05 },
      { x: 0.4, w: 3.2, o: 0.24, tilt: -0.03 },
      { x: 1.9, w: 1.9, o: 0.15, tilt: -0.1 },
      { x: 3.2, w: 1.2, o: 0.09, tilt: -0.17 },
    ]
    for (const d of RAY_DEFS) {
      const mat = new THREE.MeshBasicMaterial({
        map: rayTex,
        transparent: true,
        opacity: d.o,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
      const m = new THREE.Mesh(new THREE.PlaneGeometry(d.w, 9), mat)
      m.position.set(d.x, 2.6, -3)
      m.rotation.z = d.tilt
      rayGroup.add(m)
      rays.push(m)
    }
    scene.add(rayGroup)

    /* ── starfield backdrop (monochrome, Tenbin-style) ── */
    const galaxy = new THREE.Group()
    scene.add(galaxy)

    // distant specks: pure white at varied brightness — no color tints
    const STAR_COUNT = window.innerWidth < 768 ? 350 : 750
    const starPos = new Float32Array(STAR_COUNT * 3)
    const starCol = new Float32Array(STAR_COUNT * 3)
    for (let i = 0; i < STAR_COUNT; i++) {
      starPos[i * 3] = (Math.random() - 0.5) * 30
      starPos[i * 3 + 1] = (Math.random() - 0.5) * 20
      starPos[i * 3 + 2] = -6 - Math.random() * 7
      const lum = 0.35 + Math.random() * 0.65
      starCol[i * 3] = lum
      starCol[i * 3 + 1] = lum
      starCol[i * 3 + 2] = lum
    }
    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
    starGeo.setAttribute('color', new THREE.BufferAttribute(starCol, 3))
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({
        map: makeDotTexture(),
        size: 0.05,
        vertexColors: true,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
        fog: false,
      }),
    )
    galaxy.add(stars)

    /* ── dust particles ──────────────────────────── */
    const COUNT = window.innerWidth < 768 ? 180 : 380
    const positions = new Float32Array(COUNT * 3)
    const speeds = new Float32Array(COUNT)
    const SPREAD = { x: 9, y: 6, zNear: 2.5, zFar: -4 }
    for (let i = 0; i < COUNT; i++) {
      positions[i * 3] = (Math.random() - 0.5) * SPREAD.x * 2
      positions[i * 3 + 1] = (Math.random() - 0.5) * SPREAD.y * 2
      positions[i * 3 + 2] = SPREAD.zFar + Math.random() * (SPREAD.zNear - SPREAD.zFar)
      speeds[i] = 0.1 + Math.random() * 0.35
    }
    const dustGeo = new THREE.BufferGeometry()
    dustGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    const dust = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        map: makeDotTexture(),
        color: 0xffffff,
        size: 0.045,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    )
    scene.add(dust)

    /* ── animation state ─────────────────────────── */
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 }
    let sy = 0
    let raf = 0
    let last = performance.now()
    // lerped raw scroll velocity → the "kick" that nudges the logo on
    // every scroll, wherever you are on the page
    let prevRawY = window.scrollY
    let vel = 0

    // Logo entrance: hidden until the intro's dive-through completes
    // (gravity:hero-reveal), then it drops in from above and settles.
    // Pages without the intro (deep links) show it after a short beat.
    const drop = { y: 7, rot: -0.55 }
    let dropStarted = false
    let dropTween: gsap.core.Tween | null = null
    const startDrop = () => {
      if (dropStarted) return
      dropStarted = true
      if (reduceMotion) {
        drop.y = 0
        drop.rot = 0
        return
      }
      dropTween = gsap.to(drop, {
        y: 0,
        rot: 0,
        duration: 1.7,
        ease: 'power4.out', // enters at speed, decelerates into place
      })
    }
    window.addEventListener('gravity:hero-reveal', startDrop)
    // Reveal already happened before we mounted (reload mid-page)
    if ((window as { __gravityRevealed?: boolean }).__gravityRevealed) startDrop()
    // No intro sequence on this page → drop in on its own after a beat
    const dropFallback = window.setTimeout(() => {
      if (!document.querySelector('.sequence-scroll-wrapper')) startDrop()
    }, 700)

    // Scroll offset anchored to the page's hero ([data-gravity-anchor]):
    // 0 while the (sticky) hero is on screen — logo floats centered behind
    // the headline — then grows as the page scrolls past it. Pages without
    // an anchor just use raw scrollY.
    const effectiveScroll = () => {
      const anchor = document.querySelector('[data-gravity-anchor]')
      if (!anchor) return window.scrollY
      return Math.max(0, -anchor.getBoundingClientRect().top)
    }

    const onPointer = (e: PointerEvent) => {
      mouse.tx = (e.clientX / window.innerWidth) * 2 - 1
      mouse.ty = (e.clientY / window.innerHeight) * 2 - 1
    }
    window.addEventListener('pointermove', onPointer, { passive: true })

    const onResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight
      camera.updateProjectionMatrix()
      renderer.setSize(window.innerWidth, window.innerHeight)
    }
    window.addEventListener('resize', onResize)

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      const dt = Math.min((now - last) / 1000, 0.05)
      last = now
      const t = now * 0.001

      sy += (effectiveScroll() - sy) * 0.05
      mouse.x += (mouse.tx - mouse.x) * 0.04
      mouse.y += (mouse.ty - mouse.y) * 0.04

      const rawY = window.scrollY
      vel += (rawY - prevRawY - vel) * 0.1
      prevRawY = rawY
      const kick = THREE.MathUtils.clamp(vel, -70, 70)

      if (!reduceMotion) {
        // deconstruction progress: pieces scatter apart over ~1400px past
        // the hero, then stay — wandering and slowly tumbling deep in the
        // background. Scrolling back reassembles.
        const dec = THREE.MathUtils.clamp(sy / 1400, 0, 1)
        const decEase = dec * dec * (3 - 2 * dec) // smoothstep
        const wander = decEase * decEase          // idle drift fades in late
        // group swing rotates around the origin — at scatter depth that
        // would fling the pieces across the screen, so calm it right down
        const calm = 1 - 0.88 * decEase

        // logo: swings around front-facing (never edge-on), gentle bob,
        // mouse parallax — and a scroll-velocity "kick" (dip + tilt) so the
        // mark reacts to every scroll, even while assembled in the hero
        logoGroup.rotation.y = (Math.sin(t * 0.28) * 0.42 + mouse.x * 0.28) * calm
        logoGroup.rotation.x = (Math.sin(t * 0.4) * 0.06 + mouse.y * 0.18 + kick * 0.0011) * calm + drop.rot
        logoGroup.rotation.z = Math.sin(t * 0.19) * 0.05 * calm
        logoGroup.position.y = Math.sin(t * 0.55) * 0.12 * calm + drop.y - kick * 0.0035 * calm
        const tanFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
        pieces.forEach((p, i) => {
          const ph = i * 2.4
          // per-piece scroll parallax: each piece lags the scroll a little
          // differently, so every scroll ripples through the scattered mark
          const lag = kick * 0.0028 * (1 + i * 0.7) * decEase
          // frustum size at this piece's depth → corners stay corners even
          // as the piece recedes into the distance
          const pz = p.home.z + p.zOff * decEase
          const halfH = tanFov * (camera.position.z - pz)
          const halfW = halfH * camera.aspect
          const cornerX = p.corner.x * halfW * 0.82
          const cornerY = p.corner.y * halfH * 0.74
          p.mesh.position.set(
            p.home.x + (cornerX - p.home.x) * decEase + Math.sin(t * 0.32 + ph) * 0.3 * wander,
            p.home.y + (cornerY - p.home.y) * decEase + Math.sin(t * 0.45 + ph * 1.7) * 0.26 * wander - lag,
            pz,
          )
          const tumble = t * 0.14 * decEase * (i % 2 ? 1 : -1) + kick * 0.0009 * (i % 2 ? 1 : -1)
          p.mesh.rotation.set(
            p.spin.x * decEase * 1.4 + tumble,
            p.spin.y * decEase * 1.4 + tumble * 0.7,
            p.spin.z * decEase * 1.4,
          )
        })

        // scattered pieces glow a little less so they sit behind the content
        logoMaterial.envMapIntensity = 0.4 - 0.18 * decEase
        goldLight.intensity = 6 * (1 - 0.5 * decEase)
        coolLight.intensity = 4 * (1 - 0.5 * decEase)

        // starfield parallaxes gently against mouse and scroll
        galaxy.position.x = -mouse.x * 0.4
        galaxy.position.y = mouse.y * 0.3 + Math.min(sy * 0.0002, 0.8)

        logoGroup.visible = dropStarted

        // rays: sway + flicker, dim as the page scrolls deeper
        const scrollDim = Math.max(0.35, 1 - sy * 0.0006)
        rays.forEach((m, i) => {
          m.rotation.z = RAY_DEFS[i].tilt + Math.sin(t * 0.22 + i * 1.7) * 0.025
          ;(m.material as THREE.MeshBasicMaterial).opacity =
            RAY_DEFS[i].o * scrollDim * (0.85 + Math.sin(t * 0.6 + i * 2.3) * 0.15)
        })

        // dust: drift upward with a little sideways wander, wrap at the top
        const pos = dustGeo.attributes.position as THREE.BufferAttribute
        for (let i = 0; i < COUNT; i++) {
          let y = pos.getY(i) + speeds[i] * dt
          if (y > SPREAD.y) y = -SPREAD.y
          pos.setY(i, y)
          pos.setX(i, pos.getX(i) + Math.sin(t * 0.5 + i) * 0.0008)
        }
        pos.needsUpdate = true
      }

      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(tick)

    const onVisibility = () => {
      cancelAnimationFrame(raf)
      if (document.visibilityState === 'visible') {
        last = performance.now()
        raf = requestAnimationFrame(tick)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelAnimationFrame(raf)
      dropTween?.kill()
      window.clearTimeout(dropFallback)
      window.removeEventListener('gravity:hero-reveal', startDrop)
      window.removeEventListener('pointermove', onPointer)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('visibilitychange', onVisibility)
      scene.traverse(obj => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose()
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
          mats.forEach(m => m.dispose())
        }
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [])

  return (
    <div ref={wrapRef} className="gravity-scene" aria-hidden="true">
      <div className="gs-topglow" />
      <div className="gs-vignette" />
      <div className="gs-grain" />
    </div>
  )
}
