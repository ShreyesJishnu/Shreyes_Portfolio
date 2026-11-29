import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { isMobileViewport } from './budget'

// A slow colour field behind the world.
//
// The scene reads as near-black with particles in it, and the element changes
// are carried by the motes alone. This puts the act's colour into the air
// itself, so moving from fire to earth is something the whole frame does
// rather than something the specks do.
//
// It also gives the glass panels something to bend. Displacement over a flat
// background is invisible: there is nothing behind the panel for the rim to
// refract.
//
// Drawn as a fullscreen quad rather than a plane in the scene: the vertex
// stage writes clip space directly, so the isometric camera cannot move it,
// crop it, or foreshorten it. It costs fill rate and no geometry.

const VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    // already in clip space: this quad is the screen, not an object in the world
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const FRAG = /* glsl */ `
  precision mediump float;

  varying vec2 vUv;

  uniform float uTime;
  uniform float uAspect;
  uniform float uScale;
  uniform float uIntensity;
  uniform vec3 uBase;
  uniform vec3 uAccent;
  uniform vec3 uDeep;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  // Value noise. Cheaper than simplex and the difference does not survive
  // being this blurred and this faint.
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  void main() {
    vec2 p = vec2(vUv.x * uAspect, vUv.y) * uScale;

    // Advection. The field is carried across the frame rather than only
    // evolving where it stands: a shape that travels reads as motion at a far
    // lower speed than a shape that merely changes, and this has to stay slow
    // enough to be weather rather than animation.
    //
    // Rising and drifting right, so it moves with the cube's direction of
    // travel instead of against it. One noise cell crosses in about twelve
    // seconds.
    vec2 drift = vec2(uTime * 0.085, uTime * -0.055);

    // One domain warp, itself in motion: it is what stops the field looking
    // like noise sliding past and starts it looking like something moving
    // through a medium.
    vec2 warp = vec2(
      vnoise(p + drift * 0.6 + vec2(uTime * 0.11, 0.0)),
      vnoise(p.yx - drift * 0.4 - vec2(uTime * 0.09, 0.0))
    );

    float n = vnoise(p + drift + warp * 1.7);

    #ifndef LOW_DETAIL
      // Second octave at double frequency, carried the other way, so the two
      // never settle into a repeating shape the eye can lock onto.
      n = mix(n, vnoise(p * 2.1 - drift * 1.4), 0.4);
    #endif

    // Strongest low in the frame, where the ground and the cube are, fading
    // out towards the top so the chapter banner keeps a clean field behind it.
    float height = smoothstep(1.05, -0.15, vUv.y);

    // Two colours, not one. A single tint fading to black reads as "the
    // background got slightly warmer"; a field that moves between a deep tone
    // and a lit one reads as an atmosphere, and it is what makes an act
    // recognisable at a glance rather than on comparison.
    vec3 tone = mix(uDeep, uAccent, smoothstep(0.35, 0.92, n));

    float amount = smoothstep(0.12, 0.88, n) * height * uIntensity;
    gl_FragColor = vec4(mix(uBase, tone, amount), 1.0);
  }
`

// one allocation apiece for the whole session rather than one per frame
const TMP_COLOR = new THREE.Color()
const TMP_DEEP = new THREE.Color()

// Rec. 709 relative luminance, enough to tell a cream from an olive.
const luminance = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b

// Dark can take more colour before it stops reading as a backdrop; on paper
// the same amount turns into a stain.
//
// The phone pays twice over: the world canvas sits at opacity 0.5 under a
// scrim, so the same figure arrives washed out.
// Light needs far more than dark, and not because the colour is weaker. The
// scrim lays 90-94% paper over the canvas on that theme, so most of the frame
// only ever sees a tenth of whatever the field paints; what survives is the
// right-hand side where the world shows through.
const INTENSITY = isMobileViewport
  ? { dark: 0.85, light: 0.8 }
  : { dark: 0.5, light: 0.65 }
const BASE = { dark: '#09090b', light: '#eeefec' }

// How far the deep tone sits below the lit one. On paper the accent is
// already dark ink, so taking a third of its lightness away turns the field
// into a bruise; it only needs to part from itself enough to show a fold.
const DEEP_DROP = { dark: -0.33, light: -0.12 }

export default function GradientField({ accent, theme }) {
  const material = useRef(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uAspect: { value: 1 },
      uScale: { value: isMobileViewport ? 1.6 : 2.4 },
      uIntensity: { value: INTENSITY.dark },
      uBase: { value: new THREE.Color(BASE.dark) },
      uAccent: { value: new THREE.Color('#ff7a1a') },
      uDeep: { value: new THREE.Color('#3a1c0a') },
    }),
    []
  )

  useFrame((state, delta) => {
    const u = material.current?.uniforms
    if (!u) return

    // The canvas stops its own loop when the reader pauses motion, so there is
    // nothing to gate here: no frame, no time.
    u.uTime.value += delta

    const { width, height } = state.size
    u.uAspect.value = height > 0 ? width / height : 1

    // Eased rather than set, so a change of act is a wash of colour across the
    // frame instead of a cut.
    TMP_COLOR.set(accent)

    // On paper you tint, you do not shade. Mixing a *dark* colour into a
    // near-white page makes shadow, and shadow carries almost no hue — fire,
    // earth and water all came out the same grey smudge. Keeping the value
    // close to the page and pushing saturation instead gives coloured paper,
    // which is what actually reads as an act.
    //
    // The palette's own accentLight is no use here either: it is darkened and
    // desaturated so it can carry text at AA, which is the opposite of what a
    // wash needs.
    if (theme === 'light') TMP_COLOR.offsetHSL(0, 0.3, -0.08)
    u.uAccent.value.lerp(TMP_COLOR, 0.04)

    // The deep tone is the accent taken down and slightly round the hue, so
    // each act has a shadow of its own colour rather than a shared black.
    TMP_DEEP.copy(TMP_COLOR).offsetHSL(-0.04, 0.1, DEEP_DROP[theme] ?? DEEP_DROP.dark)
    u.uDeep.value.lerp(TMP_DEEP, 0.04)
    u.uBase.value.lerp(TMP_COLOR.set(BASE[theme] || BASE.dark), 0.08)
    // Levelled by how far the colour sits from the background it is being
    // mixed into, not by its own brightness. Absolute luminance only works
    // against black: on paper a pale accent needs *more* help, not less, and
    // the old formula gave it less. Fire is a saturated orange and air is
    // nearly cream; without this the first shouts and the rest vanish.
    const separation = Math.abs(luminance(TMP_COLOR) - luminance(u.uBase.value))
    const target =
      (INTENSITY[theme] ?? INTENSITY.dark) *
      Math.min(1.9, Math.max(0.65, 0.42 / (0.12 + separation)))
    u.uIntensity.value += (target - u.uIntensity.value) * 0.08
  })

  return (
    <mesh frustumCulled={false} renderOrder={-10}>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={material}
        uniforms={uniforms}
        vertexShader={VERT}
        fragmentShader={FRAG}
        defines={isMobileViewport ? { LOW_DETAIL: '' } : {}}
        // it is the backdrop: it writes colour and takes no part in depth
        depthTest={false}
        depthWrite={false}
        toneMapped={false}
      />
    </mesh>
  )
}
