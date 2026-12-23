import type { PixelPass } from '../vectcut-project/remotion/pixels'
import type { VideoEffect } from './model'
import { radialMotion } from './visual'

// Static, trusted GLSL only. Effects share a top-left UV space; distances in
// the recipes below are measured in pixels of the 720-wide reference.
const fragments: Record<string, string> = {}
function scene(index: number, body: string) {
  fragments[`scene-ref-${String(index).padStart(3, '0')}`] = `vec4 paint(vec2 p,vec4 a){
    vec2 d=min(size.x,size.y)/720./size; vec3 c=a.rgb; float y=luma(c);
    ${body}
  }`
}

scene(1, `
 vec3 line=edge(p,d*1.6); float ink=smoothstep(.13,.28,luma(line));
 vec3 tone=mix(vec3(y),c,1.32)*1.15-.025;
 return vec4(mix(floor(tone*7.+.5)/7.,vec3(.02,.014,.028),ink),a.a);`)
scene(5, `
 float phase=floor(time*30.); float band=hash(vec2(floor(p.y*53.),phase));
 vec2 dx=d*vec2(3.+step(.956,band)*10.,0.);
 return vec4(rgb(p+dx).r,c.g,rgb(p-dx).b,a.a);`)
scene(6, `
 float gap=min(min((p.y-.05)*1.778,(.95-p.y)*1.778),min(p.x-.044,.956-p.x));
 float diagonal=.484-.10*p.x;
 gap=min(gap,abs(p.y-diagonal)*1.778-.011);
 bool lower=p.y>diagonal;
 if(!lower)gap=min(gap,abs(p.x-(.658-.29*p.y))-.011);
 if(gap<.005)return gap<-.005?vec4(1.):vec4(.08,.08,.08,1.);
 bool leftPanel=p.x<.658-.29*p.y;
 vec2 q=lower ? p-vec2(0,.28) : leftPanel ? p*1.2+vec2(.13,.09) : p*1.3+vec2(-.5,.1);
 return first(clamp(q,0.,1.));`)
scene(7, `
 float hot=0.;
 for(int i=0;i<32;i++){
   float j=float(i),theta=j*2.39996;
   vec2 v=vec2(cos(theta),sin(theta))*sqrt(-2.*log((j+.5)/32.));
   hot+=max(0.,luma(rgb(mirrorUV(p+v*d*27.)))-.492);
 }
 return vec4(c*vec3(.99,.993,.95)+vec3(1.83,1.44,.27)*(hot/32.)-vec3(.023,.036,.008),a.a);`)
scene(12, `
 vec3 line=edge(p,d*1.8); vec3 neon=pow(smoothstep(vec3(.006),vec3(.25),line),vec3(.65));
 return vec4(neon+c*.025,a.a);`)
scene(17, `
 float r=smoothstep(.06,.46,abs(p.y-.49))*12.;
 vec3 color=blur9(p,d*r)*.54+blur9(p,d*r*.48)*.46;
 return vec4(mix(vec3(luma(color)),color,1.33)*1.06-.027,a.a);`)
scene(19, `
 vec2 ray=(p-.5)*size; float r=length(ray)/min(size.x,size.y);
 float wave=r-progress*3.6;
 return first(mirrorUV(p+normalize(ray+vec2(.001))*d*16.*sin(wave*39.)*exp(-wave*wave*37.)));`)
scene(20, `
 vec2 q=p/d*.82; float dots=sin(q.x+q.y)*sin(q.x-q.y);
 float k=smoothstep(.11,.864,dot(c,vec3(.83,.12,.05))+dots*.091);
 return vec4(mix(vec3(.215,.118,.034),vec3(1.,1.,.985),k),a.a);`)
scene(21, `
 vec2 cell=d*48.; vec2 origin=vec2(0.,16.)*d;
 vec2 q=floor((p-origin)/cell)*cell+origin+d*vec2(24.5,40.5);
 return first(clamp(q,0.,1.));`)
scene(27, `
 float t=fract(y+time*1.3)*8.; vec3 u,v;
 if(t<1.){u=vec3(.88,.19,.115);v=vec3(.95,.86,.30);}
 else if(t<2.){u=vec3(.95,.86,.30);v=vec3(.58,.95,.31);}
 else if(t<3.){u=vec3(.58,.95,.31);v=vec3(.45,.95,.38);}
 else if(t<4.){u=vec3(.45,.95,.38);v=vec3(.46,.93,.94);}
 else if(t<5.){u=vec3(.46,.93,.94);v=vec3(.03,.17,.86);}
 else if(t<6.){u=vec3(.03,.17,.86);v=vec3(.5,.17,.90);}
 else if(t<7.){u=vec3(.5,.17,.90);v=vec3(.88,.21,.72);}
 else{u=vec3(.88,.21,.72);v=vec3(.88,.19,.115);}
 return vec4(mix(u,v,fract(t)),a.a);`)
scene(29, `
 vec2 jitter=vec2(hash(floor(p/d)),hash(floor(p.yx/d.yx)+3.9))-.5;
 return vec4(mix(c,rgb(p+jitter*d*6.),.51)*.972+.034,a.a);`)
scene(30, `
 float stripe=mod(floor(p.y/d.y),2.);vec3 offset=rgb(p+vec2((stripe-.5)*d.x*5.,0.));
 return vec4(mix(c,vec3(offset.r,c.g,offset.b),.72)+.035*(stripe-.3),a.a);`)
scene(31, `
 vec2 q=fract(p/d/8.)-.5;float tone=smoothstep(.29,.39,length(q));
 return vec4(mix(c,vec3(y),.15)+(tone-.48)*.18*4.*y*(1.-y),a.a);`)
scene(45, 'return first(fract(p*3.));')
scene(51, `
 float outline=luma(edge(p,1.7*d));
 return vec4(vec3(1.-smoothstep(.046,.145,outline)),a.a);`)
scene(57, `return vec4(c+(c-blur9(p,d*1.42))*2.35,a.a);`)
// Integrate the shutter against the actual source, not an asynchronously
// decoded displacement image. The reflected borders move with the zoom.
scene(58, `
 vec2 q=p+vec2(-d.x,d.y)-.5;
 if(motion.y<=0.)return first(mirrorUV(q+.5));
 vec4 sum=vec4(0.);
 for(int i=0;i<32;i++){
  float z=motion.x+motion.y*((float(i)+.5)/32.-.5);
  sum+=first(mirrorUV(.5+q/z));
 }
 return sum/32.;`)
scene(59, `
 vec2 q=(p-.5)*size;
 float span=.16*sat(min(progress,1.006-progress)*2.);
 vec4 sum=vec4(0.);
 for(int i=0;i<24;i++){
  float t=span*(float(i)+.5)/24.;
  sum+=first(mirrorUV(.5+rotateXY(q,t)/size));
 }
 return sum/24.;`)
scene(61, `
 float mask=smoothstep(.29,.49,length((p-.5)*vec2(.65,1.))+.041*(noise(p*16.)-.5));
 vec3 bright=vec3(luma(rgb(p+vec2(d.x*3.,0.))),y,luma(rgb(p-vec2(d.x*3.,0.))));
 return vec4(mix(bright,1.-bright,mask),a.a);`)
scene(64, `
 float t=progress*90.;float u=fract(p.x*20.);float phase=(u-.58)*PI;
 float shift=.064*sin(phase)*smoothstep(.0,.19,u)*(1.-smoothstep(.83,1.,u));
 vec3 glass=blur9(p+vec2(shift,0.),d*1.6);
 float flash=sat((t-30.)/9.)*sat((49.-t)/10.);
 float rim=smoothstep(.58,.614,u)*(.68-.57*smoothstep(.63,1.,u));
 return vec4(mix(t<39.?mix(glass,vec3(1.),rim):c,vec3(1.),flash),a.a);`)
scene(71, `
 vec3 paint=blur9(p,d*1.6)*.42+c*.58;
 float fiber=noise(p/d*vec2(.14,.34))-.5;
 return vec4(mat3(.91,-.01,-.01,.05,.77,.15,-.24,-.06,.66)*paint+vec3(.07,.06,.07)+fiber*.14,a.a);`)
scene(77, `
 vec3 cool=mat3(1.32,.69,.39,-.39,.20,-.04,-.04,.11,.66)*c+vec3(-.02,-.01,.07);
 return vec4(mix(cool,vec3(.03,.14,.25),.16*(1.-y)),a.a);`)
scene(79, `
 vec3 total=vec3(0);for(int i=0;i<18;i++){
 float theta=float(i)*2.39996;vec2 v=vec2(cos(theta),sin(theta))*sqrt(float(i)+.5);
 total+=rgb(p+v*d*3.05);
 }return vec4((total/18.-.5)*1.075+vec3(.458,.436,.476),a.a);`)
scene(86, `
 vec3 bloom=blur9(p,d*8.);vec3 glow=edge(p,2.8*d);
 return vec4(c+glow*.6+bloom*smoothstep(.45,.98,luma(bloom))*.18,a.a);`)
scene(89, `
 if(p.y<.652)return a;
 float u=(p.y-.652)/.348, k=sin(2.*PI*(time*.667+6.5*sqrt(u))), j=sin(2.*PI*(-time*1.333+3.7*u));
 vec2 q=vec2(p.x+(.009+.018*u)*(k+.49*j),1.304-p.y+(.059*j+.024*k)*min(1.,u*8.));
 return vec4(rgb(mirrorUV(q))*.79+vec3(.012,.022,.029),a.a);`)
scene(98, `
 vec3 fall=mat3(.32,.02,.21,.76,.73,-.24,-.19,.17,1.02)*c+vec3(.13,.05,-.04);
 return vec4(mix(c,fall,smoothstep(.297,.5,progress)),a.a);`)

export function hasPixelEffect(effect: VideoEffect) {
  return typeof fragments[effect.id] === 'string'
}

export function scenePass(effect: VideoEffect, elapsed: number, duration: number): PixelPass | null {
  const fragment = fragments[effect.id]
  const time = elapsed - effect.start
  const span = Math.min(duration, effect.end ?? duration) - effect.start
  if (typeof fragment !== 'string' || !(time >= 0 && time < span && effect.intensity > 0)) return null
  const progress = time / span
  return { fragment, time, progress, strength: Math.min(1, effect.intensity),
    motion: effect.id === 'scene-ref-058' ? radialMotion(progress) : undefined }
}
