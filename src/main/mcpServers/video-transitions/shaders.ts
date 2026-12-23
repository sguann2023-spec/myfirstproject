import type { PixelPass } from '../vectcut-project/remotion/pixels'
import { roundSplitMotion } from './round-split'
import { vibrationMotion } from './vibration'

// Coordinates are normalized to the cut, not the overall clip. Convert back to
// the measured 24 reference samples so edited durations keep the same timing.
const pairs: Record<string, string> = {}
function pair(index: number, body: string, helpers = '') {
  pairs[`transition-ref-${String(index).padStart(3, '0')}`] = `${helpers}
  vec4 paint(vec2 p,vec4 a){
    vec4 b=second(p); float f=24.*progress-12.5;
    if(abs(f)<.001)f=0.;
    if(progress<.026)return a; if(progress>.974)return b;
    vec2 q=p-.5; vec2 xy=q*vec2(1.,size.y/size.x);
    ${body}
  }`
}

pair(8, `
 float line=floor(p.y*33.); float n=hash(vec2(line,floor(f)));
 float amp=(1.-smoothstep(1.,8.,abs(f-1.)))*(.005+.255*step(.79,n));
 float offset=(n-.5)*amp; vec2 v=mirrorUV(p+vec2(offset,0));
 vec4 base=f<0.?first(v):second(v);
 vec2 fringe=vec2(amp*.067,0.);
 base.r=f<0.?first(mirrorUV(v+fringe)).r:second(mirrorUV(v+fringe)).r;
 base.b=f<0.?first(mirrorUV(v-fringe)).b:second(mirrorUV(v-fringe)).b;
 return base;`)

pair(9, `
 vec2 v=p*vec2(1.,1.8);float k=0.;
 k=max(k,bristle(v,vec2(-.15,.13),vec2(1.25,.37),.17,(f+11.)/6.));
 k=max(k,bristle(v,vec2(1.2,.99),vec2(-.15,.59),.18,(f+9.)/8.));
 k=max(k,bristle(v,vec2(1.15,1.62),vec2(-.2,1.31),.17,(f+7.)/5.));
 k=max(k,bristle(v,vec2(-.25,.32),vec2(1.25,.84),.17,(f+4.)/6.));
 k=max(k,bristle(v,vec2(1.2,1.25),vec2(-.2,.85),.21,(f+4.)/7.));
 k=max(k,bristle(v,vec2(1.15,1.43),vec2(-.2,1.07),.22,(f+2.)/7.));
 k=max(k,bristle(v,vec2(1.2,1.92),vec2(-.2,1.5),.24,f/6.));
 return mix(a,b,max(k,smoothstep(.4,7.8,f)));`, `
 float bristle(vec2 v,vec2 start,vec2 end,float radius,float t){
  if(t<=0.)return 0.; vec2 dir=normalize(end-start);vec2 delta=v-start;
  float across=dot(delta,vec2(-dir.y,dir.x));float pos=dot(delta,dir);
  float strand=noise(vec2(across*205.,pos*1.65));
  float width=radius*(.79+.39*strand);float tip=length(end-start)*sat(t)+.27*(strand-.5);
  return 1.-smoothstep(width-.009,width+.009,length(vec2(max(0.,pos-tip),across)));
 }`)

pair(23, `
 float angle=atan(xy.y,xy.x);float r=length(xy);
 float petals=pow(abs(sin(7.*angle+.35*sin(13.*angle))),12.);
 float grains=fbm(p*21.);
 float mask=r-.07*grains-.31*petals-.17*sin(5.*angle);
 float ink=f<0.?smoothstep(-11.,-4.,f)*1.36-.18:smoothstep(0.,6.,f)*1.61-.32;
 float k=smoothstep(mask-.009,mask+.009,ink);
 return f<0.?mix(a,vec4(1),k):mix(vec4(1),b,k);`)

pair(25, `
 float k=sin(PI*progress);float lum=dot(a.rgb,vec3(.25,.65,.1));
 float cover=sat((1.-progress)*(1.-progress)+k*(lum-progress)*1.95);
 return mix(b,a,cover);`)

pair(28, `
 float h=p.y+.026*sin(p.x*6.+f*.31);
 float x=p.x-.75*sin(3.8*h)+.13*cos(6.5*h);
 float pool=.69+.31*smoothstep(.5,10.,f);
 float mask=f< -1.? max(h-mix(.59,1.16,smoothstep(-9.,-3.,f)),x-mix(-1.,2.,smoothstep(-11.,-5.,f)))
               :min(pool-h,mix(-.82,1.88,smoothstep(-2.,4.,f))-x);
 vec4 paintColor=vec4(mix(vec3(.66,.58,.78),vec3(.82,.71,.85),sat(.39+p.x*.28-p.y*.22)),1.);
 return mix(paintColor,f< -1.?a:b,smoothstep(-.004,.004,mask));`)

pair(38, `
 if(f< -4.5)return a;
 if(f>=4.5)return b;
 // A single stable test card follows the rolling, torn signal.
 bool clean=f>=3.5;
 float y=fract(p.y+(clean?0.:f*.105-.014+.019*cos(f*PI)));
 float jitter=.018*sin(18.*p.y+f)+.029*sin(39.*p.y+f*.6);
 float x=fract(p.x+(clean?0.:-.143+jitter));
 float band=floor(x*7.);
 vec3 bars=band<1.?vec3(.67):band<2.?vec3(.83,.71,.02):band<3.?vec3(.04,.72,.66):band<4.?vec3(.03,.54,.07):
           band<5.?vec3(.63,.21,.69):band<6.?vec3(.64,.19,.01):vec3(.13,.16,.74);
 if(y>.67)bars=band==3.?vec3(.85,.73,.03):band==4.?vec3(.67):band==6.?vec3(.05,.71,.67):vec3(.025);
 if(y>.78)bars=x<.17?vec3(.09,.04,.25):vec3(sat(1.34*x-.26));
 if(y>.89)bars=x>.2&&x<.53?vec3(.6):vec3(.015);
 if(!clean){
  float scan=sin(2.*PI*p.y*29.);
  bars=bars*vec3(.88,.84,.85)+vec3(.14*scan,-.05*scan,.13*cos(2.*PI*p.y*29.));
 }
 return vec4(bars,1.);`)

pair(39, `
 float angle=atan(xy.y,xy.x);float r=length(xy);
 float branches=fbm(vec2(atan(q.y,q.x)*11.,r*4.));
 float frost=fbm(p*26.+noise(p*8.));
 float spokes=abs(sin(angle*11.+.9*sin(angle*5.)+2.*r));
 float radius=f<0.?smoothstep(-10.,-1.,f)*1.42:smoothstep(-1.,10.,f)*1.5;
 float dist=r+.24*(branches-.42)+.12*(frost-.5)-.1*spokes;
 float mask=smoothstep(dist-.11,dist+.045,radius);
 vec3 crystal=mix(vec3(.45,.57,.72),vec3(.98,1.,1.),sat(frost*.83+branches*.45+spokes*.065));
 return mix(f<0.?a:b,vec4(crystal,1.),f<0.?mask:1.-mask);`)

pair(54, `
 vec4 sum=vec4(0);for(int j=0;j<20;j++){
   vec2 sampleUV=mirrorUV(p-motion.xy+motion.zw*((float(j)+.5)/20.-.5));
   sum+=f< -1.001?first(sampleUV):second(sampleUV);
 }return sum/20.;`)

// Separate the disc's angular shutter from the outside horizontal smear.
// Both are sampled in canvas pixels so the disc stays round on any aspect.
pair(72, `
 if(motion.x==0.)return f<0.?a:b;
 vec2 delta=q*size;
 float radius=min(size.x,size.y)*.378;
 bool disc=length(delta)<radius;
 vec4 sum=vec4(0.);
 for(int i=0;i<24;i++){
  float shutter=(float(i)+.5)/24.-.5;
  vec2 outer=p-vec2(motion.y*(1.+.22*shutter),0.);
  vec2 inner=.5+rotateXY(delta,-radians(motion.x*(1.+.226*shutter)))/size;
  vec2 v=mirrorUV(disc?inner:outer);
  sum+=f<0.?first(v):second(v);
 }
 return sum/24.;`)

pair(86, `
 float r=length(xy);float theta=atan(xy.y,xy.x);
 float t=f<0.?smoothstep(-12.,-3.,f):smoothstep(-2.,10.,f);
 float spiral=sin(theta-4.8*r+t*6.28);float lip=.34*spiral+.14*sin(2.*theta-9.6*r+t*12.56);
 float k=smoothstep(-.01,.01,t*1.72-.31-r+lip);
 return f<0.?mix(a,vec4(1.),k):mix(vec4(1.),b,k);`)

export function transitionPass(id: string, progress: number): PixelPass | null {
  const fragment = pairs[id]
  if (typeof fragment !== 'string') return null
  const motion = id === 'transition-ref-072' ? roundSplitMotion(progress)
    : id === 'transition-ref-054' ? vibrationMotion(progress) : undefined
  return { fragment, progress, time: progress * .8, strength: 1, motion }
}
