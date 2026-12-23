// A WebGL pass receives decoded pictures, never a path, user-supplied source
// code, a timeline clock or an audio track. UV (0, 0) is the top left.
export type PixelPass = {
  fragment: string
  time: number
  progress: number
  strength: number
  motion?: readonly [number, number, number?, number?]
}

// Intermediate framebuffers store the top row at v=0, like DOM textures.
// Only the final draw targets the browser's bottom-left GL drawing buffer.
const vertex = `attribute vec2 point;
uniform float yDirection;
varying vec2 uv;
void main(){ uv=vec2(.5+.5*point.x,.5+.5*point.y*yDirection); gl_Position=vec4(point,0.,1.); }`
const library = `precision highp float;
varying vec2 uv;
uniform sampler2D sourceA, sourceB;
uniform vec2 size, fitA, fitB;
uniform vec4 motion;
uniform float time, progress, strength;
const float PI=3.14159265359;
float sat(float x){return clamp(x,0.,1.);}
float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}
float hash(vec2 p){vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
float noise(vec2 p){
 vec2 i=floor(p),q=fract(p);q=q*q*(3.-2.*q);
 return mix(mix(hash(i),hash(i+vec2(1,0)),q.x),mix(hash(i+vec2(0,1)),hash(i+1.),q.x),q.y);
}
float fbm(vec2 p){return .56*noise(p)+.27*noise(p*2.1+5.7)+.12*noise(p*4.25-1.3)+.05*noise(p*8.9);}
vec2 mirrorUV(vec2 p){return 1.-abs(mod(p,2.)-1.);}
vec2 rotateXY(vec2 p,float t){float c=cos(t),s=sin(t);return mat2(c,s,-s,c)*p;}
vec4 fitted(sampler2D tex,vec2 p,vec2 fit){
 vec2 v=(p-.5)/fit+.5;
 if(any(lessThan(v,vec2(0)))||any(greaterThan(v,vec2(1))))return vec4(0);
 return texture2D(tex,v);
}
vec4 first(vec2 p){return fitted(sourceA,p,fitA);}
vec4 second(vec2 p){return fitted(sourceB,p,fitB);}
vec3 rgb(vec2 p){return first(clamp(p,vec2(0),vec2(1))).rgb;}
vec3 edge(vec2 p,vec2 d){
 vec3 a=rgb(p-d),b=rgb(p+vec2(0,-d.y)),c=rgb(p+vec2(d.x,-d.y));
 vec3 e=rgb(p-vec2(d.x,0)),g=rgb(p+vec2(d.x,0));
 vec3 h=rgb(p+vec2(-d.x,d.y)),i=rgb(p+vec2(0,d.y)),j=rgb(p+d);
 vec3 dx=c+2.*g+j-a-2.*e-h,dy=h+2.*i+j-a-2.*b-c;
 return sqrt(dx*dx+dy*dy)*.25;
}
vec3 blur9(vec2 p,vec2 d){
 return .2*rgb(p)+.1*(rgb(p+d)+rgb(p-d)+rgb(p+vec2(-d.x,d.y))+rgb(p+vec2(d.x,-d.y))
  +rgb(p+vec2(1.45*d.x,0))+rgb(p-vec2(1.45*d.x,0))+rgb(p+vec2(0,1.45*d.y))+rgb(p-vec2(0,1.45*d.y)));
}
`
const main = `
void main(){
 vec4 a=first(uv); vec4 result=paint(uv,a);
 gl_FragColor=mix(a,clamp(result,0.,1.),strength);
}`

function dimensions(input: CanvasImageSource) {
  if ('videoWidth' in input) return [input.videoWidth, input.videoHeight]
  if ('naturalWidth' in input) return [input.naturalWidth, input.naturalHeight]
  if ('displayWidth' in input) return [input.displayWidth, input.displayHeight]
  return [Number(input.width), Number(input.height)]
}

function makeProgram(gl: WebGLRenderingContext, fragment: string) {
  const program = gl.createProgram()!
  try {
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, library + fragment + main]] as const) {
      const shader = gl.createShader(type)!
      gl.shaderSource(shader, code)
      gl.compileShader(shader)
      gl.attachShader(program, shader)
      gl.deleteShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'GLSL compilation failed')
    }
    gl.bindAttribLocation(program, 0, 'point')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'GLSL link failed')
    const uniform = (key: string) => gl.getUniformLocation(program, key)
    return { program, yDirection: uniform('yDirection'), size: uniform('size'), time: uniform('time'), progress: uniform('progress'), strength: uniform('strength'),
      motion: uniform('motion'), fit: [uniform('fitA'), uniform('fitB')], samplers: [uniform('sourceA'), uniform('sourceB')] }
  } catch (error) { gl.deleteProgram(program); throw error }
}

// Share one context per Remotion tab. A canvas per timeline clip would exceed
// Chromium's WebGL context limit when scrubbing a long project.
function createRenderer() {
  const surface = document.createElement('canvas')
  const gl = surface.getContext('webgl', { antialias: false, depth: false, alpha: true, premultipliedAlpha: false })
  if (!gl) return null
  surface.addEventListener('webglcontextlost', () => { shared = undefined })
  const programs = new Map<string, ReturnType<typeof makeProgram>>()
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.enableVertexAttribArray(0)
  const makeTexture = () => {
    const texture = gl.createTexture()
    if (!texture) throw new Error('Could not create pixel texture')
    gl.bindTexture(gl.TEXTURE_2D, texture)
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.LINEAR)
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, key, gl.CLAMP_TO_EDGE)
    return texture
  }
  const textures = [makeTexture(), makeTexture()]
  // Allocate at most two temporary color buffers, and only for overlapping
  // shaders. Never sample the texture currently attached for drawing.
  const targets: { texture: WebGLTexture; buffer: WebGLFramebuffer; width: number; height: number }[] = []
  const targetFor = (index: number, width: number, height: number) => {
    let target = targets[index]
    if (!target) {
      const buffer = gl.createFramebuffer()
      if (!buffer) throw new Error('Could not create pixel framebuffer')
      target = targets[index] = { texture: makeTexture(), buffer, width: 0, height: 0 }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.buffer)
    if (target.width !== width || target.height !== height) {
      gl.bindTexture(gl.TEXTURE_2D, target.texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0)
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete pixel framebuffer')
      target.width = width; target.height = height
    }
    return target.texture
  }
  return (canvas: HTMLCanvasElement, passes: readonly PixelPass[], a: CanvasImageSource, b?: CanvasImageSource) => {
    const { width, height } = canvas
    const output = canvas.getContext('2d')
    if (!passes.length || !width || !height || !output || gl.isContextLost()) return false
    if (surface.width !== width || surface.height !== height) {
      surface.width = width; surface.height = height
    }
    gl.viewport(0, 0, width, height)
    const fit: [number, number][] = []
    for (const [i, input] of [a, b].entries()) {
      if (!input) continue
      const [w, h] = dimensions(input)
      if (!w || !h || ('readyState' in input && input.readyState < 2)) return false
      const factor = Math.min(width / w, height / h)
      fit.push([w * factor / width, h * factor / height])
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, textures[i])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, input as TexImageSource)
    }
    gl.activeTexture(gl.TEXTURE0)
    let source = textures[0]
    for (const [i, pass] of passes.entries()) {
      let shader = programs.get(pass.fragment)
      if (!shader) {
        shader = makeProgram(gl, pass.fragment)
        programs.set(pass.fragment, shader)
      }
      const last = i === passes.length - 1
      const next = last ? null : targetFor(i % 2, width, height)
      if (last) gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.bindTexture(gl.TEXTURE_2D, source)
      gl.useProgram(shader.program)
      gl.uniform1f(shader.yDirection, last ? -1 : 1)
      gl.uniform2f(shader.size, width, height)
      gl.uniform1f(shader.time, pass.time)
      gl.uniform1f(shader.progress, pass.progress)
      gl.uniform1f(shader.strength, pass.strength)
      if (shader.motion && pass.motion) {
        const [x, y, dx = 0, dy = 0] = pass.motion
        gl.uniform4f(shader.motion, x, y, dx, dy)
      }
      gl.uniform1i(shader.samplers[0], 0)
      // The first draw already fitted the source into the canvas. Reapplying
      // contain here would shrink every subsequent pass on portrait footage.
      if (i === 0) gl.uniform2f(shader.fit[0], ...fit[0])
      else gl.uniform2f(shader.fit[0], 1, 1)
      if (b) {
        gl.uniform1i(shader.samplers[1], 1)
        gl.uniform2f(shader.fit[1], ...fit[1])
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (next) source = next
    }
    if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) return false
    // Copy synchronously before the next layer or the browser clears the buffer.
    output.globalCompositeOperation = 'copy'
    output.drawImage(surface, 0, 0)
    return true
  }
}

let shared: ReturnType<typeof createRenderer> | undefined
const warned = new Set<string>()
export function paintPixels(canvas: HTMLCanvasElement, passes: readonly PixelPass[], a: CanvasImageSource, b?: CanvasImageSource) {
  try {
    if (shared === undefined) shared = createRenderer()
    if (shared) return shared(canvas, passes, a, b)
    throw new Error('WebGL unavailable')
  } catch (error) {
    const reason = String(error)
    if (!warned.has(reason)) { warned.add(reason); console.warn('Using fallback visual layer:', reason) }
    return false
  }
}
