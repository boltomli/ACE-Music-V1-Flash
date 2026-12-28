// Music video themes made from the song's own pictures: those drawn for it (pictures.js), or its
// cover when there are none. The pictures are layers of one texture; a cut shows the next one.
//   uPics, uPicCount   the pictures, all of one size, and how many there are
import {LIB} from "/visuals-themes.js";

const PIC = LIB + `
precision highp sampler2DArray;
uniform sampler2DArray uPics;
uniform float uPicCount;
float layer(float i) {
  return floor(mod(i,max(uPicCount,1.))+.01);
}
// A picture as light that the film look (GRADE) turns back into the picture. u runs from 0 to 1, y up; far outside it is mirrored.
vec3 pic(vec2 u,float i,float blur) {
  u=1.-abs(1.-mod(u,2.));
  vec3 y=pow(textureLod(uPics,vec3(u.x,1.-u.y,layer(i)),blur).rgb,vec3(2.1))*.78;
  vec3 a=2.35-2.2*y,b=.05-.66*y;
  return (sqrt(b*b+.64*a*y)-b)/(2.*a);
}
float lum(vec3 c) {
  return dot(c,vec3(.25,.6,.15));
}
// Where a point of the screen lies in a picture that covers it, magnified around c.
vec2 cover(vec2 u,vec2 c,float zoom) {
  vec2 size=vec2(textureSize(uPics,0).xy);
  float a=uRes.x/uRes.y,b=size.x/size.y;
  vec2 q=u-.5;
  if(a>b)q.y*=b/a;
  else q.x*=a/b;
  return q/zoom+.5+c;
}
`;

export const PICTURES = {
  // Inside the picture: bright and dark parts lie at different depths and the camera drifts by them.
  still: PIC + `
void main() {
  vec2 u=gl_FragCoord.xy/uRes,p=scr();
  float s=uShot,side=mod(s,2.)*2.-1.,way=mod(s,3.);
  float zoom=way<.5?1.12+uCut*.011:way<1.5?1.34-uCut*.011:1.2;
  zoom=max(zoom,1.08)+uBeat*.012;
  vec2 drift=vec2(side*(way>1.5?.05-uCut*.007:.012),.012*sin(uT*.21+s));
  vec2 sway=vec2(sin(uT*.37+s)*.016+side*(uCut*.0022-.01),cos(uT*.29+s)*.009);
  vec2 q=cover(u,drift,zoom);
  for(int i=0;i<3;i++) {
    float d=lum(pow(pic(q,s,5.),vec3(.45)));
    q=cover(u,drift+sway*(d-.45)*2.,zoom);
  }
  vec3 c=pic(q,s,0.);
  float l=lum(c);
  // Its lights answer the drums.
  c*=.94+.12*uLevel;
  c+=c*smoothstep(.3,.95,l)*(uBeat*.55+uBass*.12);
  // Light falls through the air in front of it.
  float beam=fbm(vec2(p.x*1.1+p.y*.6-uT*.06,uT*.05+s))*fbm(vec2(p.x*2.7+p.y*1.5+uT*.03,s*3.));
  vec3 air=mix(pic(vec2(.5),s,9.),uP2,.25);
  c+=air*beam*beam*(.35+uMid*.7);
  for(int k=0;k<3;k++) {
    float f=float(k),n=5.+f*4.;
    vec2 m=p*n+vec2(uT*(.12+.05*f)*side,-uT*(.2+.06*f))+f*17.,cell=floor(m);
    float h=hash(cell+f*3.);
    vec2 at=.5+.32*vec2(sin(uT*.6+h*40.),cos(uT*.5+h*70.));
    float soft=.05+.12*h;
    c+=step(.8,h)*smoothstep(soft,0.,length(fract(m)-at))*(air+.10)*(.12+uHigh*.6);
  }
  o=vec4(c,1.);
}
`,
  // The picture as a city of blocks, each as high as it is bright, moving with the bands of the song.
  blocks: PIC + `
const float N=128.;
vec2 grid() {
  vec2 size=vec2(textureSize(uPics,0).xy);
  return floor(N*size/max(size.x,size.y));
}
float tall(vec2 cell,out vec3 c) {
  vec2 n=grid(),u=(cell+.5)/n+.5;
  if(u.x<0.||u.y<0.||u.x>1.||u.y>1.) {
    c=vec3(0.);
    return 0.;
  }
  vec2 size=vec2(textureSize(uPics,0).xy);
  c=pic(u,uShot,log2(size.x/n.x)-1.3);
  float d=length(cell)/N;
  float band=spec(uT-d*.9,.04+1.2*abs(cell.x)/N);
  float l=pow(min(lum(c),1.),.7);
  return l*(3.4+uBass*1.6)+band*band*(1.4+3.6*l)+.3;
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),turn=(s<.5?.30:s<1.5?-.38:.05)+uCut*.028*(s<.5?-1.:1.);
  // far enough for the whole picture in a film of any shape
  vec2 sees=uRes/min(uRes.x,uRes.y),need=grid()/sees;
  float far=max(need.x,need.y)*(s<1.5?1.18:1.36)-uCut*.7;
  float lift=s<.5?.92:s<1.5?1.08:1.36;
  vec3 ta=vec3(0.,1.,0.),ro=ta+far*vec3(sin(turn)*cos(lift),sin(lift),cos(turn)*cos(lift));
  vec3 rd=ray(p,ro,ta,s>1.5?.50:.54);
  const float H=12.;
  vec3 back=pic(vec2(.5),uShot,9.)*.10*(1.2-p.y*.5),c=back;
  float t=max(0.,(H-ro.y)/rd.y);
  if(rd.y<0.) {
    // The picture's north is away from the camera.
    vec3 q=ro+rd*t;
    vec2 cell=floor(q.xz),dir=sign(rd.xz),inv=1./abs(rd.xz);
    vec2 next=(dir*(cell-q.xz)+(dir*.5)+.5)*inv;
    vec2 side=vec2(0.);
    float at=0.;
    for(int i=0;i<230;i++) {
      vec3 k;
      float h=tall(vec2(cell.x,-cell.y-1.),k),leave=min(next.x,next.y);
      float y0=q.y+rd.y*at,y1=q.y+rd.y*leave;
      if(y1<h||y1<0.) {
        bool top=y0>=h;
        float hit=top?(h-q.y)/rd.y:at;
        vec2 f=fract(q.xz+rd.xz*hit);
        vec2 e=min(f,1.-f);
        float edge=top?smoothstep(.02,.1,min(e.x,e.y)):1.;
        float y=top?h:y0;
        float shade=top?.72+.5*edge:(abs(side.x)>.5?.3:.18)*(.35+.65*smoothstep(0.,h+.01,y));
        c=k*shade;
        c+=k*smoothstep(.3,.9,lum(k))*(top?1.:.35)*uBeat*.8;
        c+=top&&h>0.?uP3*.05*smoothstep(.1,.02,min(e.x,e.y))*(.4+uHigh):vec3(0.);
        c=mix(c,back,.6*smoothstep(.45,.75,length(cell)/N));
        break;
      }
      if(next.x<next.y) {
        at=next.x;
        next.x+=inv.x;
        cell.x+=dir.x;
        side=vec2(1.,0.);
      }
      else {
        at=next.y;
        next.y+=inv.y;
        cell.y+=dir.y;
        side=vec2(0.,1.);
      }
    }
  }
  o=vec4(c,1.);
}
`,
  // A dark hall with all the pictures on the wall, lit by themselves, over a wet floor.
  gallery: PIC + `
vec3 wall(vec3 ro,vec3 rd,float blur) {
  vec2 size=vec2(textureSize(uPics,0).xy);
  vec2 half_=size.x>size.y?vec2(1.,size.y/size.x):vec2(size.x/size.y,1.);
  float gap=half_.x*2.+.5;
  if(rd.z>-.01)return vec3(0.);
  vec3 q=ro+rd*(-ro.z/rd.z);
  float i=floor(q.x/gap+.5);
  vec2 d=vec2(q.x-i*gap,q.y-half_.y+.02);
  vec2 e=abs(d)-half_;
  float out_=length(max(e,0.)),dist=length(q-ro);
  vec3 c=vec3(0.);
  float band=spec(uT,.06+.8*hash1(i+3.));
  if(max(e.x,e.y)<0.) {
    vec2 u=d/half_*.5+.5;
    u=(u-.5)*(.96-.03*uBeat)+.5;
    c=pic(u,i,blur+log2(max(1.,dist*.28)));
    c*=.85+.25*band+uBeat*.3;
    c+=vec3(.05)*smoothstep(.012,.0,-max(e.x,e.y));
  }
  // What each picture throws on the wall around it.
  vec3 own=pic(d/(half_*2.6)+.5,i,6.5);
  c+=own*exp(-out_*4.)*(.10+.30*band+uBass*.1)*step(0.,max(e.x,e.y));
  return c*exp(-max(0.,dist-2.)*.09);
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),x=uT*.34+uShot*2.3,narrow=min(1.,uRes.x/uRes.y);
  vec2 size=vec2(textureSize(uPics,0).xy);
  float high=size.x>size.y?size.y/size.x:1.,far=(s<.5?1.55:s<1.5?2.2:1.35)*(high+.35)*pow(narrow,1.4);
  vec3 ro=vec3(x,high*(s<.5?.95:s<1.5?1.25:.55),far+.4),ta=vec3(x+(s<.5?.55:s<1.5?-.45:2.),high*(s>1.5?.95:.80),0.);
  ro.y+=.05*sin(uT*.31);
  vec3 rd=ray(p,ro,ta,1.25);
  vec3 c=wall(ro,rd,0.);
  float t=rd.y<0.?(-.06-ro.y)/rd.y:1e5;
  vec3 f=ro+rd*t;
  if(rd.y<0.&&f.z>0.) {
    float wet=fbm(f.xz*1.6);
    vec2 r=vec2(n2(f.xz*7.+uT*.5),n2(f.xz*7.+31.-uT*.4))-.5;
    vec3 n=normalize(vec3(r.x*.05*(1.-wet)+r.x*uBeat*.05,1.,r.y*.05));
    float fres=.22+.78*pow(1.-max(0.,-rd.y),4.);
    c=wall(f,reflect(rd,n),1.5+3.*wet)*fres*mix(1.05,.55,wet);
  }
  c+=pic(vec2(.5),floor(x/3.),9.)*.02*fbm(p*1.4+vec2(uT*.05,0.));
  o=vec4(c,1.);
}
`,
};

/** A picture or a frame of a video from outside, as it is: filling the film, or whole over itself blurred. */
export const MEDIA = LIB + `
uniform sampler2D uMedia;
uniform float uWhole,uStill,uSpan;
// Light that the film look (GRADE) turns back into the picture: its contrast, its display curve, then its shoulder.
vec3 light(vec2 u,float blur) {
  vec3 y=blur<0.?texture(uMedia,vec2(u.x,1.-u.y)).rgb:textureLod(uMedia,vec2(u.x,1.-u.y),blur).rgb;
  float g=dot(y,vec3(.3,.59,.11));
  y=clamp(mix(vec3(g),y,1./1.04),0.,1.);
  vec3 k=y;
  for(int i=0;i<4;i++)k-=(mix(k,k*k*(3.-2.*k),.16)-y)/(.84+.16*6.*k*(1.-k));
  y=min(pow(clamp(k,0.,1.),vec3(2.2)),vec3(.985));
  vec3 a=2.35-2.2*y,b=.05-.66*y;
  return (sqrt(b*b+.64*a*y)-b)/(2.*a);
}
vec2 placed(vec2 u,float zoom,bool whole) {
  vec2 size=vec2(textureSize(uMedia,0));
  float a=uRes.x/uRes.y,b=size.x/size.y;
  vec2 q=u-.5;
  if((a>b)!=whole)q.y*=b/a;
  else q.x*=a/b;
  return q/zoom+.5;
}
void main() {
  vec2 u=gl_FragCoord.xy/uRes;
  // A still picture comes slowly closer or moves away; a video moves by itself.
  float way=mod(uShot,2.)<.5?uCut/uSpan:1.-uCut/uSpan,zoom=1.+uStill*.07*clamp(way,0.,1.2);
  if(uWhole<.5) {
    o=vec4(light(placed(u,zoom,false),-1.),1.);
    return;
  }
  vec2 q=placed(u,1.,true);
  float wide=log2(float(max(textureSize(uMedia,0).x,textureSize(uMedia,0).y)))-4.5;
  vec3 c=light(clamp(placed(u,1.15,false),0.,1.),wide)*.32;
  if(all(greaterThanEqual(q,vec2(0.)))&&all(lessThanEqual(q,vec2(1.))))c=light(q,-1.);
  o=vec4(c,1.);
}
`;

/** Most pictures a film uses; each is a layer of the texture. */
export const MOST = 8;

/**
 * The pictures of a song a film shows, in order: the last ones drawn together in a shape
 * near the film's, else all in that shape, else any, else the cover.
 */
export function choose(drawn, wide, cover) {
  const pictures = drawn.filter(({kind}) => kind !== "video");
  const shape = ({width, height}) => Math.sign(Math.round(Math.log2(width / height) * 2));
  const fitting = pictures.filter((picture) => shape(picture) === wide);
  const from = fitting.length ? fitting : pictures;
  if (!from.length) return cover ? [cover] : [];
  const batch = from.filter((picture) => picture.batch && picture.batch === from[0].batch);
  // The list is newest first; a batch was drawn along the song.
  const chosen = batch.length > 1 ? batch : from;
  return chosen.slice(0, MOST).reverse().map((picture) => picture.url);
}

/** The song's video clips for a film of this shape, in the order they were made. */
export function clipsOf(drawn, ratio) {
  const videos = drawn.filter(({kind}) => kind === "video"), wide = {"16:9": 1, "9:16": -1}[ratio] || 0;
  const fitting = videos.filter(({width, height}) => Math.sign(width - height) === wide);
  return (fitting.length ? fitting : videos).toReversed().map(({url, scene, seconds}) => ({url, kind: "video", name: scene || "", seconds}));
}
