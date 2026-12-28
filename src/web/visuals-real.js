// "Real data" pictures: nothing on screen is decoration, every mark is a number of the song.
//   ball    a ball that lands on the notes as they are sung
//   digits  every music token the model wrote, as one wall of numbers
//   path    the song's way through the model's latent space
//   mirror  how alike every two moments are; repeats are the diagonal ridges
//   orbit   the waveform against itself a millisecond later (a delay embedding)
//   term    the score, tokens, latent and spectrum of the moment in a terminal
// and the styles that redraw any theme as characters, one-bit dots or a picture tube.
import {COMMON, LIB} from "/visuals-themes.js";

const GLYPH = `
uniform sampler2D uGlyph;
// one character of the atlas; 'at' is 0..1 inside its cell from the top left, dx and dy its slopes
float glyph(int code,vec2 at,vec2 dx,vec2 dy) {
  vec2 cell=vec2(code%16,code/16-2);
  vec2 scale=vec2(1./16.,1./6.);
  return textureGrad(uGlyph,(cell+clamp(at,.02,.98))*scale,dx*scale,dy*scale).r;
}
`;

export const REAL = {
  ball: LIB + `
uniform sampler2D uHits;
uniform float uHit;
uniform vec2 uFocus;
const float R=.135;
vec4 hit(int k,int row) {
  return texelFetch(uHits,ivec2(clamp(k,0,textureSize(uHits,0).x-1),row),0);
}
vec2 place(float time,int k) {
  vec4 a=hit(k,0),v=hit(k,1);
  float t=max(time-a.z,0.);
  return a.xy+vec2(v.y*t,v.z*t-.5*v.w*t*t);
}
float rect(vec2 p,vec2 b,float r) {
  vec2 q=abs(p)-b+r;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
const vec3 B=vec3(.30,.042,.20);
vec4 slab(vec3 ro,vec3 rd,vec3 b) {
  vec3 m=1./rd,n=m*ro,k=abs(m)*b,t1=-n-k,t2=-n+k;
  float a=max(max(t1.x,t1.y),t1.z),z=min(min(t2.x,t2.y),t2.z);
  if(a>z||z<0.)return vec4(-1.);
  return vec4(a,-sign(rd)*step(t1.yzx,t1)*step(t1.zxy,t1));
}
void main() {
  int k=int(uHit);
  vec2 at=place(uT,k);
  float shot=mod(uShot,3.),tall=uRes.y>uRes.x?1.:0.;
  vec3 look=vec3(uFocus.x*.5,uFocus.y-.25,0.),eye=look+(shot<.5?vec3(.8+.25*sin(uT*.13),.45,4.7):shot<1.5?vec3(-2.5,.8+.2*sin(uT*.11),3.9):vec3(1.9,-.6,3.6));
  eye=look+(eye-look)*(1.+.42*tall);
  vec3 rd=ray(scr(),eye,look,.50),ro=eye;
  vec3 L=normalize(vec3(-.55,.95,.80));
  // the wall behind
  float wz=-.55,best=(wz-ro.z)/rd.z;
  vec3 p=ro+rd*best,n=vec3(0,0,1),c;
  float grainy=fbm(p.xy*7.)*.5+fbm(p.xy*31.)*.5;
  vec3 wall=mix(uP0,uP1,.42)*(.85+.38*grainy);
  // one line for every semitone, so that a plank stands where its note does
  float line=abs(fract(p.x/.2)-.5)*.2;
  wall*=1.-.10*smoothstep(.010,.002,abs(line-.1+.0));
  float shade=1.;
  vec2 thrown=p.xy+L.xy/L.z*(0.-wz);
  vec3 spill=vec3(0.);
  float id=-1.;
  vec3 local=vec3(0.);
  for(int i=-9;i<11;i++) {
    int j=k+i;
    if(j<0||j>=textureSize(uHits,0).x)continue;
    vec4 a=hit(j,0);
    float ang=hit(j,1).x,age=uT-a.z;
    float grow=smoothstep(0.,.35,a.z-uT<0.?1.:smoothstep(3.2,2.6,a.z-uT));
    if(grow<.01)continue;
    float kick=age>0.?exp(-age*9.)*sin(age*42.)*.05*a.w:0.;
    vec3 o_=vec3(a.xy-vec2(sin(ang),cos(ang))*(R+B.y)+vec2(0.,kick),0.),b=B*vec3(grow,1.,grow);
    mat2 m=rot(-ang);
    vec2 q=m*(thrown-o_.xy);
    shade*=1.-.62*smoothstep(.13,-.05,rect(q,b.xy,.02));
    float lit=age>0.?exp(-age*3.2):0.;
    spill+=mix(uP2,uP3,.25)*lit*(.55+a.w)*exp(-dot(p.xy-a.xy,p.xy-a.xy)*2.6)*.75;
    // a ring runs out over the wall from each landing
    if(age>0.&&age<1.2)spill+=uP3*exp(-age*4.)*.35*a.w*smoothstep(.05,.0,abs(length(p.xy-a.xy)-age*2.3));
    vec3 r0=ro-o_,r1=rd;
    r0.xy=m*r0.xy;
    r1.xy=m*r1.xy;
    vec4 h=slab(r0,r1,b);
    if(h.x>0.&&h.x<best) {
      best=h.x;
      n=h.yzw;
      local=r0+r1*h.x;
      n.xy=n.xy*m;
      id=float(j);
    }
  }
  shade*=1.-.7*smoothstep(R*1.5,R*.35,length(thrown-at));
  spill+=uP2*.22*exp(-dot(p.xy-at,p.xy-at)*3.);
  c=wall*(.16+.95*shade*max(L.z,0.))+wall*spill*3.2+spill*.05;
  if(id>=0.) {
    p=ro+rd*best;
    vec4 a=hit(int(id),0);
    float age=uT-a.z,lit=age>0.?exp(-age*2.6):0.,done=step(0.,age);
    vec3 base=mix(mix(uP3,vec3(.8),.4)*.55,mix(uP2,uP1,clamp(.5+a.x*.28,0.,1.))*.8,done);
    float wood=.86+.14*n2(vec2(local.x*3.+id*7.,local.z*40.));
    float side=max(dot(n,L),0.);
    c=base*wood*(.13+.95*side);
    vec2 edge=B.xy-abs(local.xy);
    c+=base*.35*smoothstep(.014,.0,min(edge.x,min(edge.y,B.z-abs(local.z))));
    c+=mix(uP2,uP3,.45)*lit*(1.1+2.4*a.w)*(.55+.45*smoothstep(.30,.0,abs(local.x)));
    c+=pow(max(dot(reflect(rd,n),L),0.),30.)*.25;
  }
  // the ball's own way, still warm
  for(int i=0;i<64;i++) {
    float back=float(i)/64.*.85,when=uT-back;
    int j=k;
    for(int s=0;s<6&&j>0&&when<hit(j,0).z;s++)j--;
    vec3 q=vec3(place(when,j),0.);
    float t=dot(q-ro,rd),d=length(ro+rd*t-q);
    if(t<best+.3)c+=mix(uP2,uP3,.3)*pow(1.-back/.85,1.6)*.062*exp(-d*d*340.);
  }
  vec3 q=ro-vec3(at,0.);
  float bb=dot(q,rd),h=bb*bb-dot(q,q)+R*R;
  if(h>0.&&-bb-sqrt(h)<best) {
    vec3 s=ro+rd*(-bb-sqrt(h));
    n=(s-vec3(at,0.))/R;
    vec3 r=reflect(rd,n);
    float fr=pow(1.+dot(n,rd),3.);
    vec3 room=mix(uP0,uP1,.5+.5*r.y)*.5+uP3*2.6*smoothstep(.86,.95,dot(r,L))+uP2*.8*smoothstep(.2,-.9,r.y);
    c=uP3*(.10+.75*max(dot(n,L),0.))*.55+room*(.35+.65*fr);
    c+=uP2*uBeat*.25+uP3*.12;
  }
  o=vec4(c,1.);
}
`,

  digits: LIB + GLYPH + `
uniform sampler2D uTokens;
uniform float uReal;
int number(int i) {
  vec2 v=texelFetch(uTokens,ivec2(i,0),0).rg*255.+.5;
  return int(v.x)+int(v.y)*256;
}
// the i-th number, at 'f' (0..1) of its cell, which is six characters wide
vec3 cell(float i,vec2 f,vec2 dx,vec2 dy,float n) {
  if(i<0.||i>=n)return vec3(0.);
  float one=uDur/n,age=uT-i*one;
  float at=f.x*6.;
  int place=int(at);
  float ink=0.;
  if(place<5) {
    int v=number(int(i)),d=place==0?10000:place==1?1000:place==2?100:place==3?10:1;
    ink=glyph(48+(v/d)%10,vec2(fract(at),f.y),vec2(dx.x*6.,dx.y),vec2(dy.x*6.,dy.y));
  }
  float when=(i+.5)*one,loud=spec(when,.12)*.5+spec(when,.45)*.5;
  float past=step(0.,age),now=past*step(age,one),fresh=past*exp(-max(age,0.)*1.5);
  vec3 c=mix(uP1*.55,mix(uP1,uP2,smoothstep(.15,.8,loud))*(.30+1.15*loud),past);
  c=mix(c,uP3*1.7,clamp(fresh*1.2,0.,1.))+uP3*4.*now;
  return c*ink+uP2*(.55*now+.05*fresh)*smoothstep(3.1,2.7,abs(at-2.5))*smoothstep(.5,.42,abs(f.y-.5));
}
void main() {
  vec2 p=scr(),a=asp();
  float n=float(textureSize(uTokens,0).x),shot=mod(uShot,3.);
  vec3 c=uP0*.05;
  if(shot<.5) {
    // the whole song on one page
    float cols=ceil(sqrt(n*(a.x*.94)/(a.y*.84)/2.75)),rows=ceil(n/cols);
    vec2 q=p*(1.-.06*smoothstep(0.,14.,uCut))*(1.+.012*dot(p,p));
    vec2 g=(q/(a*vec2(.95,.85))*vec2(.5,-.5)+vec2(.5,.53))*vec2(cols,rows),dx=dFdx(g),dy=dFdy(g),id=floor(g);
    if(id.x>=0.&&id.x<cols&&id.y>=0.)c+=cell(id.y*cols+id.x,fract(g),dx,dy,n);
    // light around the number that sounds, so the eye finds it
    float at=floor(uT/uDur*n);
    vec2 here=vec2(mod(at,cols)+.5,floor(at/cols)+.5)-g;
    here.y*=2.75;
    c+=uP2*(.10+.10*uBeat)*exp(-dot(here,here)*.05);
  } else {
    // the same numbers wound round a column, the one that sounds always in front
    float cols=36.,near=shot<1.5?1.:0.,first=uT/uDur*n,high=.073;
    vec3 look=vec3(0.),eye=vec3(0.,mix(.9,.30,near)+.22*sin(uT*.17),mix(3.7,1.95,near));
    eye.xz=rot(.35*sin(uT*.09))*eye.xz;
    if(a.y>a.x)eye*=mix(1.12,1.,near);
    vec3 rd=ray(p,eye,look,.62);
    float A=dot(rd.xz,rd.xz),B=dot(eye.xz,rd.xz),C=dot(eye.xz,eye.xz)-1.,h=B*B-A*C;
    for(int s=0;s<2;s++) {
      float t=(-B+(s==0?1.:-1.)*sqrt(max(h,0.)))/A;
      vec3 q=eye+rd*t;
      float ang=atan(q.x,q.z)/(2.*PI),climb=-q.y/high;
      vec2 da=vec2(dFdx(ang),dFdy(ang));
      da-=floor(da+.5);
      float dx=dFdx(climb),dy=dFdy(climb),row=floor(climb-ang+.5);
      float i=first+(ang+row)*cols;
      if(h<=0.)continue;
      vec3 ink=cell(floor(i),vec2(fract(i),climb-ang-row+.5),vec2(da.x*cols,dx-da.x),vec2(da.y*cols,dy-da.y),n);
      float depth=exp(-max(t-length(eye.xz)+1.,0.)*.28)*smoothstep(3.6,.9,abs(q.y));
      c+=ink*depth*(s==0?.16:1.05);
      if(s==1)c+=uP1*.06*pow(1.-abs(dot(vec3(q.x,0.,q.z),rd)),3.)*depth;
    }
  }
  c+=uP2*.02*uBass*exp(-dot(p,p));
  o=vec4(c,1.);
}
`,

  mirror: LIB + `
uniform sampler2D uLike;
float like(vec2 q) {
  return texture(uLike,q).r;
}
float NOW;
float high(vec2 q) {
  if(q.x<0.||q.y<0.||q.x>1.||q.y>1.)return -1.;
  float v=like(q),seen=smoothstep(.004,-.004,max(q.x,q.y)-NOW);
  float here=exp(-abs(q.x-NOW)*70.)+exp(-abs(q.y-NOW)*70.);
  return v*(.035+.115*seen+.10*here*(.4+uBass));
}
void main() {
  NOW=uT/uDur;
  float shot=mod(uShot,3.),a=uT*.035+shot*1.9+.6;
  vec2 p=scr();
  float tall=uRes.y>uRes.x?1.45:1.;
  vec3 look=vec3(0.,-.05,0.),eye;
  if(shot<.5)eye=vec3(sin(a)*1.5,1.55,cos(a)*1.5);
  else if(shot<1.5) {
    look=vec3(NOW*2.-1.,0.,NOW*2.-1.)*.75;
    eye=look+vec3(sin(a)*.95,.62,cos(a)*.95);
  } else eye=vec3(sin(a)*.35,2.35,cos(a)*.35);
  eye=look+(eye-look)*tall;
  vec3 rd=ray(p,eye,look,.62),c=uP0*(.10+.10*(1.-abs(rd.y)));
  c+=uP1*.05*exp(-abs(rd.y)*7.);
  float top=.27,t0=(top-eye.y)/rd.y,t1=(-.01-eye.y)/rd.y;
  if(rd.y<0.) {
    t0=max(t0,0.);
    float t=t0,step_=(t1-t0)/90.,before=t0;
    t+=step_*hash(gl_FragCoord.xy)*.9;
    bool found=false;
    for(int i=0;i<91;i++) {
      vec3 q=eye+rd*t;
      if(q.y<high(q.xz*.5+.5)) {
        found=true;
        break;
      }
      before=t;
      t+=step_;
    }
    if(found) {
      for(int i=0;i<6;i++) {
        float m=(t+before)*.5;
        vec3 q=eye+rd*m;
        if(q.y<high(q.xz*.5+.5))t=m;
        else before=m;
      }
      vec3 q=eye+rd*t;
      vec2 u=q.xz*.5+.5,e=vec2(.0022,0.);
      float v=like(u),h=high(u);
      vec3 n=normalize(vec3(h-high(u+e.xy),e.x*2.,h-high(u+e.yx)));
      float seen=smoothstep(.004,-.004,max(u.x,u.y)-NOW);
      vec3 ramp=mix(uP0*.7,uP1,smoothstep(.0,.30,v));
      ramp=mix(ramp,uP2,smoothstep(.28,.66,v));
      ramp=mix(ramp,uP3,smoothstep(.68,1.,v));
      c=ramp*(.10+.55*max(dot(n,normalize(vec3(-.5,.7,.3))),0.))*(.25+.75*seen);
      c+=ramp*v*v*.65*seen;
      // the two lines of the moment: what is bright on them sounded like now
      float w=max(fwidth(u.x),fwidth(u.y))+.0012,x=smoothstep(w,0.,abs(u.x-NOW)),y=smoothstep(w,0.,abs(u.y-NOW));
      c+=(x*step(u.y,NOW)+y*step(u.x,NOW))*mix(uP2*.5,uP3*3.2,v*v)*(.6+uLevel);
      float d=length(u-NOW);
      c+=uP3*exp(-d*d*5000.)*4.;
      c*=exp(-max(t-1.6*tall,0.)*.28);
    }
  }
  o=vec4(c,1.);
}
`,

  // The dark room the drawn lines of path and orbit hang in.
  room: LIB + `
void main() {
  vec2 p=scr();
  vec3 c=uP0*(.10+.16*exp(-dot(p,p)*.9));
  c+=uP1*.022*exp(-dot(p,p)*1.6)*(1.+uBass);
  c+=vec3(.7)*stars(p+uT*.0015,26.)*.10;
  o=vec4(c,1.);
}
`,

  term: LIB + `
uniform sampler2D uPage;
void main() {
  vec2 u=gl_FragCoord.xy/uRes,q=u*2.-1.;
  q*=1.+.035*dot(q.yx,q.yx);
  q*=1.015;
  vec2 v=q*.5+.5;
  vec3 c=vec3(0.);
  float edge=smoothstep(1.,.988,max(abs(q.x),abs(q.y)));
  vec3 t=texture(uPage,vec2(v.x,1.-v.y)).rgb;
  c=t*t*1.55;
  float line=.80+.20*cos(v.y*uRes.y*PI*2./max(3.,uRes.y/360.));
  c*=line;
  c+=uP1*.022*(1.+.6*uBass)*(1.-.4*dot(q,q));
  c*=1.+.10*smoothstep(.16,.0,abs(fract(v.y+uT*.13)-.5));
  o=vec4(c*edge+uP0*.02,1.);
}
`,
};

/** Lines and points pulled from a texture of positions, added up as light. */
export const LINES = {
  vertex: COMMON + `
uniform sampler2D uPts;
uniform mat4 uVP;
uniform float uMode,uSize,uSpan;
out vec2 vAt;
out vec3 vInk;
flat out float vLong;
void main() {
  int i=gl_InstanceID,c=gl_VertexID%6;
  vec2 q=vec2[6](vec2(-1,-1),vec2(1,-1),vec2(1,1),vec2(-1,-1),vec2(1,1),vec2(-1,1))[c];
  ivec2 size=textureSize(uPts,0);
  vec4 a=texelFetch(uPts,ivec2(i,0),0),b=texelFetch(uPts,ivec2(min(i+1,size.x-1),0),0);
  if(uMode>.5&&uMode<1.5)b=a;
  vec4 A=uVP*vec4(a.xyz,1.),B=uVP*vec4(b.xyz,1.);
  float small=min(uRes.x,uRes.y),w=uSize*small;
  vec2 pa=A.xy/A.w*uRes*.5,pb=B.xy/B.w*uRes*.5,d=pb-pa;
  float len=length(d);
  vec2 along=len>.001?d/len:vec2(1,0),side=vec2(-along.y,along.x);
  float age=uT-a.w;
  vec3 ink;
  if(uMode>1.5) {
    // orbit: a.w counts back from the newest sample; a fast beam is a faint one
    float f=a.w;
    ink=mix(uP1,mix(uP2,uP3,.5*f),f)*(.10+1.5*f*f)*min(1.,.012*small/(len+.0015*small));
  } else {
    float past=smoothstep(-.05,.05,age),glow=past*exp(-max(age,0.)*.55);
    vec3 own=mix(uP1,uP2,clamp(a.w/uDur*1.1,0.,1.));
    ink=own*(.035+.17*past)+mix(uP2,uP3,.6)*glow*1.5;
    if(uMode>.5) {
      float flash=past*exp(-max(age,0.)*3.);
      w*=1.+3.5*flash*(1.+uBeat);
      ink=own*(.06+.45*past*spec(a.w,.3))+uP3*flash*3.;
    }
  }
  float depth=A.w;
  ink*=exp(-max(depth-2.2,0.)*.42);
  w*=clamp(2.6/depth,.4,2.2);
  vec2 at=(q.x<0.?pa:pb)+along*q.x*w+side*q.y*w;
  vAt=vec2(q.x<0.?-w:len+w,q.y*w)/w;
  vLong=len/w;
  vInk=ink;
  float near=q.x<0.?A.w:B.w;
  gl_Position=min(A.w,B.w)<.05?vec4(2.,2.,2.,1.):vec4(at/(uRes*.5)*near,0.,near);
}
`,
  fragment: `
#version 300 es
precision highp float;
in vec2 vAt;
in vec3 vInk;
flat in float vLong;
out vec4 o;
void main() {
  float x=vAt.x-clamp(vAt.x,0.,vLong),d=length(vec2(x,vAt.y));
  float g=exp(-d*d*9.)+.10*exp(-d*2.6)*smoothstep(1.,.5,d);
  // neighbouring pieces share their round ends
  if(x!=0.)g*=.35;
  o=vec4(vInk*g,1.);
}
`,
};

/** Any theme redrawn: 1 characters, 2 one-bit dots, 3 a picture tube. */
export const STYLES = ["ascii", "dots", "tube"];
export const STYLE = COMMON + GLYPH + `
uniform sampler2D uA;
uniform float uStyle;
out vec4 o;
vec3 tone(vec3 c) {
  return c/(1.+max(c.r,max(c.g,c.b)));
}
float luma(vec3 c) {
  return dot(c,vec3(.3,.59,.11));
}
vec3 mean(vec2 from,vec2 size) {
  vec3 s=vec3(0.);
  for(int i=0;i<9;i++)s+=min(texture(uA,(from+size*(vec2(i%3,i/3)+.5)/3.)/uRes).rgb,vec3(6.));
  return s/9.;
}
const int RAMP[12]=int[12](32,46,58,45,61,43,42,99,35,56,37,64);
float bayer(ivec2 p) {
  int v=0;
  for(int i=0;i<3;i++) {
    int x=(p.x>>i)&1,y=(p.y>>i)&1;
    v|=((x^y)<<(5-2*i))|(y<<(4-2*i));
  }
  return (float(v)+.5)/64.;
}
void main() {
  float small=min(uRes.x,uRes.y);
  vec2 f=gl_FragCoord.xy;
  if(uStyle<1.5) {
    vec2 cell=floor(vec2(small/126.,small/70.)+.5),id=floor(f/cell),at=f/cell-id;
    vec3 c=mean(id*cell,cell);
    // the outline of things matters more than their brightness: compare the cell's halves
    float up=luma(tone(mean(id*cell+vec2(0.,cell.y*.5),cell*vec2(1.,.5)))),down=luma(tone(mean(id*cell,cell*vec2(1.,.5))));
    float left=luma(tone(mean(id*cell,cell*vec2(.5,1.)))),right=luma(tone(mean(id*cell+vec2(cell.x*.5,0.),cell*vec2(.5,1.))));
    float l=pow(luma(tone(c)),.52),gx=right-left,gy=up-down,g=length(vec2(gx,gy));
    int code=RAMP[int(clamp(l*1.35,0.,.999)*12.)];
    if(g>.085)code=abs(gy)>2.2*abs(gx)?(gy>0.?95:45):abs(gx)>2.2*abs(gy)?124:gx*gy>0.?92:47;
    float ink=glyph(code,vec2(at.x,1.-at.y),vec2(1./cell.x,0.),vec2(0.,1./cell.y));
    vec3 hue=c/max(max(c.r,max(c.g,c.b)),.02);
    o=vec4(hue*ink*(.10+1.25*l)+tone(c)*.045,1.);
  } else if(uStyle<2.5) {
    float cell=max(1.,floor(small/300.+.5));
    vec2 id=floor(f/cell);
    vec3 c=mean(id*cell,vec2(cell)),n=mean(id*cell+vec2(cell,0.),vec2(cell)),m=mean(id*cell+vec2(0.,cell),vec2(cell));
    float l=pow(luma(tone(c)),.62)*1.32,edge=abs(luma(tone(n))-luma(tone(c)))+abs(luma(tone(m))-luma(tone(c)));
    float on=step(bayer(ivec2(id)),l+edge*1.1-.04);
    o=vec4(mix(uP0*.10,mix(uP3,vec3(1.),.25)*.72,on),1.);
  } else {
    vec2 q=f/uRes*2.-1.;
    q*=1.+.045*dot(q.yx,q.yx);
    float edge=smoothstep(1.,.985,max(abs(q.x),abs(q.y)));
    vec2 u=q*.5+.5;
    float tear=step(.985,hash1(floor(uT*9.)))*step(.5,hash1(floor(u.y*14.)+floor(uT*30.)))*.012;
    u.x+=tear+.0006*sin(u.y*600.+uT*30.);
    vec3 c=vec3(texture(uA,u+vec2(.0022,0.)).r,texture(uA,u).g,texture(uA,u-vec2(.0022,0.)).b);
    float rows=240.,line=abs(fract(u.y*rows)-.5)*2.;
    c*=1.45-1.05*pow(line,1.6)*(1.-.45*clamp(luma(c),0.,1.));
    int stripe=int(mod(f.x/max(1.,floor(small/540.)),3.));
    c*=mix(vec3(1.),vec3(stripe==0,stripe==1,stripe==2)*2.1+.35,.42);
    c*=1.+.10*smoothstep(.10,.0,abs(fract(u.y+uT*.21)-.5));
    o=vec4(c*edge,1.);
  }
}
`;

/** The printable characters, 16 to a row, for the shaders above. */
export function glyphPage() {
  const page = document.createElement("canvas"), wide = 64, high = 128;
  page.width = wide * 16; page.height = high * 6;
  const ink = page.getContext("2d");
  ink.fillStyle = "#000"; ink.fillRect(0, 0, page.width, page.height);
  ink.fillStyle = "#fff"; ink.textAlign = "center"; ink.textBaseline = "alphabetic";
  ink.font = `600 ${high * 0.78}px ${MONO}`;
  const width = ink.measureText("0").width;
  for (let code = 32; code < 127; code++) {
    const i = code - 32;
    ink.save();
    ink.translate((i % 16 + 0.5) * wide, (Math.floor(i / 16) + 0.76) * high);
    ink.scale(Math.min(1.25, wide * 0.94 / width), 1);
    ink.fillText(String.fromCharCode(code), 0, 0);
    ink.restore();
  }
  return page;
}
export const MONO = 'ui-monospace,"SF Mono",Menlo,Consolas,"DejaVu Sans Mono","PingFang SC","Noto Sans Mono CJK SC",monospace';

// ---- the terminal ----

const hex = (color, alpha) => color + Math.round(Math.max(0, Math.min(1, alpha)) * 255).toString(16).padStart(2, "0");
const clock = (seconds) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;

/** Break a line of text at `columns`; characters that are not Latin take two. */
export function wrapped(text, columns) {
  const lines = [];
  let line = "", used = 0;
  for (const c of text) {
    const wide = c.codePointAt(0) > 0x2e7f ? 2 : 1;
    if (c === "\n" || used + wide > columns) { lines.push(line); line = ""; used = 0; if (c === "\n") continue; }
    line += c; used += wide;
  }
  if (line || !lines.length) lines.push(line);
  return lines;
}

/**
 * Paint the session at `time`. `song` is the analysis, `model` has the tokens, latent, score text
 * and when each of its notes sounds, `facts` the request. Everything printed is the song's own.
 */
export function paintTerminal(ink, {width, height, time, age, song, model, facts, colors: [dark, dim, hot, light]}) {
  const tall = height > width, columns = tall ? 58 : width === height ? 76 : 112, cell = width / (columns + 5), row = cell * 2.02;
  const left = cell * 2.5, top = row;
  // The line of facts stands at the foot of the picture; the session ends above it.
  const rows = Math.floor((height - Math.min(width, height) * 0.095) / row) - 1;
  const x = (column) => left + column * cell, y = (line) => top + line * row;
  ink.globalAlpha = 1;
  ink.fillStyle = "#000"; ink.fillRect(0, 0, width, height);
  ink.textBaseline = "middle"; ink.textAlign = "left";
  ink.font = `500 ${cell * 1.62}px ${MONO}`;
  const text = (line, column, value, color) => { ink.fillStyle = color; ink.fillText(value, x(column), y(line) + row / 2); };
  const rule = (line, from, to, label) => {
    ink.fillStyle = hex(dim, 0.9);
    ink.fillRect(x(from), y(line) + row / 2, (to - from) * cell, Math.max(1, cell * 0.09));
    const wide = (label.length + 2) * cell;
    ink.fillStyle = "#000"; ink.fillRect(x(from + 1.4), y(line), wide, row);
    text(line, from + 2.2, label, hot);
  };
  const share = time / song.duration, tokens = model.tokens || [], at = Math.min(tokens.length - 1, Math.floor(share * tokens.length));

  // The command, typed in the first seconds; the mark of the film stands above it.
  let line = Math.ceil(height * (tall ? 0.075 : 0.10) / row);
  const command = `acemusic run "${facts.caption || facts.title}"${facts.seed == null ? "" : ` --seed ${facts.seed}`}`;
  const lines = wrapped(command, columns - 2).slice(0, tall ? 4 : 2), typed = Math.floor(Math.max(0, age - 0.2) * 85);
  let used = 0;
  lines.forEach((part, i) => {
    text(line, 0, i ? " " : "$", hot);
    text(line++, 2, part.slice(0, Math.max(0, typed - used)), light);
    used += part.length;
  });
  line++;
  const end = rows - 3, split = tall || width === height ? columns : 66, wide = columns - split - 3;
  const score = model.score, across = split;
  const scoreEnd = tall || width === height ? line + Math.floor((end - line) * 0.42) : end;

  if (score) {
    rule(line, 0, across, "score.abc");
    const shown = scoreEnd - line - 2;
    // The rows of the file, kept so that the note that sounds is a little below the middle.
    const current = score.marks.findLast((mark) => mark.time <= time)?.char ?? 0;
    const rowsOf = score.lines ||= {};
    const list = rowsOf[across] ||= (() => {
      const out = [];
      let from = 0;
      for (const whole of score.text.split("\n")) {
        for (let i = 0; i === 0 || i < whole.length; i += across - 1) out.push({from: from + i, text: whole.slice(i, i + across - 1)});
        from += whole.length + 1;
      }
      return out;
    })();
    const here = Math.max(0, list.findLastIndex((item) => item.from <= current)), first = Math.max(0, Math.min(list.length - shown, here - Math.floor(shown * 0.62)));
    list.slice(first, first + shown).forEach((item, i) => {
      const target = line + 1 + i;
      let k = 0;
      while (k < item.text.length) {
        const mark = score.of[item.from + k];
        let to = k + 1;
        while (to < item.text.length && score.of[item.from + to] === mark) to++;
        const found = score.marks[mark], note = found?.rest ? null : found;
        const sounding = note && time >= note.time && time < note.time + Math.max(0.16, note.length);
        if (sounding) {
          ink.fillStyle = hot; ink.fillRect(x(k) - cell * 0.1, y(target) + row * 0.06, (to - k) * cell + cell * 0.2, row * 0.88);
        }
        // A fixed column for every character, whatever the font's own width is.
        const color = sounding ? "#000000" : !note ? hex(item.from + k <= current ? light : dim, item.from + k <= current ? 0.62 : 0.75) : note.time <= time ? light : hex(dim, 0.95);
        for (let c = k; c < to; c++) if (item.text[c] !== " ") text(target, c, item.text[c], color);
        k = to;
      }
    });
  } else {
    rule(line, 0, across, "pcm.s16le  48000 Hz");
    const shown = scoreEnd - line - 2, per = Math.floor((across - 10) / 5), step = Math.floor(time * 12) * per;
    for (let i = 0; i < shown; i++) {
      const start = (step + (i - shown + 1) * per);
      if (start < 0) continue;
      text(line + 1 + i, 0, (start * 4000 / per).toString(16).padStart(8, "0"), hex(dim, 1));
      for (let k = 0; k < per; k++) {
        const value = Math.round((model.pcm?.((start + k) / per / 12) || 0) * 32767) & 0xffff;
        text(line + 1 + i, 10 + k * 5, value.toString(16).padStart(4, "0"), i === shown - 1 ? hot : hex(light, 0.35 + 0.5 * i / shown));
      }
    }
  }

  const column = split === columns ? 0 : split + 3, span = split === columns ? columns : wide;
  let next = split === columns ? scoreEnd : line;
  const space = end - next, bands = Math.floor(space * 0.30), picture = Math.floor(space * 0.30);
  if (tokens.length) {
    rule(next, column, column + span, `tokens  ${String(at + 1).padStart(String(tokens.length).length, "0")}/${tokens.length}`);
    const per = Math.floor(span / 5), count = space - bands - picture - 1, head = Math.floor(at / per);
    for (let i = 0; i < count - 1; i++) for (let k = 0; k < per; k++) {
      const n = (head - count + 2 + i) * per + k;
      if (n < 0 || n > at) continue;
      text(next + 1 + i, column + k * 5, tokens[n].toString(16).padStart(4, "0"), n === at ? hot : hex(light, 0.25 + 0.65 * Math.exp((n - at) / 40)));
    }
    next += count;
  }
  if (model.latent) {
    const {rows: channels, frames, data} = model.latent, now = Math.min(frames - 1, Math.floor(share * frames));
    rule(next, column, column + span, `latent  ${channels} x ${frames}`);
    const lots = Math.floor(span * 2), high = (picture - 2) * 4, tile = span * cell / lots, tileHigh = (picture - 2) * row / high;
    for (let i = 0; i < lots; i++) {
      const frame = now - lots + 1 + i;
      if (frame < 0) continue;
      for (let r = 0; r < high; r++) {
        const value = data[Math.floor(r / high * channels) * frames + frame] / 255;
        ink.fillStyle = hex(value > 0.62 ? hot : value > 0.45 ? light : dim, Math.min(1, Math.abs(value - 0.5) * 3.4 + 0.08) * (0.35 + 0.65 * i / lots));
        ink.fillRect(x(column) + i * tile, y(next + 1) + r * tileHigh + row * 0.2, tile * 0.86, tileHigh * 0.8);
      }
    }
    next += picture;
  }
  rule(next, column, column + span, "spectrum  35 Hz - 15 kHz");
  const tallest = (end - next - 1.5) * row, frame = Math.min(song.frames - 1, Math.floor(time * song.perSecond)), each = span * cell / song.bands;
  for (let b = 0; b < song.bands; b++) {
    const value = song.smooth[b * song.frames + frame] / 255, steps = Math.round(value * tallest / (cell * 0.62));
    for (let s = 0; s < steps; s++) {
      ink.fillStyle = hex(s === steps - 1 ? hot : light, 0.30 + 0.6 * s / (tallest / (cell * 0.62)));
      ink.fillRect(x(column) + b * each, y(end - 0.3) - (s + 1) * cell * 0.62, each * 0.72, cell * 0.44);
    }
  }

  const bar = columns - 30, full = Math.round(share * bar);
  ink.fillStyle = hex(dim, 0.8); ink.fillRect(x(0), y(rows - 2) + row * 0.32, bar * cell, row * 0.36);
  ink.fillStyle = hot; ink.fillRect(x(0), y(rows - 2) + row * 0.32, full * cell, row * 0.36);
  text(rows - 2, bar + 1.5, `${clock(time)} / ${clock(song.duration)}`, light);
  text(rows - 1, 0, `${(60 / song.beat).toFixed(1)} bpm${song.notes ? `  ${song.notes.length} notes` : ""}  level ${"|".repeat(Math.round((song.level[frame] || 0) * 24))}`, hex(light, 0.55));
}
