/**
 * The Golden Hippo foil card in 3D: a WebGL card with a silver foil cover
 * the player scratches off (a noise-edged mask), that burns away to a metal
 * plate in the hippo's colours, spins twice and lands with a glint, rays,
 * a halo and sparkle. Tilts toward the pointer; a click turns it over to a
 * brushed back with the details and a holo seal.
 *
 * Ported from the design team's scratch card (three.js r149) to the r170
 * the app ships. three.js is imported only when a card dialog opens, never
 * in the main bundle. Each scene draws on a canvas of its own and frees it
 * on dispose, so a remount never meets a lost context.
 */

import type { HippoKind } from "@/lib/golden-hippo/contract";

import {
  CARD_H,
  CARD_LOOKS,
  CARD_W,
  CH,
  CW,
  MASK_H,
  MASK_W,
  MYSTERY_LOOK,
  cardLayout,
  drawBack,
  drawCover,
  drawFace,
  drawWires,
  makeCanvas,
  type CardFonts,
  type CardLook,
  type CardWords,
} from "./foil-card-art";

type Three = typeof import("three");

let three: Promise<Three> | null = null;

/** Start loading three.js (once). */
export function loadFoilCard3d(): Promise<Three> {
  three ??= import("three");
  three.catch(() => {
    three = null;
  });
  return three;
}

/** Whether this browser can draw WebGL at all. */
export function canUseWebgl(): boolean {
  try {
    const probe = document.createElement("canvas");
    return !!(probe.getContext("webgl2") ?? probe.getContext("webgl"));
  } catch {
    return false;
  }
}

/** Share of the foil scratched off before the card unwraps itself. */
export const REVEAL_COVERAGE = 0.48;

export interface FoilCardOptions {
  /** The element the card's canvas fills. */
  host: HTMLElement;
  /** The coin that follows a mouse while it scratches. */
  cursor: HTMLElement | null;
  fonts: CardFonts;
  words: CardWords;
  /** The hippo inside, once known. */
  tier: HippoKind | null;
  /** Pixels kept clear under the card for the caption. */
  bottom: number;
  /** Full screen, on the design board: the card sits in the board's frame. */
  board?: boolean;
  reduced: boolean;
  dark: boolean;
  /** The gift was opened before: start revealed, at rest. */
  opened: boolean;
  /** Enough foil is gone: ask to unwrap. */
  onTrigger: () => void;
  /** The reveal has landed. */
  onLanded: () => void;
  /** The first stroke on the foil. */
  onScratch?: () => void;
  /** The card turned over (true: the back shows). */
  onFlip: (back: boolean) => void;
}

/** What the stage asks of a card, 3D or flat. */
export interface FoilCardEngine {
  readonly kind: "3d" | "2d";
  readonly canvas: HTMLCanvasElement;
  /** `cover`: the foil can be scratched. `pending`: the server is asked, the scratches glow. `rest`: neither. */
  setMode(mode: "cover" | "pending" | "rest"): void;
  setWords(words: CardWords): void;
  setDark(dark: boolean): void;
  /** The server named the hippo: burn the foil off and spin to it. */
  reveal(tier: HippoKind): void;
  /** The unwrap failed: the foil grows back. */
  settleBack(): void;
  flip(back?: boolean): void;
  resize(): void;
  dispose(): void;
}

const NOISE = `vec3 m289(vec3 x){return x-floor(x*(1./289.))*289.;}vec2 m289(vec2 x){return x-floor(x*(1./289.))*289.;}vec3 pm(vec3 x){return m289(((x*34.)+1.)*x);}
float sn(vec2 v){const vec4 C=vec4(.211324865405187,.366025403784439,-.577350269189626,.024390243902439);vec2 i=floor(v+dot(v,C.yy));vec2 x0=v-i+dot(i,C.xx);vec2 i1=(x0.x>x0.y)?vec2(1.,0.):vec2(0.,1.);vec4 x12=x0.xyxy+C.xxzz;x12.xy-=i1;i=m289(i);vec3 p=pm(pm(i.y+vec3(0.,i1.y,1.))+i.x+vec3(0.,i1.x,1.));vec3 m=max(.5-vec3(dot(x0,x0),dot(x12.xy,x12.xy),dot(x12.zw,x12.zw)),0.);m=m*m;m=m*m;vec3 x=2.*fract(p*C.www)-1.;vec3 h=abs(x)-.5;vec3 ox=floor(x+.5);vec3 a0=x-ox;m*=1.79284291400159-.85373472095314*(a0*a0+h*h);vec3 g;g.x=a0.x*x0.x+h.x*x0.y;g.yz=a0.yz*x12.xz+h.yz*x12.yw;return 130.*dot(m,g);}
float fbm(vec2 p){float f=0.,a=.5;for(int i=0;i<4;i++){f+=a*sn(p);p*=2.02;a*=.5;}return f*.5+.5;}
`;
const VS = `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;

/**
 * A coloured metal plate: brushed gradient, circuit lines with travelling
 * light, a tilt sheen. A polished plate (`uMetal`, silver) adds brushed
 * lines and a bright specular band that sweeps across it.
 */
const PLATE = `uniform float uTime,uDark,uMetal;uniform vec2 uTilt;uniform vec3 uA,uB,uC;uniform sampler2D uWire;
vec3 plate(vec2 uv,float pulse){vec2 asp=vec2(1.6,1.);
 vec3 b=mix(uA,uB,smoothstep(-.2,1.2,uv.x*.35+uv.y*.65));
 vec2 d=(uv-vec2(.7-uTilt.x*.3,.66+uTilt.y*.3))*asp;b=mix(b,uC,.2*exp(-dot(d,d)*2.2));
 float gr=fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453);b*=1.+(gr-.5)*.08;
 vec3 lc=mix(uC,b*.6,uDark);float w=texture2D(uWire,uv).a;b=mix(b,lc,w*.55);
 float tr=fract(uTime*.08);float run=exp(-pow((uv.x*.8+uv.y*.2-(tr*1.8-.4))*7.,2.));b+=mix(uC,vec3(1.),.6)*w*(run*.3+pulse*.7)*(1.-uDark*.5);
 float s=dot(uv-.5,normalize(vec2(1.,.55)))+uTilt.x*.6-uTilt.y*.45;b+=mix(vec3(1.),uC,.4)*.14*exp(-pow((s-.05)*4.5,2.));
 b*=1.+uMetal*(sn(vec2(uv.x*1.5,uv.y*420.))*.032+sn(vec2(uv.x*6.,uv.y*60.))*.015);
 float sw=dot(uv-.5,normalize(vec2(1.,.45)))-(fract(uTime*.07)*2.8-1.4)+uTilt.x*.5-uTilt.y*.3;
 b+=uMetal*(vec3(1.)*.34*exp(-pow(sw*9.,2.))+vec3(.9,.95,1.)*.12*exp(-pow(sw*2.4,2.)));
 return b;}`;

const FRONT = `${NOISE}${PLATE}
uniform sampler2D uMask,uCover,uFace;uniform float uReveal,uShine,uGlint,uBurn;uniform vec3 uEdge;varying vec2 vUv;
vec3 cover(vec2 uv){float br=fbm(vec2(uv.x*2.,uv.y*110.))*.05;vec3 b=mix(vec3(.95,.96,.98),vec3(.8,.83,.89),uv.y*.5+br+fbm(uv*3.)*.25);
 float s=dot(uv-.5,normalize(vec2(1.,.7)))+uTilt.x*.7-uTilt.y*.5;b+=vec3(1.)*.26*exp(-pow(s*4.,2.));b+=vec3(.55,.72,1.)*.06*sin(s*11.+uTime*.3);
 vec4 c=texture2D(uCover,uv);return mix(b,c.rgb,c.a);}
void main(){float m=texture2D(uMask,vUv).r;float n=sn(vUv*vec2(46.,29.))*.5+sn(vUv*vec2(130.,80.))*.25;float mm=clamp(m+n*.22,0.,1.);
 float bn=fbm(vUv*vec2(4.8,3.)+3.7)*.75+fbm(vUv*vec2(19.,12.))*.25;float bmk=clamp((uBurn*1.25-bn)*5.+.5,0.,1.)*step(.001,uBurn);mm=max(mm,bmk);float burning=step(.001,uBurn)*(1.-uReveal);
 float rv=max(smoothstep(.48,.56,mm),uReveal);float e=smoothstep(.3,.5,mm)*(1.-smoothstep(.52,.72,mm))*(1.-uReveal);
 vec4 f=texture2D(uFace,vUv);vec3 post=mix(plate(vUv,uShine),f.rgb,f.a);vec3 r=post;vec3 c=cover(vUv)*(1.-.22*smoothstep(.12,.48,mm)*(1.-rv));
 vec3 col=mix(c,r,rv);float hole=smoothstep(.5,.66,mm)*(1.-uReveal);
 col+=(uEdge+vec3(.6)*smoothstep(.38,.5,mm))*e*(1.4+uShine*1.5+burning*2.);
 float ch=smoothstep(.05,.3,mm)*(1.-smoothstep(.3,.5,mm))*burning;col=mix(col,col*vec3(.55,.42,.35),ch*.7);
 col+=uEdge*uShine*hole*1.1+vec3(1.)*uShine*uShine*hole*.3;
 float gp=uGlint*2.6-1.3;float g=exp(-pow((dot(vUv-.5,normalize(vec2(1.,.4)))-gp)*7.,2.))*step(.001,uGlint)*step(uGlint,.999);
 col+=mix(vec3(1.),uC,.3)*g*.6;gl_FragColor=vec4(col,1.);}`;

/** The brushed silver back. */
const BACK = `${NOISE}uniform float uTime;uniform vec2 uTilt;uniform sampler2D uBack;varying vec2 vUv;
void main(){vec2 uv=vUv;vec3 b=mix(vec3(.74,.77,.82),vec3(.93,.94,.96),smoothstep(-.2,1.1,uv.x*.5+uv.y*.5-uTilt.x*.2));
 b*=1.+sn(vec2(uv.x*1.5,uv.y*420.))*.045+sn(vec2(uv.x*6.,uv.y*60.))*.02;
 float s=dot(uv-.5,normalize(vec2(1.,.5)))-uTilt.x*.7+uTilt.y*.4;b+=vec3(1.)*.3*exp(-pow((s+.05)*4.,2.))+vec3(.85,.9,1.)*.12*exp(-pow((s-.45)*6.,2.));
 b*=1.+(fract(sin(dot(floor(gl_FragCoord.xy),vec2(12.9898,78.233)))*43758.5453)-.5)*.05;
 vec4 f=texture2D(uBack,uv);gl_FragColor=vec4(mix(b,f.rgb,f.a),1.);}`;

const SHADOW = `uniform float uO;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*vec2(6.08,4.2);vec2 d=abs(p)-vec2(1.45,.85);float s=length(max(d,0.))+min(max(d.x,d.y),0.);gl_FragColor=vec4(.05,.12,.35,uO*(1.-smoothstep(-.3,.75,s)));}`;

const RAYS = `${NOISE}uniform float uTime,uB,uF;uniform vec3 uC1,uC2;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*28.;float r=length(p*vec2(.62,1.)),a=atan(p.y,p.x);
 float ry=pow(.5+.5*sin(a*13.+uTime*.12+sn(vec2(a*2.,uTime*.08))*1.6),7.)+.7*pow(.5+.5*sin(a*21.-uTime*.08+1.7),11.);
 float fall=exp(-r*.3)*smoothstep(1.3,2.8,r),glow=exp(-r*r*.16);float al=(ry*fall*.55+glow*.3)*uB+(glow*.8+ry*fall*.5)*uF;
 gl_FragColor=vec4(mix(uC1,uC2,glow*.6+uF*.3),clamp(al,0.,.7));}`;

const SPARK_VS = `attribute float aA,aS,aC;varying float vA,vC;uniform float uPx;void main(){vA=aA;vC=aC;vec4 mv=modelViewMatrix*vec4(position,1.);gl_PointSize=aS*uPx/-mv.z;gl_Position=projectionMatrix*mv;}`;
const SPARK_FS = `uniform vec3 uC1,uC2;uniform float uW;varying float vA,vC;void main(){vec2 p=gl_PointCoord-.5;float d=length(p);float core=exp(-d*d*30.);float fl=(exp(-abs(p.x)*30.)*exp(-abs(p.y)*6.)+exp(-abs(p.y)*30.)*exp(-abs(p.x)*6.))*step(.45,vC);float a=clamp(core*1.4+fl*.9,0.,1.)*vA;if(a<.02)discard;vec3 col=mix(mix(uC1,uC2,fract(vC*3.1)),vec3(1.),core*uW);gl_FragColor=vec4(col,a);}`;

const HALO = `uniform float uI;uniform vec3 uC;varying vec2 vUv;void main(){vec2 p=(vUv-.5)*vec2(5.12,3.8);vec2 d=abs(p)-vec2(1.5,.9);float s=length(max(d,0.))+min(max(d.x,d.y),0.)-.12;gl_FragColor=vec4(uC,uI*.85*exp(-max(s,0.)*5.));}`;


/** Timing of the reveal, in seconds: the glow through the scratches, then two spins. */
const SH = 0.75;
const SP = 1.5;
const REST = { x: -0.09, y: -0.16, z: 0.05 };
/** The foil growing back after a failed unwrap. */
const SETTLE = 0.4;
/** How long the hippo's colours take to come through the foil. */
const TINT = 0.5;

const ease3 = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const sstep = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface Particle {
  life: number;
  max: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  s: number;
  c: number;
  tw: number;
}

/**
 * The 3D card in `options.host`, or null when it cannot be drawn (no WebGL,
 * or three.js failed to load). The caller then draws the flat card.
 */
export async function createFoilCard3d(options: FoilCardOptions): Promise<FoilCardEngine | null> {
  if (!canUseWebgl()) return null;
  let THREE: Three;
  try {
    THREE = await loadFoilCard3d();
  } catch {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none";
  options.host.appendChild(canvas);
  try {
    return build(THREE, canvas, options);
  } catch {
    canvas.remove();
    return null;
  }
}

function build(THREE: Three, canvas: HTMLCanvasElement, o: FoilCardOptions): FoilCardEngine {
  const LINEAR = THREE.LinearSRGBColorSpace;
  /** Colours go to the shaders as written, as in the design (no colour management). */
  const setColour = (target: InstanceType<Three["Color"]>, hex: string) => target.setStyle(hex, LINEAR);

  const fonts = o.fonts;
  let words = o.words;
  const reduced = o.reduced;
  let tier: HippoKind | null = o.tier;
  let look: CardLook = tier ? CARD_LOOKS[tier] : MYSTERY_LOOK;

  // The art.
  const maskC = makeCanvas(MASK_W, MASK_H);
  const mctx = maskC.getContext("2d")!;
  const coverC = makeCanvas(CW, CH);
  const faceC = makeCanvas(CW, CH);
  const backC = makeCanvas(CW, CH);
  const wireC = makeCanvas(CW, CH);
  const small = makeCanvas(96, 60);
  const sctx = small.getContext("2d", { willReadFrequently: true })!;

  const R3 = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  R3.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  R3.setClearColor(0, 0);
  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  cam.position.z = 10;
  // r155+ lights are physical: the design's intensities times pi.
  scene.add(new THREE.AmbientLight(0xffffff, 0.8 * Math.PI));
  const dl = new THREE.DirectionalLight(0xffffff, 0.9 * Math.PI);
  dl.position.set(3, 4, 6);
  scene.add(dl);
  const root = new THREE.Group();
  const card = new THREE.Group();
  const pivot = new THREE.Group();
  scene.add(root);
  root.add(pivot);
  pivot.add(card);

  const W = CARD_W;
  const H = CARD_H;
  const D = 0.045;
  const RAD = 0.15;
  const sh = new THREE.Shape();
  sh.moveTo(-W / 2 + RAD, -H / 2);
  sh.lineTo(W / 2 - RAD, -H / 2);
  sh.quadraticCurveTo(W / 2, -H / 2, W / 2, -H / 2 + RAD);
  sh.lineTo(W / 2, H / 2 - RAD);
  sh.quadraticCurveTo(W / 2, H / 2, W / 2 - RAD, H / 2);
  sh.lineTo(-W / 2 + RAD, H / 2);
  sh.quadraticCurveTo(-W / 2, H / 2, -W / 2, H / 2 - RAD);
  sh.lineTo(-W / 2, -H / 2 + RAD);
  sh.quadraticCurveTo(-W / 2, -H / 2, -W / 2 + RAD, -H / 2);
  const faceGeo = () => {
    const g = new THREE.ShapeGeometry(sh, 16);
    const p = g.attributes.position;
    const uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + W / 2) / W, (p.getY(i) + H / 2) / H);
    return g;
  };

  const disposables: Array<{ dispose(): void }> = [];
  const keep = <T extends { dispose(): void }>(thing: T): T => {
    disposables.push(thing);
    return thing;
  };

  const sideMat = keep(new THREE.MeshStandardMaterial({ color: 0xd3d8e0, metalness: 0.7, roughness: 0.28 }));
  const hidden = keep(new THREE.MeshBasicMaterial({ visible: false }));
  const body = keep(new THREE.ExtrudeGeometry(sh, { depth: D, bevelEnabled: false, curveSegments: 16 }));
  body.translate(0, 0, -D / 2);
  card.add(new THREE.Mesh(body, [hidden, sideMat]));

  const ctex = (c: HTMLCanvasElement) => {
    const t = keep(new THREE.CanvasTexture(c));
    t.anisotropy = R3.capabilities.getMaxAnisotropy();
    return t;
  };
  const tMask = keep(new THREE.CanvasTexture(maskC));
  const tCover = ctex(coverC);
  const tWire = ctex(wireC);
  const tFace = ctex(faceC);
  const tBack = ctex(backC);

  const U = {
    uTime: { value: 0 },
    uTilt: { value: new THREE.Vector2() },
    uA: { value: new THREE.Color() },
    uB: { value: new THREE.Color() },
    uC: { value: new THREE.Color() },
    uDark: { value: 0 },
    uMetal: { value: 0 },
  };
  const front = keep(
    new THREE.ShaderMaterial({
      uniforms: {
        ...U,
        uEdge: { value: new THREE.Color() },
        uMask: { value: tMask },
        uCover: { value: tCover },
        uFace: { value: tFace },
        uWire: { value: tWire },
        uReveal: { value: 0 },
        uShine: { value: 0 },
        uGlint: { value: 0 },
        uBurn: { value: 0 },
      },
      vertexShader: VS,
      fragmentShader: FRONT,
    }),
  );
  const back = keep(
    new THREE.ShaderMaterial({ uniforms: { ...U, uBack: { value: tBack } }, vertexShader: VS, fragmentShader: BACK }),
  );
  const fGeo = keep(faceGeo());
  const bGeo = keep(faceGeo());
  const fm = new THREE.Mesh(fGeo, front);
  fm.position.z = D / 2 + 0.001;
  card.add(fm);
  const bm = new THREE.Mesh(bGeo, back);
  bm.rotation.y = Math.PI;
  bm.position.z = -D / 2 - 0.001;
  card.add(bm);

  // The shadow under the card.
  const shadowMat = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uO: { value: 0.16 } },
      vertexShader: VS,
      fragmentShader: SHADOW,
    }),
  );
  const shadow = new THREE.Mesh(keep(new THREE.PlaneGeometry(W * 1.9, H * 2.1)), shadowMat);
  shadow.position.set(0, -0.28, -1.1);
  root.add(shadow);

  // Rays behind it.
  const raysMat = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: U.uTime,
        uB: { value: 0 },
        uF: { value: 0 },
        uC1: { value: new THREE.Color() },
        uC2: { value: new THREE.Color() },
      },
      vertexShader: VS,
      fragmentShader: RAYS,
    }),
  );
  const rays = new THREE.Mesh(keep(new THREE.PlaneGeometry(28, 28)), raysMat);
  rays.position.z = -1.6;
  root.add(rays);

  // Sparkle.
  const N = 520;
  const pg = keep(new THREE.BufferGeometry());
  const pp = new Float32Array(N * 3);
  const pa = new Float32Array(N);
  const ps = new Float32Array(N);
  const pc = new Float32Array(N);
  pg.setAttribute("position", new THREE.BufferAttribute(pp, 3));
  pg.setAttribute("aA", new THREE.BufferAttribute(pa, 1));
  pg.setAttribute("aS", new THREE.BufferAttribute(ps, 1));
  pg.setAttribute("aC", new THREE.BufferAttribute(pc, 1));
  const ptsMat = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uPx: { value: 1 },
        uW: { value: 0 },
        uC1: { value: new THREE.Color() },
        uC2: { value: new THREE.Color() },
      },
      vertexShader: SPARK_VS,
      fragmentShader: SPARK_FS,
    }),
  );
  const pts = new THREE.Points(pg, ptsMat);
  root.add(pts);
  const P: Particle[] = Array.from({ length: N }, () => ({
    life: 0,
    max: 1,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    s: 1,
    c: 0,
    tw: 1,
  }));
  /** 0: a drift around the card, 1: a burst from it, 2: embers off the burning foil. */
  const emit = (n: number, mode: 0 | 1 | 2) => {
    for (let k = 0; k < n; k++) {
      const p = P.find((q) => q.life <= 0);
      if (!p) return;
      const a = Math.random() * Math.PI * 2;
      if (mode === 2) {
        p.x = (Math.random() - 0.5) * W;
        p.y = (Math.random() - 0.5) * H;
        p.z = 0.1;
        p.vx = (Math.random() - 0.5) * 0.8;
        p.vy = 0.5 + Math.random() * 1.2;
        p.vz = 0.3 + Math.random();
        p.max = p.life = 0.6 + Math.random() * 0.9;
        p.s = 6 + Math.random() * 9;
      } else if (mode === 1) {
        const sp = 0.8 + Math.random() * 3.6;
        p.x = Math.cos(a) * 0.5;
        p.y = Math.sin(a) * 0.3;
        p.z = 0.2 + Math.random() * 0.6;
        p.vx = Math.cos(a) * sp;
        p.vy = Math.sin(a) * sp * 0.8 + 0.3;
        p.vz = (Math.random() - 0.5) * 0.5;
        p.max = p.life = 1.2 + Math.random() * 1.8;
        p.s = 6 + Math.random() * 12;
      } else {
        const r = 1.2 + Math.random() * 2.6;
        p.x = Math.cos(a) * r * 1.5;
        p.y = Math.sin(a) * r;
        p.z = -0.5 + Math.random() * 1.2;
        p.vx = Math.cos(a) * 0.08;
        p.vy = 0.05 + Math.random() * 0.12;
        p.vz = 0;
        p.max = p.life = 2.5 + Math.random() * 3;
        p.s = 5 + Math.random() * 10;
      }
      p.c = Math.random();
      p.tw = 3 + Math.random() * 9;
    }
  };

  // The rim glow behind the card.
  const haloMat = keep(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uI: { value: 0 }, uC: { value: new THREE.Color() } },
      vertexShader: VS,
      fragmentShader: HALO,
    }),
  );
  const halo = new THREE.Mesh(keep(new THREE.PlaneGeometry(W * 1.6, H * 1.9)), haloMat);
  halo.position.z = -0.3;
  root.add(halo);

  let revealed = false;
  let pending = false;
  let revT = -1;
  let landed = false;
  let swapped = false;
  let burst = 0;
  let flash = 0;
  let count = 0;
  let flip = 0;
  let flipT = 0;
  let flipV = 0;
  let spin = 0;
  let lift = 0;
  let pop = 0;
  let popV = 0;
  let glint = 0;
  let scratching = false;
  let scratchable = false;
  let triggered = false;
  let last: { x: number; y: number } | null = null;
  let moves = 0;
  let cov = 0;
  let speed = 0;
  let lastT = 0;
  let settle = -1;
  let tint = 1;
  let tintFrom: CardLook = look;
  let pose = 0;
  let disposed = false;
  let frame = 0;
  let scratchedOnce = false;
  const tilt = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
  const ptr = { x: 0, y: 0, in: false };
  let size = { w: 1, h: 1, unit: 1, cx: 0, cy: 0, cw: 1 };

  const lerpHex = (a: string, b: string, t: number) => {
    const ca = new THREE.Color();
    const cb = new THREE.Color();
    setColour(ca, a);
    setColour(cb, b);
    return ca.lerp(cb, t);
  };
  const lerp3 = (a: readonly number[], b: readonly number[], t: number): [number, number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];

  /** Sets the plate's and the light's colours, `t` of the way from the last look to this one. */
  const palette = (t = 1) => {
    const from = tintFrom;
    U.uA.value.copy(lerpHex(from.pal[0], look.pal[0], t));
    U.uB.value.copy(lerpHex(from.pal[1], look.pal[1], t));
    U.uC.value.copy(lerpHex(from.pal[2], look.pal[2], t));
    U.uDark.value = from.dark + (look.dark - from.dark) * t;
    U.uMetal.value = from.metal + (look.metal - from.metal) * t;
    haloMat.uniforms.uC.value.setRGB(...lerp3(from.rays[1], look.rays[1], t));
    front.uniforms.uEdge.value.setRGB(...lerp3(from.edge, look.edge, t));
    for (const m of [raysMat, ptsMat]) {
      m.uniforms.uC1.value.setRGB(...lerp3(from.rays[0], look.rays[0], t));
      m.uniforms.uC2.value.setRGB(...lerp3(from.rays[1], look.rays[1], t));
    }
  };

  const figureValue = () => words.face?.figure?.value ?? 0;
  const paintFace = (v: number, blur = 0) => {
    drawFace(faceC, look, tier ? words.face : null, words.cover.eyebrow, fonts, v, blur);
    tFace.needsUpdate = true;
  };
  const paintBack = () => {
    drawBack(backC, look, words.back, words.cover.eyebrow, fonts);
    tBack.needsUpdate = true;
  };
  const paintCover = () => {
    drawCover(coverC, words.cover, fonts);
    tCover.needsUpdate = true;
  };

  drawWires(wireC);
  tWire.needsUpdate = true;
  paintCover();
  mctx.fillStyle = "#000";
  mctx.fillRect(0, 0, MASK_W, MASK_H);
  tMask.needsUpdate = true;
  palette();
  paintFace(0);
  paintBack();
  ptsMat.uniforms.uW.value = o.dark ? 1 : 0.15;

  const finish = () => o.onLanded();

  const showOpened = () => {
    revealed = landed = swapped = true;
    front.uniforms.uReveal.value = 1;
    count = figureValue();
    paintFace(count);
    burst = look.burst;
    revT = SH + SP + 10;
  };
  if (o.opened && tier) showOpened();

  // Input.
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const rect = () => canvas.getBoundingClientRect();
  const cast = (e: PointerEvent, objs: InstanceType<Three["Object3D"]>[]) => {
    const r = rect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, cam);
    return ray.intersectObjects(objs)[0];
  };
  const hit = (e: PointerEvent) => cast(e, [fm])?.uv ?? null;
  const onCard = (e: PointerEvent) => !!cast(e, [fm, bm]);
  const cursor = o.cursor;
  const moveCursor = (e: PointerEvent, on: boolean) => {
    if (!cursor) return;
    const r = rect();
    cursor.style.translate = `${e.clientX - r.left}px ${e.clientY - r.top}px`;
    cursor.classList.toggle("on", on && e.pointerType === "mouse");
  };

  const checkCover = () => {
    sctx.drawImage(maskC, 0, 0, 96, 60);
    const d = sctx.getImageData(0, 0, 96, 60).data;
    let k = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 110) k++;
    cov = k / (96 * 60);
    if (cov > REVEAL_COVERAGE && !triggered) {
      triggered = true;
      scratching = false;
      cursor?.classList.remove("on", "down");
      o.onTrigger();
    }
  };

  const scratchAt = (u: number, v: number) => {
    const now = performance.now();
    const x = u * MASK_W;
    const y = (1 - v) * MASK_H;
    if (last) {
      const dd = Math.hypot(x - last.x, y - last.y);
      const dtm = Math.max(8, now - lastT);
      speed = speed * 0.75 + (dd / dtm) * 0.25;
    }
    lastT = now;
    const base = 26 + Math.min(34, speed * 16) + cov * 80;
    const steps = last ? Math.max(1, Math.ceil(Math.hypot(x - last.x, y - last.y) / 6)) : 1;
    for (let i = 1; i <= steps; i++) {
      const px = last ? last.x + ((x - last.x) * i) / steps : x;
      const py = last ? last.y + ((y - last.y) * i) / steps : y;
      const r = base + Math.random() * 10;
      const g = mctx.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.6, "rgba(255,255,255,.9)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      mctx.fillStyle = g;
      mctx.beginPath();
      mctx.arc(px, py, r, 0, 7);
      mctx.fill();
    }
    last = { x, y };
    tMask.needsUpdate = true;
    if (++moves % 6 === 0) checkCover();
  };

  const canScratch = () => scratchable && !revealed && !pending && !triggered && settle < 0;

  const onMove = (e: PointerEvent) => {
    const r = rect();
    ptr.x = e.clientX - r.left;
    ptr.y = e.clientY - r.top;
    ptr.in = true;
    const uv = canScratch() ? hit(e) : null;
    moveCursor(e, !!uv);
    canvas.style.cursor = uv && e.pointerType === "mouse" ? "none" : landed && onCard(e) ? "pointer" : "default";
    if (scratching && uv) scratchAt(uv.x, uv.y);
    else {
      last = null;
      speed *= 0.5;
    }
  };
  let downAt: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    if (revealed) {
      downAt = landed && onCard(e) ? { x: e.clientX, y: e.clientY } : null;
      return;
    }
    if (!canScratch()) return;
    const uv = hit(e);
    if (!uv) return;
    e.preventDefault();
    scratching = true;
    last = null;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone.
    }
    cursor?.classList.add("down");
    if (!scratchedOnce) {
      scratchedOnce = true;
      o.onScratch?.();
    }
    scratchAt(uv.x, uv.y);
  };
  const up = () => {
    scratching = false;
    last = null;
    cursor?.classList.remove("down");
  };
  const onUp = (e: PointerEvent) => {
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 8 && onCard(e)) doFlip();
    downAt = null;
    if (scratching) checkCover();
    up();
  };
  const onLeave = () => {
    ptr.in = false;
    cursor?.classList.remove("on");
  };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("pointerleave", onLeave);

  const doFlip = (to?: boolean) => {
    if (!landed) return;
    const next = to === undefined ? !flip : to;
    if (!!flip === next) return;
    flip = next ? 1 : 0;
    flipV += flip ? 1.2 : -1.2;
    o.onFlip(next);
  };

  const resize = () => {
    const r = o.host.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    R3.setSize(w, h, false);
    cam.aspect = w / h;
    cam.updateProjectionMatrix();
    const unit = (2 * 10 * Math.tan((15 * Math.PI) / 180)) / h;
    const lay = cardLayout(w, h, o.bottom, o.board);
    root.scale.setScalar((lay.width * unit) / W);
    root.position.set((lay.cx - w / 2) * unit, -(lay.cy - h / 2) * unit, 0);
    const px = 10 * R3.getPixelRatio() * Math.max(0.5, lay.width / 635);
    ptsMat.uniforms.uPx.value = px;
    size = { w, h, unit, cx: lay.cx, cy: lay.cy, cw: lay.width };
  };
  resize();

  const clock = new THREE.Clock();
  const loop = () => {
    if (disposed) return;
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    U.uTime.value = reduced ? 8 : t;

    // Tilt toward the pointer, on a light spring.
    if (ptr.in && !reduced && (!revealed || landed)) {
      const ch = size.cw / (W / H);
      const sx = (ptr.x - size.cx) / (size.cw * 0.9);
      const sy = (ptr.y - size.cy) / (ch * 1.1);
      const k = scratching ? 0.35 : 1;
      tilt.tx = Math.max(-1, Math.min(1, sx)) * 0.27 * k;
      tilt.ty = Math.max(-1, Math.min(1, sy)) * 0.21 * k;
    } else {
      tilt.tx = reduced ? 0 : Math.sin(t * 0.35) * 0.06;
      tilt.ty = reduced ? 0 : Math.cos(t * 0.3) * 0.04;
    }
    tilt.vx += ((tilt.tx - tilt.x) * 70 - tilt.vx * 12) * dt;
    tilt.vy += ((tilt.ty - tilt.y) * 70 - tilt.vy * 12) * dt;
    tilt.x += tilt.vx * dt;
    tilt.y += tilt.vy * dt;

    // A click turns it over: snappy, with a small overshoot.
    {
      const g = flip ? 1 : 0;
      flipV += ((g - flipT) * 150 - flipV * 15) * dt;
      flipT += flipV * dt;
      if (reduced) {
        flipT = g;
        flipV = 0;
      }
    }

    // The foil grows back after a failed unwrap.
    if (settle >= 0) {
      settle += dt;
      mctx.fillStyle = `rgba(0,0,0,${Math.min(1, dt * 9)})`;
      mctx.fillRect(0, 0, MASK_W, MASK_H);
      tMask.needsUpdate = true;
      if (settle >= SETTLE) {
        mctx.fillStyle = "#000";
        mctx.fillRect(0, 0, MASK_W, MASK_H);
        settle = -1;
        cov = 0;
        triggered = false;
      }
    }

    // The hippo's colours come through as the foil goes.
    if (tint < 1) {
      tint = Math.min(1, tint + dt / TINT);
      palette(tint);
    }

    // Rays build up behind the card while it is scratched.
    if (!revealed && !reduced) burst += (look.burst * 0.5 * Math.pow(Math.min(1, cov / REVEAL_COVERAGE), 1.6) - burst) * Math.min(1, dt * 3);
    // Waiting for the server: the scratched edges glow softly.
    if (pending && !revealed) front.uniforms.uShine.value = reduced ? 0.15 : 0.12 + 0.1 * Math.sin(t * 5);

    // The reveal: a glow through the scratches as the foil burns off, two spins easing into place, a landing burst.
    if (revealed && !reduced && revT >= 0) {
      revT += dt;
      const shp = Math.min(1, revT / SH);
      const ft = revT - SH;
      front.uniforms.uShine.value = swapped ? 0 : Math.sin(Math.min(1, shp) * Math.PI) * 0.45;
      front.uniforms.uBurn.value = shp < 1 ? Math.max(0.001, shp * shp * (3 - 2 * shp)) : 1;
      if (shp < 1 && Math.random() < dt * 130) emit(2, 2);
      const sp = Math.max(0, Math.min(1, ft / SP));
      const e = ease3(sp);
      spin = landed ? 0 : e * Math.PI * 2;
      lift = landed ? 0 : sstep(0, 0.35, sp) * (1 - sstep(0.5, 1, sp));
      if (!swapped && spin > Math.PI / 2) {
        swapped = true;
        front.uniforms.uReveal.value = 1;
      }
      if (!landed) burst += (look.burst * (0.45 + 0.55 * shp) - burst) * Math.min(1, dt * 4);
      if (!landed && sp >= 1) {
        landed = true;
        spin = 0;
        lift = 0;
        flash = 0.5;
        popV = 0.4;
        glint = 0.001;
        burst = look.burst;
        emit(240, 1);
        finish();
      }
    }
    if (landed && !reduced) {
      const age = revT - SH - SP;
      flash = Math.max(0, 0.6 - age * 1.2);
      burst += (look.burst * (0.35 + 0.65 * Math.exp(-age * 0.9)) - burst) * Math.min(1, dt * 3);
      if (glint > 0) {
        glint += dt / 0.9;
        if (glint >= 1) glint = 0;
      }
      front.uniforms.uGlint.value = glint;
      // The figure rolls up to its number.
      const n = figureValue();
      const cp = Math.min(1, Math.max(0, (age - 0.45) / 1.8));
      const v = n * (1 - Math.pow(1 - cp, 3));
      if (Math.abs(v - count) > 0.001) {
        count = v;
        paintFace(cp >= 1 ? n : v, 1 - cp);
      }
      if (Math.random() < dt * 30 * look.burst) emit(1, 0);
    }
    if (landed && reduced) burst = look.burst * 0.4;
    haloMat.uniforms.uI.value = landed
      ? reduced
        ? 0.5
        : 0.45 + 0.55 * Math.exp(-(revT - SH - SP) * 1.2)
      : Math.min(0.6, burst * 0.6);

    // It tips a little only while it turns, and rests straight.
    const turning = Math.max(lift, Math.min(1, Math.abs(Math.sin(flipT * Math.PI)) * 1.2));
    pose += (turning - pose) * Math.min(1, dt * 6);
    pivot.rotation.set(tilt.y + REST.x * pose, tilt.x + REST.y * pose + flipT * Math.PI + spin, REST.z * pose);
    pivot.position.y = reduced ? 0 : Math.sin(t * 0.8) * 0.015;
    U.uTilt.value.set(tilt.x * 2, tilt.y * 2);
    popV += ((0 - pop) * 90 - popV * 9) * dt;
    pop += popV * dt;
    card.scale.setScalar(1 + pop * 0.04);
    pivot.position.z = pop * 0.1 + lift * 1.3 + Math.abs(Math.sin(flipT * Math.PI)) * 0.35;
    shadow.position.x = -tilt.x * 0.6;
    shadow.position.y = -0.28 + tilt.y * 0.5 - lift * 0.2;
    shadowMat.uniforms.uO.value = 0.16 - lift * 0.07 - pop * 0.03;
    raysMat.uniforms.uB.value = burst;
    raysMat.uniforms.uF.value = flash;

    for (let i = 0; i < N; i++) {
      const p = P[i];
      if (p.life > 0) {
        p.life -= dt;
        p.vx *= Math.pow(0.25, dt);
        p.vy = p.vy * Math.pow(0.25, dt) + 0.06 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const f = p.life / p.max;
        pa[i] = Math.min(1, Math.sin(Math.PI * f) * 1.8) * (0.55 + 0.45 * Math.sin(t * p.tw + i));
      } else pa[i] = 0;
      pp[i * 3] = p.x;
      pp[i * 3 + 1] = p.y;
      pp[i * 3 + 2] = p.z;
      ps[i] = p.s;
      pc[i] = p.c;
    }
    for (const name of ["position", "aA", "aS", "aC"]) pg.attributes[name].needsUpdate = true;

    R3.render(scene, cam);
    frame = requestAnimationFrame(loop);
  };
  frame = requestAnimationFrame(loop);

  return {
    kind: "3d",
    canvas,
    setMode(mode) {
      scratchable = mode === "cover";
      pending = mode === "pending";
      if (!scratchable) {
        scratching = false;
        cursor?.classList.remove("on", "down");
      }
      if (!pending && !revealed) front.uniforms.uShine.value = 0;
    },
    setWords(next) {
      words = next;
      paintCover();
      paintFace(landed ? (count || figureValue()) : 0);
      paintBack();
    },
    setDark(dark) {
      ptsMat.uniforms.uW.value = dark ? 1 : 0.15;
    },
    reveal(next) {
      if (revealed) return;
      pending = false;
      scratching = false;
      cursor?.classList.remove("on", "down");
      tintFrom = look;
      tier = next;
      look = CARD_LOOKS[next];
      paintFace(0);
      paintBack();
      revealed = true;
      revT = 0;
      if (reduced) {
        tint = 1;
        palette(1);
        front.uniforms.uReveal.value = 1;
        swapped = landed = true;
        count = figureValue();
        paintFace(count);
        finish();
        return;
      }
      tint = 0;
      emit(20, 1);
    },
    settleBack() {
      if (revealed) return;
      pending = false;
      front.uniforms.uShine.value = 0;
      settle = 0;
      last = null;
      popV -= 0.3;
    },
    flip(to) {
      doFlip(to);
    },
    resize,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", onLeave);
      disposables.forEach((d) => d.dispose());
      R3.dispose();
      R3.forceContextLoss();
      canvas.remove();
    },
  };
}

/** Reduced motion, read live. */
export function systemReducesMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export type { CardWords } from "./foil-card-art";
