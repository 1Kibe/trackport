// Reserva em WebGL para navegadores sem WebGPU. Mesma conta do silk.wgsl.

const VERTEX = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `precision mediump float;uniform vec2 r;uniform float t;uniform float l;
vec2 h(vec2 p){p=vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3)));return -1.+2.*fract(sin(p)*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);return mix(mix(dot(h(i),f),dot(h(i+vec2(1.,0.)),f-vec2(1.,0.)),u.x),mix(dot(h(i+vec2(0.,1.)),f-vec2(0.,1.)),dot(h(i+vec2(1.,1.)),f-vec2(1.,1.)),u.x),u.y);}
float fb(vec2 p){float v=0.,a=.5;mat2 m=mat2(1.6,1.2,-1.2,1.6);for(int i=0;i<5;i++){v+=a*n(p);p=m*p;a*=.5;}return v;}
void main(){vec2 uv=gl_FragCoord.xy/r;vec2 p=uv*vec2(r.x/r.y,1.)*1.25;float s=t*.03;
vec2 q=vec2(fb(p+vec2(0.,s)),fb(p+vec2(5.2,1.3)-s));
vec2 w=vec2(fb(p+1.7*q+vec2(1.7,9.2)+.5*s),fb(p+1.7*q+vec2(8.3,2.8)-.4*s));
float f=fb(p+1.6*w);float b=clamp(.48+1.3*f+.8*(uv.y-.45)+.35*(uv.x-.5),0.,1.);
vec3 c0=mix(vec3(.008,.01,.06),vec3(.74,.77,.97),l);vec3 c1=mix(vec3(.05,.06,.31),vec3(.85,.81,.99),l);
vec3 c2=mix(vec3(.36,.15,.54),vec3(.91,.84,.96),l);vec3 c3=mix(vec3(.92,.70,.22),vec3(1.,.89,.58),l);
vec3 c=mix(c0,c1,smoothstep(.04,.4,b));c=mix(c,c2,smoothstep(.38,.72,b));c=mix(c,c3,smoothstep(.68,.98,b));
float k=smoothstep(.45,.95,length(w));c+=.05*(1.-l)*vec3(.9,.7,.35)*k;c=mix(c,vec3(1.),l*.62*k);
c=mix(c,c*vec3(.86,.85,.98),l*(1.-smoothstep(0.,.3,b)));gl_FragColor=vec4(c,1.);}`;

export interface Renderer {
  draw(time: number, light: number): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createWebGLRenderer(canvas: HTMLCanvasElement): Renderer | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "low-power" });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const uR = gl.getUniformLocation(prog, "r");
  const uT = gl.getUniformLocation(prog, "t");
  const uL = gl.getUniformLocation(prog, "l");
  return {
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    },
    draw(time, light) {
      gl.uniform2f(uR, canvas.width, canvas.height);
      gl.uniform1f(uT, time);
      gl.uniform1f(uL, light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
    },
  };
}
