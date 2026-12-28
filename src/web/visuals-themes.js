// The pictures of the music videos: 38 themes drawn by shaders, with no images or models. Those of
// the group "real" are in visuals-real.js.
// A frame is a function of the song and the time alone, so preview and export draw the same
// picture. Uniforms every theme may read:
//   uT, uDur          the time and the song's length, seconds
//   uGrid             seconds per beat, and the time of the first beat
//   uBass uMid uHigh uLevel uBeat   smoothed loudness, 0..1, and a pulse on each beat
//   uSpec             64 bands of the song over its whole length (see spec() below)
//   uTune, uWave      a melody on half beats as staff steps, and the outline of the recording
//   uNotes, uFirst    the notes as a staff shows them, and which comes next: staffNotes()
//   uPeaks            the waveform, 480 columns a second as its lowest and highest point
//   uRaw              the latent the model wrote; for other recordings, the bands unsmoothed
//   uTokens, uReal    the music tokens the model wrote, and whether this song has them
//   uP0..uP3          the palette, dark to light
//   uShot, uCut       which camera, and the time since it began

export const COMMON = `
#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uSpec;
uniform vec2 uRes;
uniform vec2 uGrid;
uniform float uT,uDur,uBass,uMid,uHigh,uBeat,uLevel,uCut,uShot;
uniform vec3 uP0,uP1,uP2,uP3;
#define PI 3.14159265
float hash(vec2 p) {
  p=fract(p*vec2(123.34,456.21));
  p+=dot(p,p+45.32);
  return fract(p.x*p.y);
}
float hash1(float n) {
  return fract(sin(n*127.1)*43758.5453);
}
float spec(float time,float band) {
  return texture(uSpec,vec2(clamp(time/uDur,0.,1.),band)).r;
}
mat2 rot(float a) {
  float c=cos(a),s=sin(a);
  return mat2(c,-s,s,c);
}
`;

export const QUAD = `
#version 300 es
void main() {
  vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(p*2.-1.,0.,1.);
}
`;

export const LIB = COMMON + `
out vec4 o;
float n2(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
float fbm(vec2 p) {
  float a=.5,s=0.;
  for(int i=0;i<5;i++) {
    s+=a*n2(p);
    p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;
    a*=.5;
  }
  return s;
}
vec2 scr() {
  return (gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y);
}
vec2 asp() {
  return uRes/min(uRes.x,uRes.y);
}
vec3 ray(vec2 p,vec3 ro,vec3 ta,float fov) {
  vec3 f=normalize(ta-ro),r=normalize(cross(f,vec3(0,1,0))),u=cross(r,f);
  return normalize(f+fov*(p.x*r+p.y*u));
}
float stars(vec2 p,float n) {
  vec2 q=p*n,i=floor(q);
  float h=hash(i);
  vec2 c=vec2(hash(i+7.),hash(i+19.))*.6+.2;
  return step(.93,h)*smoothstep(.09,.0,length(fract(q)-c))*(.55+.45*sin(uT*1.3+h*900.));
}
`;

// Themes that march rays through a solid scene.
const LIB3 = LIB + `
vec2 map(vec3 p);
float box(vec3 p,vec3 b,float r) {
  vec3 q=abs(p)-b+r;
  return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;
}
float cap(vec3 p,vec3 a,vec3 b,float r) {
  vec3 q=p-a,s=b-a;
  return length(q-s*clamp(dot(q,s)/dot(s,s),0.,1.))-r;
}
float cyl(vec3 p,float r,float h,float e) {
  vec2 d=vec2(length(p.xz)-r+e,abs(p.y)-h+e);
  return min(max(d.x,d.y),0.)+length(max(d,0.))-e;
}
float cylz(vec3 p,float r,float h,float e) {
  return cyl(p.xzy,r,h,e);
}
vec3 nor(vec3 p,float e) {
  vec2 k=vec2(e,-e);
  return normalize(k.xyy*map(p+k.xyy).x+k.yyx*map(p+k.yyx).x+k.yxy*map(p+k.yxy).x+k.xxx*map(p+k.xxx).x);
}
vec2 march(vec3 ro,vec3 rd,float t,float far) {
  for(int i=0;i<110;i++) {
    vec2 h=map(ro+rd*t);
    if(h.x<.0009*t)return vec2(t,h.y);
    t+=h.x*.85;
    if(t>far)break;
  }
  return vec2(-1.);
}
float shadow(vec3 p,vec3 l,float k) {
  float s=1.,t=.04;
  for(int i=0;i<20;i++) {
    float h=map(p+l*t).x;
    s=min(s,k*h/t);
    t+=clamp(h,.05,.4);
    if(s<.01||t>7.)break;
  }
  return clamp(s,0.,1.);
}
vec3 env(vec3 d) {
  vec3 c=uP0*(.12+.2*max(d.y,0.));
  c+=uP3*1.6*smoothstep(.78,.92,dot(d,normalize(vec3(-.6,.75,.35))));
  c+=uP2*1.2*smoothstep(.84,.96,dot(d,normalize(vec3(.85,.3,.45))));
  return c+uP1*.5*pow(max(1.-abs(d.y),0.),6.);
}
`;

// The look of the Flash launch film: black space, copper, warm light and depth of field.
const FLASH = LIB + `
uniform sampler2D uTune,uWave,uRaw,uTokens;
uniform float uReal;
float raw(float t,float b) {
  return t<0.||t>uDur?0.:texture(uRaw,vec2(t/uDur,b)).r;
}
float wav(float t) {
  return t<0.||t>uDur?0.:texture(uWave,vec2(t/uDur,.5)).r;
}
float rb(vec2 p,vec2 b,float r) {
  vec2 q=abs(p)-b+r;
  return length(max(q,0.))+min(max(q.x,q.y),0.)-r;
}
float E(float d,float w) {
  return smoothstep(w,-w,d);
}
float ln(float d,float half_,float w) {
  float s=max(w,half_);
  return smoothstep(s+w,max(s-w,0.),abs(d))*min(1.,half_/w*1.25);
}
vec2 pr(vec3 ro,vec3 rd,vec3 c) {
  float t=max(dot(c-ro,rd),0.);
  return vec2(length(ro+rd*t-c),t);
}
vec3 sg(vec3 ro,vec3 rd,vec3 a,vec3 b) {
  vec3 u=b-a,w=ro-a;
  float A=dot(u,u),B=dot(u,rd),C=dot(u,w),D=dot(rd,w),den=max(A-B*B,1e-5);
  float s=clamp((C-B*D)/den,0.,1.);
  float t=max(dot(a+u*s-ro,rd),0.);
  s=clamp(dot(ro+rd*t-a,u)/A,0.,1.);
  return vec3(length(ro+rd*t-a-u*s),t,s);
}
`;

// Every street row of the city is a moment of the song, every tower a band.
export const CITY = {
  bands: 26, rows: 150, step: 0.21, gap: 1.5,
  vertex: COMMON + `
uniform mat4 uVP;
uniform float uMirror,uRow0;
uniform vec3 uEye;
out vec3 vPos,vN,vLocal,vSize;
out float vH,vTime,vId,vNow;
const vec3 F[6]=vec3[6](vec3(1,0,0),vec3(-1,0,0),vec3(0,1,0),vec3(0,-1,0),vec3(0,0,1),vec3(0,0,-1));
void main() {
  int f=gl_VertexID/6,c=gl_VertexID%6;
  vec3 n=F[f];
  vec3 u=abs(n.y)>.5?vec3(1,0,0):vec3(0,1,0),v=cross(n,u);
  vec2 q=vec2[6](vec2(-1,-1),vec2(1,-1),vec2(1,1),vec2(-1,-1),vec2(1,1),vec2(-1,1))[c];
  vec3 p=(n+u*q.x+v*q.y)*.5;
  int side=gl_InstanceID%2,k=gl_InstanceID/2,b=k%26,r=k/26;
  float row=uRow0+float(r),time=row*.21,sgn=side==0?-1.:1.,id=hash(vec2(row,float(b)*sgn+31.));
  float e=spec(time,(float(b)+.5)/26.*.92);
  float near=smoothstep(6.5,-.3,time-uT);
  // towers rise as their moment arrives
  float live=exp(-abs(time-uT)*2.2);
  float h=.25+pow(e,1.7)*(9.+4.*id)*mix(.10,1.,near)*(1.+.25*live*uBeat)+id*.5;
  vec3 size=vec3(.62+.26*id,h,.98+.3*hash(vec2(id,row)));
  float x=sgn*(2.5+float(b)*1.06+(id-.5)*.22);
  vec3 w=vec3(x,h*.5,-row*1.5)+p*size;
  vPos=w;
  vN=n;
  vLocal=(p+.5)*size;
  vSize=size;
  vH=h;
  vTime=time;
  vId=id;
  vNow=live;
  w.y*=uMirror;
  gl_Position=uVP*vec4(w,1.);
}
`,
  fragment: COMMON + `
uniform float uMirror;
uniform vec3 uEye;
in vec3 vPos,vN,vLocal,vSize;
in float vH,vTime,vId,vNow;
out vec4 o;
vec3 fogc(vec3 d) {
  float g=exp(-abs(d.y+.02)*5.);
  return mix(uP0*.35,mix(uP1,uP2,.35)*.55,g);
}
void main() {
  vec3 n=normalize(vN),d=normalize(vPos-uEye);
  float dist=length(vPos-uEye);
  vec3 sun=normalize(vec3(.12,.16,-1.));
  vec3 base=mix(uP0,uP1,.35)*(.10+.10*vId);
  vec3 c=base*(.35+.9*max(dot(n,normalize(vec3(-.5,.8,.35))),0.));
  c+=uP2*.16*pow(max(dot(reflect(d,n),sun),0.),10.);
  // windows
  if(abs(n.y)<.5) {
    vec2 q=vec2(abs(n.x)>.5?vLocal.z:vLocal.x,vLocal.y)/vec2(.15,.19);
    vec2 id=floor(q),f=fract(q);
    float on=step(.60-.28*spec(vTime,.35),hash(id+floor(vId*911.)));
    float flick=.75+.25*sin(uT*2.+hash(id*3.1+vId)*40.);
    float w=smoothstep(.12,.24,f.x)*smoothstep(.88,.76,f.x)*smoothstep(.18,.3,f.y)*smoothstep(.86,.74,f.y);
    float aa=smoothstep(70.,18.,dist);
    w=mix(.32,w,aa);
    vec3 wc=mix(uP3,uP2,step(.72,hash(id+7.7+vId)));
    c+=wc*w*on*flick*(.42+1.5*vNow);
  }
  // roof line and the row that is sounding now
  float top=smoothstep(vH-.10,vH-.03,vLocal.y);
  if(n.y>.5) {
    vec2 z=min(vLocal.xz,vSize.xz-vLocal.xz);
    top*=mix(.10,1.,smoothstep(.09,.03,min(z.x,z.y)));
  }
  c+=mix(uP2,uP3,vId)*top*(.25+3.4*vNow*(.6+.9*uBeat));
  c+=uP2*vNow*.10;
  float fog=1.-exp(-pow(dist*.0165,1.6));
  c=mix(c,fogc(d),clamp(fog,0.,1.));
  if(uMirror<0.) c*=.42*exp(-vPos.y*.22);
  o=vec4(c,1.);
}
`,
  sky: COMMON + `
uniform vec3 uEye,uR,uU,uF;
uniform float uFov;
out vec4 o;
void main() {
  vec2 p=(gl_FragCoord.xy*2.-uRes)/uRes.y;
  vec3 d=normalize(uF+uFov*(p.x*uR+p.y*uU));
  bool below=d.y<0.;
  vec3 e=d;
  if(below)e.y=-e.y;
  float g=exp(-abs(e.y)*5.);
  vec3 c=mix(uP0*.35,mix(uP1,uP2,.35)*.55,g);
  vec2 s=vec2(atan(e.x,-e.z)-.12,e.y-.20);
  float r=length(s),R=.185+.012*uBass;
  float disc=smoothstep(R,R-.004,r);
  float band=smoothstep(.0,.012,abs(fract((s.y+.2)*17.-uT*.12)-.5)-.16*smoothstep(.12,-.16,s.y));
  c+=mix(uP2,uP3,smoothstep(-.18,.18,s.y))*disc*band*1.25;
  c+=uP2*.30*exp(-max(r-R,0.)*9.)*(.7+.5*uBass);
  vec2 q=vec2(atan(e.x,-e.z),e.y)*85.;
  float st=hash(floor(q));
  c+=vec3(.9)*step(.9945,st)*smoothstep(.45,.1,length(fract(q)-.5))*smoothstep(.1,.5,e.y)*(.5+.5*sin(uT*3.+st*600.));
  if(below) {
    vec3 w=uEye+d*(-uEye.y/d.y);
    float wet=.30+.12*hash(floor(w.xz*3.));
    c*=wet;
    float lane=smoothstep(.05,.02,abs(w.x))*step(.5,fract(w.z*.16));
    lane+=smoothstep(.05,.025,abs(abs(w.x)-1.75));
    float fd=exp(-length(w-uEye)*.03);
    c+=uP3*lane*fd*.55;
    float now=-uT/.21*1.5;
    c+=uP2*exp(-abs(w.z-now)*1.2)*fd*(.25+1.3*uBeat)*smoothstep(30.,2.,abs(w.x));
  }
  if(below) {
    float L=uEye.y/max(-d.y,1e-4);
    c=mix(c,mix(uP1,uP2,.35)*.55,1.-exp(-pow(L*.0165,1.6)));
  }
  o=vec4(c,1.);
}
`,
};

/** Fragment shaders by theme id. The city is built from boxes instead: see CITY. */
export const SCENES = {
  // The song itself, three times over: its notes as they are sung, every token the model wrote, and
  // the latent with the waveform it became. One place across is one moment in all of them.
  fflow: FLASH + `
uniform sampler2D uNotes,uFirst,uPeaks,uGlyph;
uniform float uPace,uNoteCount;
vec4 row(sampler2D s,int i) {
  return texelFetch(s,ivec2(i%1024,i/1024),0);
}
// one character, 'at' from the top left of its cell, as soft as the lens makes it
float ink(int code,vec2 at,float lod) {
  if(at.x<0.||at.x>1.||at.y<0.||at.y>1.)return 0.;
  return textureLod(uGlyph,(vec2(code%16,code/16-2)+clamp(at,.03,.97))*vec2(1./16.,1./6.),clamp(lod,0.,4.)).r;
}
vec2 swing(int i) {
  ivec2 z=textureSize(uPeaks,0);
  if(i<0||i>=z.x*z.y)return vec2(0);
  return (texelFetch(uPeaks,ivec2(i%z.x,i/z.x),0).rg*255.-128.)/127.;
}
// how much of a soft point at (t, y) the sound covers; 'soft' is in seconds
float sound(float t,float y,float soft,float w,int n) {
  float s=0.;
  for(int j=0;j<n;j++) {
    float c=(t+(float(j)-float(n-1)*.5)*2./float(n)*soft)*480.-.5,f=floor(c);
    vec2 m=mix(swing(int(f)),swing(int(f)+1),c-f)*.36;
    s+=E(max(y-max(m.y,.008),min(m.x,-.008)-y),w);
  }
  return s/float(n);
}
void main() {
  vec2 p=scr();
  bool tall=uRes.y>uRes.x;
  float NEAR=1.,m=uT*.13+uShot,V=.62/(uGrid.x*.5);
  float XW=0.,XT=.62*1.5,XS=2.15;
  vec3 ta;
  float R,yaw,pit;
  {
    vec4 A[6]=vec4[6](vec4(1.30,1.50,2.6,-.80),vec4(.45,.75,2.9,-1.00),vec4(-.70,-.40,2.5,-.74),vec4(-.25,.25,4.6,
        -.42),vec4(-.30,.05,5.0,.86),vec4(-.9,-.30,3.0,.52));
    float P[6]=float[6](-.14,-.06,.22,.10,.16,.05);
    float u=uT/(uGrid.x*14.),f=smoothstep(.42,1.,fract(u));
    int a=int(mod(floor(u),6.)),b=int(mod(floor(u)+1.,6.));
    vec4 K=mix(A[a],A[b],f);
    ta=vec3(K.xy,0);
    R=K.z;
    yaw=K.w;
    pit=mix(P[a],P[b],f);
    m=uT*.13;
  }
  yaw+=.13*sin(m);
  pit+=.05*sin(m*.8);
  ta.xy+=vec2(.10*sin(m*.7),.05*cos(m*.6));
  if(tall)R*=1.18;
  R*=1.+.02*uBass;
  vec3 ro=ta+R*vec3(sin(yaw)*cos(pit),sin(pit),cos(yaw)*cos(pit)),d=ray(rot(.045*sin(m*.5))*p,ro,ta,.60);
  float px=1.4/min(uRes.x,uRes.y);
  vec3 c=vec3(0.),am=mix(uP2,uP3,.42);
  NEAR=smoothstep(.02,.16,-d.z);
  d.z=min(d.z,-.02);
  float t=-ro.z/d.z,w=min(px*t+abs(t-R)/R*.026,.10),fog=exp(-max(t-R,0.)*.20);
  vec2 q=(ro+d*t).xy;
  float tm=uT+q.x/V;
  float old=exp(-max(XW-q.x,0.)*.10);
  // score
  float Y=1.62,sp=.16;
  {
    float y=(q.y-Y)/sp;
    float ly=(y-clamp(floor(y+.5),-2.,2.))*sp;
    float wr=E(q.x-XS,w);
    c+=uP3*mix(.13,.62*old,wr)*ln(ly,.0075,w);
    float reach=.32/V;
    int n0=tm+reach<0.?0:int(row(uFirst,int(clamp((tm-reach)*10.,0.,uDur*10.))).r);
    for(int i=0;i<9;i++) {
      if(n0+i>=int(uNoteCount))break;
      vec4 note=row(uNotes,n0+i);
      if(note.x>tm+reach)break;
      float x=(note.x-uT)*V,ag=(XS-x)/V,ps=note.y,beats=note.z;
      if(ag<0.)continue;
      float gr=1.-exp(-ag*7.);
      vec2 u=q-vec2(x,Y+(ps-4.)*sp*.5);
      vec2 r=rot(-.38)*u;
      float hd=(length(r/vec2(.098,.070))-1.)*.075/max(gr,.05);
      // a half and a whole note are open
      if(beats>1.7)hd=max(hd,-(length(r/vec2(.072,.040))-1.)*.045);
      float up=ps<4.?1.:-1.,dt=hd;
      if(beats<3.5) {
        float tip=up*.54*gr,sx=up*.083;
        dt=min(dt,max(abs(u.x-sx)-.0085,abs(u.y-tip*.5)-.27*gr));
        // one flag for an eighth, two for a sixteenth
        for(int k=0;k<2;k++) {
          if(beats>(k==0?.72:.36))break;
          vec2 a=u-vec2(sx,tip-up*float(k)*.13),z=vec2(.115,-up*.16);
          float h=clamp(dot(a,z)/dot(z,z),0.,1.);
          dt=min(dt,length(a-z*h)-.020*(1.-.75*h)*gr);
        }
      }
      for(int k=0;k<4;k++) {
        float line=ps<0.?-2.-2.*float(k):10.+2.*float(k);
        if(ps<0.?line<ps-.5:line>ps+.5)break;
        dt=min(dt,max(abs(u.x)-.155,abs(q.y-Y-(line-4.)*sp*.5)-.006));
      }
      float ho=exp(-ag*1.7),cover=E(dt,w);
      if(abs(note.w)>.5) {
        vec2 at=vec2((u.x+.26)/.13,.5-(u.y-(note.w<0.?.045:0.))/.27);
        cover=max(cover,ink(note.w>0.?35:98,at,log2(max(1.,w*128./.27))));
      }
      vec3 nc=mix(uP3*.70*old,uP3*2.1,ho);
      c=mix(c,nc,cover);
      c+=am*ho*.55*exp(-max(hd,0.)*11.);
    }
    vec2 b=vec2(abs(q.x-XS),max(abs(q.y-Y)-sp*2.35,0.));
    float bd=max(b.x-.012,0.)+b.y;
    c+=(am*1.0+uP3*1.6)*E(length(vec2(max(b.x-.013,0.),b.y))-.001,w+.003)+am*.42*exp(-length(b)*7.5);
  }
  // tokens: every one the model wrote, in tiles of about half a beat, built from the back plane to
  // the front one; each is its number, read downwards, and is written where its moment is
  float many=max(3.,floor(uGrid.x*.5*uPace+.5)),span=many/uPace,half_=span*V*.5;
  {
    float k0=floor((uT+XT/V)/span);
    for(int i=0;i<4;i++) {
      float k=k0-float(i),x=((k+.5)*span-uT)*V,ag=(XT-x+half_)/V;
      if(ag>0.&&k>=0.)c+=vec3(1.,.42,.22)*exp(-ag*1.9)*.34*exp(-max(rb(q-vec2(x,.62),vec2(half_-.04,.18),.03),0.)*5.);
    }
  }
  {
    for(int i=5;i>=0;i--) {
      float z=.17*(1.-float(i)/5.);
      float tt=(z-ro.z)/d.z;
      vec2 u=(ro+d*tt).xy;
      float k=floor((uT+u.x/V)/span),x=((k+.5)*span-uT)*V,ag=(XT-x+half_)/V;
      if(ag<0.||k<0.||(k+.5)*span>uDur)continue;
      float gr=1.-exp(-ag*6.5)*cos(ag*9.);
      float W=px*tt+abs(tt-R)/R*.030;
      vec2 v=(u-vec2(x,.62))/max(gr,.05);
      float sd=rb(v,vec2(half_-.026,.205),.026)*gr;
      float ho=exp(-ag*1.9),in_=E(sd,W);
      bool fr=i==0;
      vec3 f=uP3*vec3(.62,.57,.55)*mix(old,1.,.3)*(.80+.20*smoothstep(-.18,.18,v.y));
      f=mix(f,vec3(1.,.80,.70)*1.45,ho*.85);
      if(!fr)f*=.30+.30*smoothstep(.10,-.10,v.y*sign(ro.y-.62));
      if(fr&&uReal>.5) {
        float wide=2.*(half_-.040)/many,col=floor((v.x+half_-.040)/wide),one=k*many+col;
        int n=int(one);
        if(col>=0.&&col<many&&n<textureSize(uTokens,0).x) {
          ivec2 b=ivec2(texelFetch(uTokens,ivec2(n,0),0).rg*255.+.5);
          int id=b.x+b.y*256,places=id>9999?5:id>999?4:id>99?3:id>9?2:1;
          float high=.074,line=(float(places)*high*.5-v.y)/high,r=floor(line);
          if(r>=0.&&r<float(places)) {
            int p10=1;
            for(int j=int(r)+1;j<places;j++)p10*=10;
            float cw=min(wide*.94,high*.72),fresh=uT+XT/V-one/uPace;
            float g=ink(48+(id/p10)%10,vec2((v.x+half_-.040-(col+.5)*wide)/cw+.5,line-r),log2(max(1.,W*128./high)));
            f=mix(f,mix(vec3(.035,.020,.016),uP2*vec3(1.5,.55,.25),exp(-max(fresh,0.)*3.)),g*step(0.,fresh)*.92);
          }
        }
      }
      c=mix(c,f*fog,in_);
    }
  }
  // sound picture, with relief, and the wave under it; both stop at the light
  {
    float y0=-.62,y1=.06,hh=0.,tt=(.20-ro.z)/d.z;
    vec2 u=q;
    float dz=(t-tt)/16.;
    bool hit=false;
    for(int i=0;i<17;i++) {
      vec3 a=ro+d*tt;
      u=a.xy;
      float b=(u.y-y0)/(y1-y0);
      hh=(u.x<XW&&b>0.&&b<1.)?spec(uT+u.x/V,b*.86):0.;
      if(a.z<hh*hh*.20) {
        hit=true;
        break;
      }
      tt+=dz;
    }
    float b=(u.y-y0)/(y1-y0),ed=rb(vec2(u.x-(XW-8.),b*(y1-y0)-.34),vec2(8.,.34),.012);
    if(uT+u.x/V<0.)ed=1.;
    float ti=uT+u.x/V;
    float e=clamp(mix(hh,raw(ti,b*.86),.78)*1.08,0.,1.);
    float gx=raw(ti+.03,b*.86)-raw(ti-.03,b*.86),gy=raw(ti,b*.86+.012)-raw(ti,b*.86-.012);
    float li=clamp(0.80+1.0*gy-.9*gx,.2,2.);
    float ho=exp(min(u.x-XW,0.)*2.4);
    vec3 k=mix(vec3(.018,.012,.012),uP2*vec3(.62,.24,.14),smoothstep(.05,.40,e));
    k=mix(k,uP2*1.05,smoothstep(.36,.66,e));
    k=mix(k,uP3*1.25,smoothstep(.62,.98,e));
    k*=li;
    k=mix(k,k*1.3+vec3(.75,.58,.48)*(.25+.55*e),ho*.8);
    c=mix(c,k*mix(old,1.,.25)*fog,E(ed,w));
    for(int i=3;i>=0;i--) {
      float z=.11*(1.-float(i)/3.);
      vec2 v=(ro+d*((z-ro.z)/d.z)).xy;
      float tv=uT+v.x/V,W=max(w*.7,px*.8);
      float cover=tv<0.?0.:sound(tv,v.y+.98,W/V,W,i==0?5:2)*E(v.x-XW,W);
      float h2=exp(min(v.x-XW,0.)*2.6),mid=abs(v.y+.98);
      vec3 f=mix(uP3*vec3(.80,.56,.42)*old,uP3*1.7,h2);
      f*=i==0?1.08-.9*mid:.24;
      c=mix(c,f*fog,cover);
      if(i==0)c+=am*h2*.20*exp(-max(max(mid-.10,v.x-XW),0.)*9.);
    }
    vec2 g=vec2(abs(q.x-XW),max(abs(q.y+.62)-.76,0.));
    c+=(am+uP3*1.7)*E(length(vec2(max(g.x-.013,0.),g.y))-.001,w+.003)+am*.48*exp(-length(g)*6.5)*(.8+.5*uBeat);
  }
  c*=NEAR*smoothstep(17.,8.,t);
  for(int i=0;i<12;i++) {
    float f=float(i);
    vec3 a=vec3(mod(f*1.37-uT*.12,7.)-3.5,-1.6+3.9*hash1(f+2.),-1.+2.2*hash1(f*3.));
    vec2 r=pr(ro,d,a);
    float bl=.012+abs(r.y-R)/R*.045;
    c+=am*.05*E(r.x-bl,.006);
  }
  o=vec4(c,1.);
}
`,

  xmas: LIB3 + `
float tierR(float a,float y) {
  float k=y*1.72+.09*sin(a*5.)+.05*sin(a*11.+2.),f=fract(k),w=max(1.-y/4.2,0.);
  return (1.66*w+.03)*mix(1.10,.62,pow(f,.8))+.075*sin(a*15.+floor(k)*2.4)*(1.-f)*(.35+w);
}
float gift(vec3 p,vec3 c,vec3 b,float a) {
  p-=c;
  p.xz=rot(a)*p.xz;
  return box(p,b,.03);
}
const vec3 G0=vec3(1.45,.30,1.25),G1=vec3(-1.35,.22,1.45),G2=vec3(.55,.17,1.95);
vec2 map(vec3 p) {
  vec2 r=vec2((p.y-.16*n2(p.xz*.55+3.)-.02*n2(p.xz*5.))*.9,0.);
  float y=p.y-.42,l=length(p.xz),bd=max(l-2.1,abs(y-2.)-2.35);
  if(bd>.35) {
    if(bd<r.x)r=vec2(bd,1.);
  } else {
    float R=tierR(atan(p.z,p.x),y)+.12*(n2(p.xz*8.+p.y*vec2(5.,-7.))-.5)+.05*(n2(p.xz*21.+p.y*17.)-.5);
    float d=max(max((l-R)*.42,y-4.15),-y);
    if(d<r.x)r=vec2(d,1.);
  }
  float d=cyl(p-vec3(0,.2,0),.17,.45,.02);
  if(d<r.x)r=vec2(d,2.);
  if(l<2.9&&p.y<1.1) {
    d=gift(p,G0,vec3(.36,.32,.36),.5);
    if(d<r.x)r=vec2(d,3.);
    d=gift(p,G1,vec3(.30,.24,.38),-.4);
    if(d<r.x)r=vec2(d,4.);
    d=gift(p,G2,vec3(.24,.17,.24),.2);
    if(d<r.x)r=vec2(d,5.);
  }
  return r;
}
vec3 hue(float k) {
  return k<.34?uP2*1.1:k<.72?uP3:k<.88?mix(uP1,uP3,.35)*1.5:vec3(.55,.75,1.2);
}
float star5(vec2 p,float r) {
  float a=atan(p.x,p.y),s=2.*PI/5.;
  a=abs(mod(a+s*.5,s)-s*.5);
  vec2 q=length(p)*vec2(sin(a),cos(a));
  vec2 A=vec2(0.,r),B=.42*r*vec2(sin(s*.5),cos(s*.5)),e=B-A;
  return ((q.x-A.x)*-e.y-(q.y-A.y)*-e.x)/length(e);
}
float flakes(vec2 p,float n,float v,float bl,float sd) {
  p.x+=.10*sin(uT*.35+p.y*1.3+sd);
  p.y+=uT*v;
  vec2 q=p*n,i=floor(q);
  float h=hash(i+sd);
  vec2 c=.5+.32*vec2(sin(uT*.7*h+h*40.),cos(h*71.));
  float r=.03+.075*hash(i+sd+9.);
  return step(.72,h)*smoothstep(r+bl,max(r-bl,0.),length(fract(q)-c));
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),m=uT*.10+uShot*1.7;
  bool tall=uRes.y>uRes.x;
  vec3 ro,ta;
  float fov=.56;
  if(s<1.) {
    ro=vec3(8.2*sin(m*.8),2.5+.3*sin(m),8.2*cos(m*.8));
    ta=vec3(0.,2.25,0.);
  }    else if(s<2.) {
    float a=.35*sin(m)+.35;
    ro=vec3(4.3*sin(a),1.0,4.9*cos(a)+.9);
    ta=vec3(.05,2.28,0.);
    fov=.62;
  }    else {
    float a=-.5+m*.6;
    float h=2.9+.8*sin(uT*.13);
    ro=vec3(4.9*sin(a),h,4.9*cos(a));
    ta=vec3(.0,3.0,0.);
    fov=.55;
  }
  if(tall)ro=ta+(ro-ta)*(s<1.?1.06:1.18);
  ro.y=max(ro.y,.75);
  vec3 d=ray(p,ro,ta,fov);
  float beat=.75+.6*uBeat+.35*uBass;
  // night, far woods with snow on them, a few warm windows
  float az=atan(d.x,-d.z);
  vec3 c=mix(mix(uP1,uP0,.35)*.42,uP0*.45,smoothstep(-.05,.65,d.y))+vec3(.75,.85,1.)*.8*stars(vec2(az*1.6,d.y*1.6),
      24.)*smoothstep(.08,.35,d.y);
  for(int i=0;i<3;i++) {
    float f=float(i),n=9.+f*5.,x=az/(2.*PI)*floor(n*6.),k=floor(x);
    k=mod(k,floor(n*6.));
    float h=.10+.13*hash1(k+f*31.)-.028*f;
    float y=(d.y+.03+.012*f)/h;
    float w=.46*(1.-y)*(.60+.40*fract(y*4.));
    float tr=smoothstep(.06,-.03,abs(fract(x)-.5)-w)*step(y,1.);
    vec3 tc=mix(uP1*.26+uP0*.25,uP0*.30,f/2.);
    tc+=vec3(.55,.68,.9)*.10*smoothstep(.35,.0,fract(y*4.))*(1.-f*.3);
    c=mix(c,tc,tr);
  }
  for(int i=0;i<16;i++) {
    float f=float(i);
    vec2 k=vec2(f/16.*2.*PI-PI+.2*hash1(f),.012+.035*hash1(f+3.));
    float r=.018+.018*hash1(f*7.);
    vec2 e=vec2(az,d.y)-k;
    c+=mix(uP2,uP3,.65)*.40*smoothstep(r,r*.7,length(e))*(.45+.7*spec(uT-.05*f,f/18.));
  }
  vec2 h=march(ro,d,1.,24.);
  float dep=h.x>0.?h.x:40.;
  vec3 L=normalize(vec3(-.55,.8,.45)),moon=vec3(.50,.66,1.);
  // baubles, exact spheres
  float bt=dep;
  int bi=-1;
  for(int i=0;i<18;i++) {
    float f=float(i),y=.45+3.3*pow((f+.5)/18.,1.15),a=f*2.399+.4;
    vec3 o_=vec3(cos(a),0.,sin(a))*(tierR(a,y)+.02)+vec3(0.,y+.34,0.);
    float R=.135-.018*y;
    vec3 w=ro-o_;
    float b=dot(w,d),q=b*b-dot(w,w)+R*R;
    if(q>0.) {
      float t=-b-sqrt(q);
      if(t>0.&&t<bt) {
        bt=t;
        bi=i;
      }
    }
  }
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,h.y<1.5&&h.y>.5?.012:.004);
    float sh=shadow(q+n*.03,L,7.),df=max(dot(n,L),0.)*sh;
    vec3 warm=vec3(0.);
    for(int i=0;i<6;i++) {
      float f=float(i);
      warm+=mix(uP3,uP2,.35)*spec(uT-.05*f,.06+.15*f);
    }
    warm*=.20;
    if(h.y<.5) {
      float rr=length(q.xz);
      float ao=smoothstep(.2,2.2,rr);
      c=vec3(.62,.74,.95)*(.05+.17*df*moon+.03*n.y)*mix(.55,1.,ao);
      c+=vec3(.9,.85,.8)*warm*1.05*exp(-max(rr-1.1,0.)*.95);
      c+=vec3(.8,.9,1.)*step(.988,hash(floor(q.xz*46.)))*(.10+.5*uHigh)*exp(-rr*.25);
      c=mix(c,mix(uP1,uP0,.35)*.40,1.-exp(-pow(rr*.075,2.)));
    }      else if(h.y<1.5) {
      float y=q.y-.42,l=length(q.xz),a=atan(q.z,q.x);
      float in_=clamp((tierR(a,y)-l)/.35,0.,1.);
      float nd=n2(vec2(a*34.,y*26.+l*9.));
      vec3 g=mix(uP1*.30,mix(uP1,vec3(.10,.46,.22),.6)*1.1,nd);
      c=g*(.10+.75*df*moon+.12*max(n.y,0.))*mix(1.,.35,in_)+g*warm*3.0;
      float sn=smoothstep(.52,.80,n.y+.75*(n2(q.xz*4.2+q.y*3.)-.5))*smoothstep(.55,.05,in_);
      c=mix(c,vec3(.78,.87,1.)*(.10+.40*df*moon)+warm*.75,sn*.88);
    }      else if(h.y<2.5)c=vec3(.12,.06,.03)*(.2+df);
    else {
      vec3 gc=h.y<3.5?G0:h.y<4.5?G1:G2;
      float ga=h.y<3.5?.5:h.y<4.5?-.4:.2;
      vec3 u=q-gc;
      u.xz=rot(ga)*u.xz;
      vec3 k=h.y<3.5?uP2*.75:h.y<4.5?mix(uP1,vec3(.05,.40,.25),.5)*1.2:uP3*.8,rb=h.y<4.5?uP3:uP2;
      float w=min(abs(u.x),abs(u.z));
      k=mix(k,rb*1.05,smoothstep(.055,.045,w));
      c=k*(.10+.55*df)+k*warm*1.6+env(reflect(d,n))*.10;
      float tp=smoothstep(.55,.9,n.y);
      c=mix(c,vec3(.8,.88,1.)*(.12+.35*df)+warm*.6,tp*smoothstep(.42,.60,n2(q.xz*5.))*.8);
    }
  }
  if(bi>=0) {
    float f=float(bi),y=.45+3.3*pow((f+.5)/18.,1.15),a=f*2.399+.4;
    vec3 o_=vec3(cos(a),0.,sin(a))*(tierR(a,y)+.02)+vec3(0.,y+.34,0.),q=ro+d*bt,n=normalize(q-o_),R=reflect(d,n);
    vec3 k=mod(f,3.)<.5?uP2:mod(f,3.)<1.5?uP3:vec3(.75,.85,1.);
    float fr=pow(1.-max(dot(n,-d),0.),4.);
    c=k*(.07+.40*max(dot(n,L),0.))+k*env(R)*.9+vec3(1.)*fr*.18+k*.22*spec(uT,.1+f*.04);
    dep=bt;
  }
  // the string of lights
  for(int i=0;i<104;i++) {
    float f=float(i),k=(f+.5)/104.,y=.16+3.75*(1.-sqrt(1.-k*.985)),a=f*.47+y*1.1;
    vec3 b=vec3(cos(a),0.,sin(a))*(tierR(a,y)+.05)+vec3(0.,y+.42,0.);
    float t=dot(b-ro,d);
    if(t<.3)continue;
    float x=length(ro+d*t-b);
    if(x>.75)continue;
    float e=spec(uT-.02*mod(f,5.),.05+.80*k),on=.22+1.6*e*e+.25*step(.5,fract(f*.5+floor((uT-uGrid.y)/uGrid.x)*.5));
    float vis=smoothstep(-.10,.06,dep-t+.05);
    vec3 kc=hue(hash1(f*1.7));
    c+=kc*on*(vis*(2.6*smoothstep(.038,.020,x)+.42*exp(-x*17.))+(.25+.75*vis)*.050*exp(-x*5.5));
  }
  // the star
  {
    vec3 S=vec3(0.,4.78,0.);
    float t=dot(S-ro,d);
    vec3 f_=normalize(S-ro),r_=normalize(cross(f_,vec3(0,1,0))),u_=cross(r_,f_);
    vec3 w=ro+d*t-S;
    vec2 v=rot(.06*sin(uT*.8))*vec2(dot(w,r_),dot(w,u_));
    float sd=star5(v,.30),R=length(v);
    float an=atan(v.x,v.y),fc=.72+.28*sign(sin(an*5.));
    c=mix(c,mix(uP3,vec3(1.,.96,.85),.4)*(1.25+.9*beat)*fc,smoothstep(.010,-.010,sd));
    c+=mix(uP2,uP3,.8)*(.60*exp(-R*4.2)+.10*exp(-R*1.4))*beat+uP3*.28*beat*(exp(-abs(v.x)*42.-abs(v.y)*2.6)
        +exp(-abs(v.y)*42.-abs(v.x)*2.6));
  }
  vec3 sn=vec3(.85,.92,1.);
  c+=sn*(.42*flakes(p,9.,.16,.03,1.)+.40*flakes(p*1.02+3.,6.,.23,.05,5.)+.22*flakes(p+7.,3.6,.34,.07,
      11.)+.10*flakes(p+1.7,1.9,.52,.13,17.));
  o=vec4(c,1.);
}
`,

  rain: LIB + `
vec3 bokeh(vec2 p) {
  vec3 c=mix(uP0*.30,uP1*.28,smoothstep(.9,-.6,p.y));
  c+=uP2*.10*exp(-abs(p.y+.25)*4.);
  for(int i=0;i<34;i++) {
    float f=float(i),h=hash1(f*2.3+uShot),y=-.55+1.05*pow(hash1(f*5.1),1.6);
    float dr=(h>.62?uT*.05*(h>.8?1.:-1.):0.);
    vec2 q=vec2((fract(hash1(f*7.7)+dr)-.5)*2.6*asp().x,y);
    float r=mix(.05,.20,hash1(f*3.9));
    float d=length(p-q);
    float e=spec(uT-.02*f,fract(f*.137));
    vec3 k=h<.35?mix(uP2,uP3,.12):h<.72?uP3:mix(uP1*2.,uP3,.25);
    c+=k*(.06+.95*e*e)*(smoothstep(r,r*.9,d)*.75+.35*smoothstep(r*.16,0.,abs(d-r*.92)));
  }
  return c;
}
vec3 slide(vec2 p,float s,float t) {
  p*=s;
  vec2 g=vec2(1.,.32),q=p*g*vec2(2.2,1.);
  float col=floor(q.x);
  q.y+=t*(.22+.18*hash1(col))+hash1(col*3.1)*9.;
  vec2 id=floor(q),f=fract(q)-.5;
  float h=hash(id);
  float x=(h-.5)*.55+.07*sin(f.y*9.+h*30.);
  float y=-.32+.64*fract(h*7.3);
  vec2 d=(f-vec2(x,y))/vec2(2.2,.32);
  float r=.125*(.62+.38*h);
  float m=smoothstep(r,r*.55,length(d*vec2(1.,.85)));
  float tr=smoothstep(.035,.012,abs(f.x-x)/2.2)*step(y,f.y)*smoothstep(.5,y,f.y);
  return vec3(d*m*3.6+vec2((f.x-x)*tr*2.,0.),max(m,tr*.42))*step(.18,h);
}
void main() {
  vec2 p=scr();
  float t=uT*(1.+.4*uLevel);
  vec3 a=slide(p,1.15,t)+slide(p+4.3,1.9,t*1.2)+slide(p+9.1,3.0,t*1.4);
  vec2 q=rot(.55)*p*11.;
  vec2 id=floor(q),f=fract(q)-.5;
  float h=hash(id);
  vec2 cc=(vec2(hash(id+3.),h)-.5)*.6;
  float life=fract(h*9.+uT*.06);
  float m=smoothstep(.10+.16*h*(1.-life),.05,length((f-cc)*vec2(1.1,.95)))*(1.-life*life)*step(.35,h);
  a+=vec3((f-cc)*m*1.5,m*.85)*(1.-clamp(a.z,0.,1.));
  float fog=.30;
  vec3 c=bokeh(p-a.xy*.42);
  vec3 base=bokeh(p*1.02);
  c=mix(mix(base,uP1*.16+uP0*.1,fog),c*1.28,clamp(a.z,0.,1.));
  {
    float z=clamp(a.z,0.,1.);
    vec2 l=a.xy*2.6;
    vec3 in_=bokeh(vec2(p.x*.55-l.x*1.5,-.28-l.y*.85));
    float R=clamp(length(l),0.,1.);
    in_=in_*1.15+mix(uP1,uP3,.35)*.10*(1.-R);
    in_*=1.-.55*smoothstep(.55,1.,R)*smoothstep(-.2,.8,l.y);
    in_+=mix(uP2,uP3,.6)*.30*smoothstep(.25,.9,R)*smoothstep(.1,-.9,l.y)+uP3*.8*exp(-dot(l-vec2(-.28,.38),l-vec2(-.28,
        .38))*60.);
    c=mix(c,in_,smoothstep(.25,.7,z));
  }
  o=vec4(c,1.);
}
`,

  train: LIB + `
void main() {
  vec2 p=scr(),A=asp();
  float sw=.006*sin(uT*2.1)+.003*sin(uT*5.3);
  p.y+=sw;
  float v=uT*.55;
  // outside
  float hz=-.06;
  bool lake=p.y<hz;
  vec2 q=p;
  float dd=hz-p.y;
  if(lake) {
    q.y=2.*hz-p.y;
    q.x+=(n2(vec2(p.x*8.+v*2.,dd*60./(1.+dd*2.)))-.5)*.08*(dd*3.+.1);
  }
  vec3 c=mix(mix(uP2,uP1,.55)*.55,uP0*.7,smoothstep(-.05,.65,q.y));
  c+=uP3*.75*stars(q+vec2(v*.004,0.),30.)*smoothstep(.1,.5,q.y);
  vec2 m=q-vec2(.45*A.x,.46);
  c+=uP3*(1.35*smoothstep(.102,.096,length(m))*(.86+.14*n2(m*24.))+.34*exp(-length(m)*4.2));
  for(int i=0;i<3;i++) {
    float f=float(i),x=q.x*(1.+.12*f)+v*(.05+.09*f)+f*8.;
    float h=hz+.05+(.26-.07*f)*pow(1.-abs(2.*n2(vec2(x*.9,f*5.))-1.),1.4)+.03*n2(vec2(x*7.,f));
    if(q.y<h)c=mix(mix(uP1*.55,uP2*.35,.2),uP0*.42,f/2.);
  }
  for(int k=0;k<3;k++) {
    float f=float(k),s=26.-6.*f,x=q.x*s+v*s*(.16+.10*f);
    float id=floor(x);
    float hh=hash(vec2(id,f));
    vec2 w=vec2(fract(x)-.5,(q.y-hz-.012-.035*hh*f)*s);
    float e=spec(uT-.01*mod(id,20.),fract(id*.071));
    c+=mix(uP2,uP3,hh)*step(.42,hh)*exp(-dot(w,w)*24.)*(.45+2.2*e);
  }
  if(lake)c=c*.62+uP2*.05*exp(-dd*9.);
  float nx=q.x+v*1.55,id=floor(nx/2.6),fx=(fract(nx/2.6)-.5)*2.6;
  if(!lake||true) {
    float tr=smoothstep(.012,.004,abs(fx)-.012);
    c=mix(c,uP0*.16,tr);
    float wire=smoothstep(.007,.002,abs(p.y-(.52+.10*fx*fx)));
    c=mix(c,uP0*.20,wire*.8);
    vec2 l=vec2(fx-.10,p.y-.40);
    c+=uP3*(1.6*exp(-dot(l,l)*900.)+.32*exp(-length(l)*7.))*step(.35,hash1(id));
  }
  float bush=-.36+.12*n2(vec2(p.x*2.2+v*5.,3.))+.04*n2(vec2(p.x*13.+v*22.,5.));
  c=mix(c,uP0*.20,smoothstep(.02,-.02,p.y-bush));
  // rain on the pane and the lamp reflected in it
  vec2 g=vec2(p.x*9.+p.y*2.6+uT*.55,p.y*5.);
  vec2 gi=floor(g),gf=fract(g)-.5;
  float st=step(.80,hash(gi))*smoothstep(.035,.0,abs(gf.x+.12*gf.y))*smoothstep(.5,.1,abs(gf.y));
  c+=uP3*.13*st;
  c+=uP2*.13*exp(-length((p-vec2(-.72*A.x,.42))*vec2(1.,1.6))*3.)*(.8+.4*uBass)+uP3*.05*smoothstep(.04,.0,
      abs(p.x+p.y*.35+.36))*smoothstep(-.6,.5,p.y);
  // the carriage
  vec2 w=abs(p-vec2(0,.10))-vec2(A.x*.90,.66)+.13;
  float d=length(max(w,0.))+min(max(w.x,w.y),0.)-.13;
  float mul=abs(p.x+.18*A.x)-.026;
  d=max(d,-mul);
  vec3 wall=mix(uP0,vec3(.10,.06,.045),.55)*(.38+.22*smoothstep(-1.,1.,
      p.y))+uP2*.055*(1.+uBass)*exp(-length(p-vec2(-.9*A.x,.7))*1.2);
  wall+=uP3*.17*smoothstep(.022,.0,abs(d-.016))*(.35+.65*smoothstep(.4,-.7,p.y));
  c=mix(c,wall,smoothstep(-.002,.004,d));
  if(p.y<-.62) {
    float t=(-.62-p.y)*3.;
    c=mix(mix(vec3(.20,.10,.055),uP2*.30,.3)*(.55+.25*n2(p*vec2(3.,50.))),uP0*.2,smoothstep(.1,1.3,t));
    c+=uP3*.10*smoothstep(.02,.0,abs(p.y+.632));
    vec2 k=(p-vec2(.40*A.x,-.60))*vec2(1.,1.);
    c*=1.-.5*exp(-length((k+vec2(-.03,.07))*vec2(1.,3.4))*9.);
  }
  // a cup with steam
  vec2 k=p-vec2(.40*A.x,-.555);
  float cup=max(abs(k.x)-(.072+.018*k.y/.09),abs(k.y)-.088);
  float hd=abs(length((k-vec2(.092,.005))*vec2(1.,.9))-.040)-.010;
  hd=max(hd,.078-k.x);
  vec3 cc=mix(uP3*.62,uP2*.30,smoothstep(-.07,.08,k.x))*(.62+.25*smoothstep(-.09,.09,k.y));
  cc=mix(cc,uP2*.8,smoothstep(.006,.0,abs(k.y+.03)-.012));
  c=mix(c,cc,smoothstep(.004,-.002,min(cup,hd)));
  float sy=k.y-.09;
  if(sy>0.&&sy<.55) {
    float sx=k.x+.035*sin(sy*13.-uT*1.1)+.03*(fbm(vec2(sy*6.-uT*.5,2.))-.5)*4.*sy;
    c+=uP3*.15*exp(-abs(sx)*mix(48.,16.,sy*2.))*smoothstep(0.,.06,sy)*smoothstep(.55,.08,sy)*(.6+.8*uMid);
  }
  o=vec4(c,1.);
}
`,

  lantern: LIB + `
void main() {
  vec2 p=scr();
  float w=-.42;
  bool under=p.y<w;
  vec2 q=p;
  float d=w-p.y;
  if(under) {
    q.y=2.*w-p.y;
    q.x+=(n2(vec2(p.x*9.,d*60./(1.+d*3.)-uT*1.4))-.5)*.045*(d*2.4+.1);
    q.y+=(n2(vec2(p.x*4.,d*48.-uT*1.8))-.5)*.022;
  }
  vec3 c=mix(uP1*.34,uP0*.16,smoothstep(-.5,1.,q.y))+vec3(.8)*stars(q,28.)*smoothstep(-.1,.5,q.y);
  c+=uP2*.14*exp(-abs(q.y-w)*4.);
  float hill=w+.10+.13*n2(vec2(q.x*1.6+4.,1.))+.05*n2(vec2(q.x*6.,2.));
  if(q.y<hill) {
    c=uP0*.13+uP2*.02;
    vec2 v=vec2(q.x*52.,(q.y-w)*60.);
    if(q.y<w+.10)c+=uP3*1.1*step(.80,hash(floor(v)))*smoothstep(.45,.2,length(fract(v)-.5));
  }
  for(int i=0;i<42;i++) {
    float f=float(i),k=f/41.,h=hash1(f*4.7+uShot*.0),s=mix(.022,.125,k*k);
    float l=fract(h*3.3+uT*(.010+.020*k));
    vec2 ctr=vec2((hash1(f*2.9)-.5)*2.9*asp().x+.05*sin(uT*.5+f),w+.06+l*1.75);
    vec2 u=(q-ctr)/s;
    float hw=mix(.52,.78,smoothstep(-1.,.8,u.y))*(1.-.35*smoothstep(.65,1.1,u.y));
    float b=smoothstep(.06,-.03,abs(u.x)-hw)*smoothstep(1.06,.98,abs(u.y));
    float e=.32+1.0*spec(uT-.02*f,fract(f*.21))+.08*sin(uT*9.+f*7.);
    float fade=smoothstep(0.,.08,l)*smoothstep(1.,.75,l);
    vec3 body=mix(uP3*1.7,uP2*1.0,smoothstep(-1.,.9,u.y))*(1.-.34*pow(abs(u.x)/hw,3.));
    body*=.86+.14*smoothstep(.10,.16,abs(fract(u.x/hw*1.5+.25)-.5));
    body=mix(body,uP2*.28,smoothstep(.90,.95,abs(u.y)));
    c=mix(c,body*e*1.35,b*fade);
    c+=uP2*.26*e*exp(-length(u*vec2(1.,.8))*1.25)*fade;
  }
  if(under)c=c*.55+uP1*.02+uP3*.10*exp(-d*70.);
  o=vec4(c,1.);
}
`,

  pixel: LIB + `
int cat(int r,int fr) {
  int a[9]=int[9](0x2800,0x3801,0x7C02,0x5C02,0x7FFC,0x3FFC,0x1FFC,0x0000,0x0000);
  if(r==7)return fr==0?0x1414:fr==1?0x0A28:0x1818;
  if(r==8)return fr==0?0x2222:fr==1?0x0410:0x1008;
  return a[r];
}
void main() {
  float N=108.;
  vec2 g=floor(gl_FragCoord.xy/min(uRes.x,uRes.y)*N),S=floor(uRes/min(uRes.x,uRes.y)*N);
  float bay=mod(g.x+2.*mod(g.y,2.)+2.*mod(floor(g.x*.5)+floor(g.y*.5),2.),4.)/4.;
  float y=g.y/S.y;
  float k=floor(y*7.+bay);
  vec3 c=mix(mix(uP2*.55,uP1*.75,smoothstep(1.,4.,k)),uP0*.55,smoothstep(3.,7.,k));
  if(hash(g+vec2(0,3.))>.9955&&y>.45)c=mix(c,uP3,step(.3,fract(uT*.3+hash(g))));
  vec2 m=g-vec2(S.x*.74,S.y*.74);
  float ml=length(m);
  if(ml<12.) {
    c=uP3*(.95-.18*step(9.,length(m-vec2(-3.,3.))));
    if(length(m-vec2(3,2))<2.5||length(m-vec2(-4,-4))<1.8)c*=.75;
  }
  float n=24.,bw=floor(S.x/n)+1.,b=floor(g.x/bw),e=spec(uT,(b+.5)/n*.9);
  float bh=floor((.10+.52*e)*S.y/3.)*3.;
  float base=floor(S.y*.20);
  if(g.y<base+bh&&g.y>=base&&mod(g.x,bw)<bw-1.) {
    float q=(g.y-base)/(S.y*.6);
    c=mix(uP1*1.1,uP2,step(.24,q));
    c=mix(c,uP3,step(.52,q));
    if(mod(g.y-base,3.)<1.)c*=.45;
    c*=.62;
  }
  for(int i=0;i<2;i++) {
    float f=float(i),sx=floor(g.x+uT*(9.+14.*f)),h=floor(S.y*(.24-.07*f)+S.y*.10*(n2(vec2(floor(sx/2.)*.05,f*9.))));
    if(g.y<h) {
      c=mix(uP1*.42,uP0*.6,f);
      if(g.y>h-2.)c=mix(uP1*.8,uP2*.35,f);
    }
  }
  float gy=floor(S.y*.13);
  float sx=floor(g.x+uT*22.);
  if(g.y<gy) {
    c=uP0*.35;
    if(g.y>=gy-2.)c=uP2*.85;
    else if(hash(vec2(floor(sx/3.),floor(g.y/2.)))>.86)c=uP1*.6;
  }
  float bt=fract((uT)*2.);
  float jump=floor(9.*4.*bt*(1.-bt)*smoothstep(.25,.6,uLevel));
  vec2 q=g-vec2(floor(S.x*.22),gy+jump);
  q=floor(q/2.);
  int r=8-int(q.y);
  if(q.x>=0.&&q.x<16.&&q.y>=0.&&r>=0&&r<9) {
    int row=cat(r,jump>1.?2:int(mod(uT*5.,2.)));
    if(((row>>int(q.x))&1)==1) {
      c=mix(uP3,uP2,.12)*.95;
      if(r==2&&int(q.x)==13)c=uP0*.3;
    }
  }
  for(int i=0;i<5;i++) {
    float f=float(i),x=mod(S.x*1.2-mod(uT*22.+f*47.,S.x*1.4),S.x*1.4);
    vec2 v=abs(g-vec2(floor(x),gy+24.+floor(4.*sin(f*3.))));
    if(max(v.x,v.y)<1.5)c=mix(uP2,uP3,.5)*(.8+.6*uBeat);
  }
  o=vec4(c*1.15,1.);
}
`,

  jelly: LIB + `
vec3 jelly(vec2 p,float id,float pl) {
  float w=.5+.07*pl,y=p.y/(.46-.05*pl);
  vec2 q=vec2(p.x/w,y);
  float r=length(q),bell=smoothstep(1.02,.97,r)*smoothstep(-.24,-.12,y+.10*cos(q.x*9.)*.5);
  vec3 c=vec3(0.);
  float rim=pow(clamp(r,0.,1.),5.);
  float rib=pow(abs(cos(asin(clamp(q.x/max(sqrt(1.-min(y*y,.98)),.1),-1.,1.))*7.)),14.);
  c+=bell*(mix(uP1,uP2,.4)*.20+uP3*rim*.75+uP2*rib*.30*(1.-rim));
  c+=bell*uP3*.7*exp(-length(q-vec2(0,.12))*3.6)*(.5+pl);
  for(int i=0;i<9;i++) {
    float f=float(i),x0=(f/8.-.5)*1.7*w,yy=-p.y-.06;
    if(yy>0.) {
      float L=.8+.7*hash1(f+id*9.);
      float x=x0*(1.-.35*yy)+.07*sin(yy*7.-uT*2.2+f*1.7+id)*yy*1.6;
      float g=exp(-abs(p.x-x)*mix(120.,60.,yy));
      c+=mix(uP3,uP2,yy/L)*g*smoothstep(L,.0,yy)*(.45+.5*spec(uT-yy*.5,.1+f*.09));
    }
  }
  for(int i=0;i<3;i++) {
    float f=float(i)-1.,yy=-p.y-.02;
    if(yy>0.) {
      float x=f*.10+.09*sin(yy*5.-uT*1.6+f*2.)*yy;
      float th=.045*(1.-yy)*(.7+.3*sin(yy*26.-uT*3.));
      c+=uP2*.42*smoothstep(th,th*.2,abs(p.x-x))*smoothstep(1.,.1,yy);
    }
  }
  return c;
}
void main() {
  vec2 p=scr();
  vec3 c=mix(uP0*.35,uP1*.42,smoothstep(-1.2,1.1,p.y));
  float a=p.x*.8+p.y*.35;
  c+=uP1*.55*pow(fbm(vec2(a*3.+uT*.05,uT*.1)),3.)*smoothstep(-.7,1.,p.y);
  for(int i=0;i<6;i++) {
    float f=float(i),z=mix(2.6,.72,f/5.),h=hash1(f+3.);
    float sp=.05+.03*h;
    vec2 ctr=vec2((hash1(f*3.7+uShot)-.5)*2.6*asp().x*.72,mod(h*3.+uT*sp+.10*spec(uT,.1),3.2)-1.45);
    if(i==5)ctr=vec2(.12*sin(uT*.3),.22+.05*sin(uT*.7));
    float pl=spec(uT-f*.04,.05+f*.06);
    vec2 q=(p-ctr)*z;
    q=rot(.18*sin(uT*.4+f*2.))*q;
    if(abs(q.x)<1.&&q.y>-1.7&&q.y<.6)c+=jelly(q,f,pl)*mix(.22,1.15,f/5.);
  }
  for(int k=1;k<4;k++) {
    float s=float(k)*5.;
    vec2 q=p*s+vec2(uT*.15,-uT*.22*float(k));
    c+=uP3*.35*step(.955,hash(floor(q)))*smoothstep(.16,.0,length(fract(q)-.5));
  }
  o=vec4(c,1.);
}
`,

  aurora: LIB + `
float ridge(float x,float s,float a) {
  return a*(1.-abs(2.*n2(vec2(x*s,s))-1.))+a*.5*(1.-abs(2.*n2(vec2(x*s*2.3,s+4.))-1.))+a*.22*n2(vec2(x*s*7.,
      s+9.))+a*.10*n2(vec2(x*s*19.,3.));
}
vec3 scene(vec2 p) {
  vec3 c=mix(uP0*.55,uP0*.10,smoothstep(-.1,1.1,p.y))+vec3(.9)*(stars(p,26.)+.7*stars(p+3.,44.));
  for(int i=0;i<4;i++) {
    float f=float(i),x=p.x+.3*f+uT*.018*(f+1.);
    float base=.06+.17*f+.24*(fbm(vec2(x*1.1+f*5.,uT*.05+f))-.5)*2.;
    float e=spec(uT-abs(p.x)*.35-f*.12,.08+f*.2);
    float h=p.y-base;
    float ray=.35+.65*pow(n2(vec2(x*15.+f*31.,uT*.35)),1.6)+.35*n2(vec2(x*52.,uT*.6));
    float v=smoothstep(-.09,.09,h+.05*n2(vec2(x*24.,uT*.4)))*exp(-max(h,0.)*(4.6-2.5*e));
    c+=mix(uP2,uP1*1.6,clamp(h*1.8,0.,1.))*v*ray*(.18+1.15*e)*(.95-.14*f);
  }
  for(int i=0;i<3;i++) {
    float f=float(i),x=p.x+uT*.005*(f+1.)+f*7.3;
    float s=1.35+.5*f,A=.34-.09*f;
    float hh=0.,am=1.,fr=s;
    for(int k=0;k<5;k++) {
      hh+=am*(1.-abs(2.*n2(vec2(x*fr,f*5.+float(k)*3.))-1.));
      am*=.46;
      fr*=2.13;
    }
    float h=A*(hh-.95)-.09-.075*f,d=h-p.y;
    if(d>0.) {
      float g=fbm(vec2(x*7.+d*5.,d*9.-x*2.+f*4.)),g2=fbm(vec2(x*7.-d*6.,d*8.+x*2.+f*9.));
      float snow=smoothstep(.40,.58,g+.42-d*2.6)*smoothstep(.30,.62,g2+.22);
      vec3 m=mix(uP0*.32,mix(uP3,uP2,.42)*.20,snow);
      m=mix(m,uP2*.10+uP1*.08,.55*exp(-(p.y+.36)*7.)*(1.-.25*f));
      c=mix(m,uP1*.16+uP2*.03,(.24*(1.-f*.5)));
    }
  }
  return c;
}
void main() {
  vec2 p=scr();
  float w=-.40;
  vec3 c;
  if(p.y>w)c=scene(p);
  else {
    float d=w-p.y;
    vec2 q=vec2(p.x+(n2(vec2(p.x*7.,d*55./(1.+d*2.)-uT*1.2))-.5)*.07*(d*3.+.15),2.*w-p.y+(n2(vec2(p.x*3.,
        d*70.-uT*1.6))-.5)*.05*(d*3.));
    c=scene(q)*.62+uP1*.015;
    c+=uP3*.12*exp(-d*90.);
  }
  o=vec4(c,1.);
}
`,

  dunes: LIB + `
float H(vec2 p) {
  float a=n2(p*.16+vec2(3.,uShot)),b=n2(p*.42+7.);
  a=1.-abs(2.*a-1.);
  b=1.-abs(2.*b-1.);
  return a*a*2.5+b*.42*a;
}
float DISC=1.;
vec3 sky(vec3 d,vec3 s) {
  float y=max(d.y,0.);
  vec3 c=mix(mix(uP2,uP3,.35)*.85,uP1*.5,smoothstep(.0,.34,y));
  c=mix(c,uP0*.6,smoothstep(.2,.8,y));
  float a=acos(clamp(dot(d,s),-1.,1.));
  c+=DISC*uP3*2.2*smoothstep(.115+.012*uBass,.108+.012*uBass,a)+mix(uP2,uP3,.5)*.7*exp(-a*(5.-1.5*uBeat));
  return c;
}
void main() {
  vec2 p=scr();
  vec3 s=normalize(vec3(.62,.17,-1.));
  float z=-uT*.55;
  vec2 g=vec2(1.2*sin(uT*.07+uShot),z);
  vec3 ro=vec3(g.x,H(g)*.4+2.55,g.y),d=ray(p,ro,ro+vec3(.34+.10*sin(uT*.05),-.15,-1.),.62);
  float t=.3;
  bool hit=false;
  for(int i=0;i<110;i++) {
    vec3 q=ro+d*t;
    float h=q.y-H(q.xz);
    if(h<.002*t) {
      hit=true;
      break;
    }
    t+=h*.42;
    if(t>60.)break;
  }
  vec3 c=sky(d,s);
  if(hit) {
    vec3 q=ro+d*t;
    float e=.012+.004*t;
    vec3 n=normalize(vec3(H(q.xz-vec2(e,0))-H(q.xz+vec2(e,0)),2.*e,H(q.xz-vec2(0,e))-H(q.xz+vec2(0,e))));
    float rp=q.x*3.2+q.z*7.+2.*n2(q.xz*1.2);
    float ae=smoothstep(16.,2.,t);
    n=normalize(n+vec3(.4,0.,1.)*cos(rp*4.)*.10*ae);
    float df=max(dot(n,s),0.),sh=1.;
    for(int i=1;i<14;i++) {
      vec3 k=q+s*float(i)*.32;
      sh=min(sh,clamp((k.y-H(k.xz))*3.5+.5,0.,1.));
    }
    vec3 al=mix(uP2,uP3,.35);
    c=al*(uP1*.80+uP0*.5+uP2*.06)*(.35+1.05*max(dot(n,normalize(vec3(-.55,.6,.45))),0.)+.35*n.y*n.y)*mix(1.,
        .62+.55*(.5+.5*cos(rp*4.))+.35*(fbm(q.xz*1.7)-.5),ae)*mix(.62,1.,smoothstep(1.5,9.,
        t))+al*df*sh*3.4+uP1*.10*max(n.y,0.);
    float gl=step(.985,hash(floor(q.xz*48.)))*ae;
    c+=uP3*gl*uHigh*1.7*sh;
    float wv=exp(-abs(fract(length(q.xz-g)*.10-uT*.25)-.5)*24.)*spec(uT,.1);
    c+=uP3*wv*.16*smoothstep(26.,3.,t);
    DISC=0.;
    c=mix(c,sky(normalize(vec3(d.x,.02,d.z)),s)*.72,1.-exp(-t*.026));
  }
  o=vec4(c,1.);
}
`,

  ocean: LIB + `
float H(vec2 p,int n) {
  float a=.22*(.75+.7*uBass),h=0.,w=.55;
  vec2 d=vec2(.35,1.);
  for(int i=0;i<8;i++) {
    if(i>=n)break;
    float x=dot(normalize(d),p)*w+uT*(1.05+.12*float(i));
    h+=a*(exp(sin(x)-1.)*2.-.9);
    p+=normalize(d)*cos(x)*a*.35;
    a*=.60;
    w*=1.62;
    d=rot(1.35)*d;
  }
  return h;
}
float DISC=1.;
vec3 sky(vec3 d,vec3 s) {
  float y=max(d.y,0.);
  vec3 c=mix(mix(uP2,uP3,.25)*.9,uP1*.55,smoothstep(0.,.28,y));
  c=mix(c,uP0*.55,smoothstep(.15,.75,y));
  float a=acos(clamp(dot(d,s),-1.,1.));
  c+=DISC*uP3*3.*smoothstep(.10,.093,a)+uP2*.6*exp(-a*5.);
  float cl=smoothstep(.45,.85,fbm(vec2(d.x/(y+.12)*.9+uT*.02,1.6/(y+.12))));
  c=mix(c,mix(uP2,uP1,.55)*.75+uP3*.6*exp(-a*3.),cl*.55*smoothstep(.02,.12,y));
  return c;
}
void main() {
  vec2 p=scr();
  vec3 s=normalize(vec3(-.15,.09,-1.)),ro=vec3(0.,1.75+.12*sin(uT*.4),-uT*.45),d=ray(p,ro,
      ro+vec3(.15*sin(uT*.1+uShot),-.10,-1.),.68);
  vec3 c=sky(d,s);
  if(d.y<.12) {
    float t=max((ro.y-1.2)/max(-d.y,.02),.4);
    t=min(t,30.);
    bool hit=false;
    t=.5;
    for(int i=0;i<90;i++) {
      vec3 q=ro+d*t;
      float h=q.y-H(q.xz,4);
      if(h<.002*t) {
        hit=true;
        break;
      }
      t+=h*.55;
      if(t>55.)break;
    }
    if(hit) {
      vec3 q=ro+d*t;
      float e=.01+.004*t;
      float h0=H(q.xz,8);
      vec3 n=normalize(vec3(h0-H(q.xz+vec2(e,0),8),e,h0-H(q.xz+vec2(0,e),8)));
      n=normalize(mix(n,vec3(0,1,0),smoothstep(5.,45.,t)*.8));
      float f=.03+.97*pow(1.-max(dot(n,-d),0.),5.);
      vec3 r=reflect(d,n);
      r.y=abs(r.y);
      vec3 w=uP0*.32+uP1*.42*smoothstep(-.5,1.1,h0)+uP2*.10*max(h0,0.);
      c=mix(w,sky(r,s),f);
      c+=uP3*pow(max(dot(r,s),0.),160.)*3.;
      float fo=smoothstep(.50,.95,h0+.45*(fbm(q.xz*3.5)-.5));
      c=mix(c,mix(uP3,vec3(.9),.5)*.75,fo*.42*smoothstep(26.,3.,t));
      DISC=0.;
      c=mix(c,sky(normalize(vec3(d.x,.015,d.z)),s)*.85,1.-exp(-t*.026));
    }
  }
  o=vec4(c,1.);
}
`,

  ripple: LIB + `
vec2 drop(float k) {
  return vec2((hash1(k*1.9+uShot)-.5)*5.4,-1.2-hash1(k*3.3+7.)*5.2);
}
float H(vec2 p) {
  float h=.010*sin(p.x*3.1+uT*.7+1.7*sin(p.y*1.3))+.008*sin(p.y*4.3-uT*.6+p.x)+.010*(n2(p*2.2+uT*.16)-.5);
  float k0=floor((uT-uGrid.y)/uGrid.x);
  for(int i=0;i<13;i++) {
    float k=k0-float(i),a=uT-uGrid.y-k*uGrid.x;
    float big=mod(k,4.)<.5?1.:mod(k,4.)<2.5&&mod(k,2.)<.5?.7:.34;
    float r=length(p-drop(k)),w=a*.62;
    float env=exp(-pow((r-w*.78)/(.16+.17*a),2.))*exp(-a*.42)*smoothstep(0.,.10,a);
    h+=.050*big*(.45+.8*spec(uT-a,.1))*sin((r-w)*(15.-min(a,5.)*1.2))*env/(1.+.35*r);
  }
  return h;
}
vec3 sky(vec3 d) {
  float y=max(d.y,0.);
  vec3 c=mix(mix(uP2,uP1,.55)*.62,uP1*.42,smoothstep(0.,.30,y));
  c=mix(c,uP0*.50,smoothstep(.22,.85,y));
  vec3 M=normalize(vec3(.10,.40,-1.));
  float a=acos(clamp(dot(d,M),-1.,1.));
  c+=uP3*(1.9*smoothstep(.105,.095,a)+.50*exp(-a*5.));
  float cl=smoothstep(.45,.80,fbm(vec2(d.x/(y+.2)*1.4+uT*.012,2./(y+.2))));
  c=mix(c,mix(uP2,uP3,.25)*.34+uP3*.30*exp(-a*3.),cl*.5);
  float e=spec(uT,.08+.5*abs(d.x));
  float hi=.03+.055*n2(vec2(d.x*7.,2.))+.02*n2(vec2(d.x*28.,4.));
  if(d.y<hi)c=uP0*.20;
  return c;
}
void main() {
  vec2 p=scr();
  float a=.10*sin(uT*.06+uShot),s=mod(uShot,2.);
  vec3 ro=vec3(a*4.,s<1.?1.75:2.7,1.4-uT*.012),ta=ro+vec3(-a,s<1.?-.36:-.72,-1.);
  vec3 d=ray(p,ro,ta,.70);
  vec3 c=sky(d);
  if(d.y<-.004) {
    float t=-ro.y/d.y;
    vec2 q=(ro+d*t).xz;
    q+=d.xz*(H(q)/-d.y);
    float e=.006+.0022*t;
    float h=H(q);
    vec3 n=normalize(vec3(h-H(q+vec2(e,0)),e,h-H(q+vec2(0,e))));
    n=normalize(mix(n,vec3(0,1,0),smoothstep(5.,26.,t)*.85));
    float f=.05+.95*pow(1.-max(dot(n,-d),0.),4.);
    vec3 r=reflect(d,n);
    r.y=abs(r.y);
    vec3 deep=uP0*.20+uP1*.16*(.6+.8*fbm(q*.8+n.xz*2.));
    c=mix(deep,sky(r),clamp(f*1.25+.10,0.,1.));
    c+=uP3*2.2*pow(max(dot(r,normalize(vec3(.10,.40,-1.))),0.),420.);
    c+=mix(uP2,uP3,.5)*.55*pow(clamp(length(n.xz)*1.9,0.,1.),2.2)*(.5+uMid);
    for(int i=0;i<11;i++) {
      float g=float(i);
      vec2 z=vec2((hash1(g*3.1)-.5)*6.+.18*sin(uT*.11+g),-.6-hash1(g*5.7)*5.+.10*sin(uT*.09+g*2.));
      vec2 v=rot(g*2.+uT*.03)*(q-z);
      float R=.075+.045*hash1(g);
      v/=R;
      float pe=length(v*vec2(1.,1.45+.5*v.x));
      float m=smoothstep(1.,.90,pe);
      vec3 pc=mix(uP3,uP2,.35+.35*v.x)*(.50+.35*(1.-pe)+.10*sin(v.y*16.));
      c=mix(c*(1.-.35*smoothstep(1.7,.9,pe)),pc,m);
    }
    c=mix(c,sky(vec3(d.x,.012,d.z))*0.+mix(uP2,uP1,.6)*.36,1.-exp(-max(t-6.,0.)*.030));
    float kn=floor((uT-uGrid.y)/uGrid.x);
    for(int i=0;i<2;i++) {
      float k=kn-float(i),ag=uT-uGrid.y-k*uGrid.x;
      if(k<0.)continue;
      c+=uP3*.55*exp(-ag*5.)*exp(-pow(length(q-drop(k))*(9.-3.*min(ag*3.,1.)),2.));
    }
  }
  o=vec4(c,1.);
}
`,

  clouds: LIB + `
float top(vec2 p) {
  float a=n2(p*.24+uT*.010),s=.5,b=0.;
  vec2 q=p*.55+vec2(uT*.02,0.);
  for(int i=0;i<6;i++) {
    float n=1.-abs(2.*n2(q)-1.);
    b+=s*(1.-n*n);
    q=mat2(1.62,1.18,-1.18,1.62)*q+2.7;
    s*=.50;
  }
  return a*a*2.7+b*1.55-.42;
}
float DISC=1.;
vec3 sky(vec3 d,vec3 s) {
  float y=max(d.y,0.);
  vec3 c=mix(mix(uP2,uP3,.22)*.80,uP1*.62,smoothstep(0.,.26,y));
  c=mix(c,uP0*.75,smoothstep(.12,.75,y));
  float a=acos(clamp(dot(d,s),-1.,1.));
  c+=DISC*uP3*2.2*smoothstep(.090,.082,a)+mix(uP2,uP3,.45)*.46*exp(-a*4.2);
  return c+vec3(.8)*stars(vec2(atan(d.x,-d.z),d.y)*1.4,24.)*smoothstep(.25,.6,y);
}
void main() {
  vec2 p=scr();
  vec3 s=normalize(vec3(.28,.115,-1.)),ro=vec3(1.2*sin(uT*.04+uShot),4.45+.12*sin(uT*.13),-uT*.55),d=ray(p,ro,
      ro+vec3(.12*sin(uT*.05+uShot),-.17,-1.),.66);
  vec3 c=sky(d,s);
  float t=max((ro.y-3.75)/max(-d.y,.012),.6),A=0.;
  vec3 S=vec3(0.);
  DISC=0.;
  if(d.y<.05) {
    t=min(t,60.);
    for(int i=0;i<84;i++) {
      vec3 q=ro+d*t;
      float h=top(q.xz)-q.y;
      if(h>0.) {
        float a=clamp(h*3.2,0.,1.)*.62;
        float l=clamp(.40+1.9*(q.y-top(q.xz+s.xz*vec2(.55,.55))+.28),0.,1.);
        float e=spec(uT-t*.05,.10+.35*n2(q.xz*.5));
        vec3 k=mix(mix(uP1,uP0,.45)*.40,mix(uP3,uP2,.42)*1.05,l*l*l);
        k+=uP2*.75*pow(e,3.)*exp(-t*.06)*(1.-l);
        k=mix(k,sky(normalize(vec3(d.x,.03,d.z)),s)*.85,1.-exp(-t*.026));
        S+=k*a*(1.-A);
        A+=a*(1.-A);
        if(A>.97)break;
      }
      t+=clamp(-h*.40,.03+.012*t,1.6);
      if(t>75.)break;
    }
  }
  c=c*(1.-A)+S;
  // a small aircraft crossing, with a blinking light
  vec2 a=p-vec2(-1.1*asp().x+mod(uT*.028+uShot*.3,2.3)*asp().x,.44+.03*sin(uT*.1));
  float f=smoothstep(.0045,.002,abs(a.y)-.0012)*step(abs(a.x),.024);
  f=max(f,smoothstep(.0035,.0015,abs(a.y+a.x*.55-.002))*step(abs(a.x+.002),.012));
  f=max(f,smoothstep(.003,.001,abs(a.y-.006-(a.x+.02)*-.6))*step(abs(a.x+.021),.006));
  c=mix(c,uP0*.3,f);
  c+=uP2*2.2*exp(-dot(a,a)*26000.)*step(.8,fract(uT*.7));
  c+=uP3*.18*smoothstep(.0035,.0,abs(a.y))*smoothstep(-.7,-.03,a.x)*step(a.x,-.024);
  o=vec4(c,1.);
}
`,

  fire: LIB + `
void main() {
  vec2 p=scr();
  p.y+=.12;
  vec3 c=mix(uP0*.22,uP1*.16,smoothstep(1.,-.4,p.y))+vec3(.7)*stars(p,30.)*smoothstep(.1,.7,p.y);
  float glow=(.55+.6*uBass+.25*uBeat);
  for(int i=0;i<3;i++) {
    float f=float(i),x=p.x*(2.2+f*1.1)+f*9.,k=floor(x),h=.55+.6*hash1(k+f*13.);
    float yy=(p.y+.55+f*.02)/(h*(1.25-.25*f));
    float w=.42*(1.-yy)*(.62+.38*fract(yy*5.));
    float tr=step(abs(fract(x)-.5),w)*step(0.,yy)*step(yy,1.);
    vec3 tc=mix(uP1*.12,uP0*.10,f/2.)+uP2*.05*(f/2.)*glow*exp(-length(p)*1.3);
    c=mix(c,tc,tr);
  }
  float gy=-.52;
  if(p.y<gy) {
    float d=gy-p.y;
    c=uP0*.12+mix(uP2,uP3,.2)*glow*.38*exp(-length(vec2(p.x*.9,d*2.6))*2.1)*(.65+.6*fbm(p*vec2(9.,26.)));
  }
  c+=uP2*.15*glow*exp(-length(p-vec2(0,-.2))*2.4);
  for(int i=0;i<4;i++) {
    float f=float(i),a=(f-1.5)*.36;
    vec2 q=rot(a*1.25+.1)*(p-vec2(a*.30,-.55));
    float lg=smoothstep(.052,.042,abs(q.y))*smoothstep(.43,.42,abs(q.x));
    vec3 lc=mix(vec3(.05,.025,.015),vec3(.17,.08,.04),n2(q*vec2(14.,70.)))+uP2*1.6*pow(n2(q*vec2(18.,34.)+uT*.2),
        4.)*glow*smoothstep(.36,.0,abs(q.x));
    float cy=q.y/.05;
    lc*=(1.25-1.05*cy*cy)*(.75+.5*smoothstep(-.6,.6,cy));
    lc+=uP2*.35*glow*smoothstep(.2,1.,cy)*smoothstep(.40,.05,abs(q.x))*.6;
    float en=smoothstep(.37,.385,abs(q.x));
    lc=mix(lc,vec3(.23,.12,.06)*(.7+.3*sin(length(vec2(cy*1.,(abs(q.x)-.40)*26.))*16.)),en*.8);
    c*=1.-.6*smoothstep(.09,.045,abs(q.y+.012))*smoothstep(.47,.42,abs(q.x))*(1.-lg);
    c=mix(c,lc,lg);
  }
  float y=(p.y+.55);
  float hgt=.72+.62*uBass+.12*uBeat;
  if(y>-.05) {
    float n=fbm(vec2(p.x*3.1,y*2.1-uT*1.5))+.5*fbm(vec2(p.x*7.+4.,y*4.-uT*2.5));
    float w=.40*pow(max(1.-y/hgt,0.),.62)*smoothstep(-.06,.12,y);
    w=max(w,.004);
    float x=abs(p.x+(n-.72)*.42*y*1.5);
    float fl=smoothstep(hgt,hgt*.72,y+.10*(n-.7))*smoothstep(w,w*.10,x+(n-.72)*.20)*smoothstep(hgt*1.02,hgt*.70,
        y+(n-.7)*.5);
    float hot=smoothstep(w*.75,.0,x+(n-.72)*.16+y*.13);
    vec3 fc=mix(uP2*1.05,uP3*1.5,hot);
    c=mix(c,fc,fl*.92);
    c+=uP2*fl*.15;
  }
  for(int i=0;i<34;i++) {
    float f=float(i),h=hash1(f*1.7),l=fract(uT*(.20+.22*h)+h*7.);
    vec2 q=vec2((hash1(f+5.)-.5)*.5+.28*sin(l*6.+f)*l,-.45+l*1.65);
    float b=(1.-l)*spec(uT-l*.6,.5+.4*h);
    c+=mix(uP2,uP3,.5)*3.2*b*exp(-length((p-q)*vec2(1.,.62))*(150.));
  }
  o=vec4(c,1.);
}
`,

  flower: LIB + `
void main() {
  vec2 p=scr();
  p=rot(uT*.05+uShot)*p*(1.12-.05*uBeat);
  float R=length(p),a=atan(p.y,p.x);
  vec3 c=mix(uP0*.55,uP0*.14,smoothstep(.1,1.6,R))+uP1*.10*exp(-R*1.2);
  float open=.80+.26*uLevel;
  for(int i=0;i<13;i++) {
    float f=float(i),k=f/12.,e=spec(uT-(1.-k)*.35,.04+(1.-k)*.7);
    float len=mix(1.18,.13,pow(k,.82))*open*(.82+.32*e),n=floor(mix(17.,6.,k));
    float rt=f*2.399+uT*.03*(mod(f,2.)*2.-1.);
    float w=2.*PI/n,aa=a+rt,id=floor(aa/w),x=(fract(aa/w)-.5)*w;
    float L=len*(.92+.12*hash1(id+f*17.));
    float s=R/L;
    float half_=w*.66*pow(max(sin(PI*clamp(pow(s,.72),0.,1.)),0.),.62);
    float d=(half_-abs(x))*R;
    float in_=smoothstep(0.,.006,d)*step(s,1.);
    float sh=smoothstep(-.075,.012,d)*smoothstep(1.16,.94,s);
    c*=1.-.42*sh*(1.-in_);
    vec3 pc=mix(mix(uP1,uP2,smoothstep(0.,.85,s)),uP3,smoothstep(.62,1.05,s)*.75);
    float vein=.86+.14*cos(x/w*38.);
    float curl=.42+.75*smoothstep(.0,.85,s)-.35*smoothstep(.0,.55,abs(x)/w*1.5);
    pc*=curl*vein*(.62+.75*e)*(.72+.42*k);
    pc+=uP3*.25*smoothstep(.014,.0,d)*in_*s;
    c=mix(c,pc,in_);
  }
  for(int i=0;i<46;i++) {
    float f=float(i),r=.013*sqrt(f)*(1.15+.35*uBass),g=f*2.39996;
    float d=length(p-vec2(cos(g),sin(g))*r);
    c=mix(c,mix(uP3,uP2,f/46.)*(.7+.9*spec(uT,f/60.)),smoothstep(.0085,.0055,d));
  }
  for(int k=1;k<4;k++) {
    float s=float(k)*3.2;
    vec2 q=p*s+vec2(uT*.12,uT*.1*float(k));
    c+=uP3*.45*step(.965,hash(floor(q)))*smoothstep(.13,.0,length(fract(q)-.5))*(.3+uHigh);
  }
  o=vec4(c,1.);
}
`,

  galaxy: LIB + `
void main() {
  vec2 p=scr();
  float tl=mix(.42,.72,.5+.5*sin(uShot*1.3+.4));
  p=rot(-.35+uShot*.2)*p;
  vec2 q=vec2(p.x,p.y/tl)*1.05;
  float r=length(q)+1e-4,a=atan(q.y,q.x);
  vec3 c=uP0*.05+uP1*.05*fbm(p*1.6+3.)+vec3(.8)*(stars(p,22.)*.8+stars(p+9.,38.)*.5);
  float e=spec(uT-r*.9,.12),h=spec(uT-r*.9,.55);
  float sw=a*2.-log(r)*5.2+uT*.35;
  float tx=fbm(vec2(cos(a+log(r)*1.2),sin(a+log(r)*1.2))*1.9+log(r)*vec2(3.1,-2.3)-uT*.06+9.);
  float tx2=fbm(rot(uT*.05/(r+.3))*q*6.);
  float arm=pow(max(.5+.5*cos(sw+(tx-.5)*2.4),0.),2.2)*exp(-r*1.55)*smoothstep(.02,.30,r);
  float dust=smoothstep(.42,.72,tx2)*smoothstep(1.1,.2,abs(sin(sw*.5+.75))*1.2);
  vec3 ac=mix(uP3,mix(uP1*1.7,uP2,tx),smoothstep(.05,.75,r));
  c+=ac*arm*(.55+2.9*e)*(.5+tx2)*1.15;
  c*=1.-.55*dust*arm;
  for(int k=0;k<4;k++) {
    float s=14.+float(k)*13.;
    float w=uT*.10/(r+.25);
    vec2 v=rot(-w+float(k))*q*s;
    vec2 id=floor(v);
    float hh=hash(id+float(k)*17.);
    vec2 cc=vec2(hash(id+3.),hash(id+8.))*.7+.15;
    float st=step(.55,hh)*smoothstep(.13,.0,length(fract(v)-cc));
    c+=mix(uP3,uP2,step(.8,hh))*st*(arm*2.4+.05*exp(-r))*(.5+2.2*h);
  }
  c+=uP3*(1.0+.7*uBass)*exp(-r*(13.-2.*uBeat))+mix(uP2,uP3,.5)*.22*exp(-r*4.2);
  o=vec4(c,1.);
}
`,

  blackhole: LIB + `
void main() {
  vec2 p=scr();
  float a=uT*.05+uShot*1.1,el=.17+.10*sin(uT*.09+uShot);
  vec3 ro=vec3(sin(a)*cos(el),sin(el),cos(a)*cos(el))*10.5,d=ray(rot(.22)*p,ro,vec3(0),.62);
  vec3 x=ro,v=d,c=vec3(0.);
  float tr=1.;
  int cn=0;
  float rm=9.;
  vec3 hh=cross(x,v);
  float h2=dot(hh,hh);
  bool in_=false;
  for(int i=0;i<150;i++) {
    float r=length(x);
    rm=min(rm,r);
    if(r<1.) {
      in_=true;
      break;
    }
    if(r>14.&&dot(x,v)>0.)break;
    float dt=clamp(.10*r,.035,.6);
    vec3 px=x;
    v+=-1.5*h2*x/pow(r,5.)*dt;
    x+=v*dt;
    if(px.y*x.y<0.&&cn<2) {
      vec3 q=mix(px,x,px.y/(px.y-x.y));
      float R=length(q.xz);
      if(R>2.2&&R<7.2) {
        cn++;
        float an=atan(q.z,q.x);
        float sp=uT*2.6/pow(R,1.1);
        float n=fbm(vec2(R*3.4,0.)+vec2(cos(an+sp),sin(an+sp))*2.2);
        n=n*.7+.5*n2(vec2(R*13.,an*2.+sp*2.));
        float e=spec(uT-(R-2.2)*.16,.08+(R-2.2)*.09);
        float den=smoothstep(2.2,2.7,R)*smoothstep(7.2,3.6,R)*(.25+1.1*n)*smoothstep(1.62,1.95,rm);
        vec3 dir=normalize(vec3(-q.z,0.,q.x));
        float dop=pow(1.+.52*dot(dir,normalize(-v)),2.);
        vec3 k=mix(uP3*1.45,uP2*1.0,smoothstep(2.4,4.2,R));
        k=mix(k,uP1*.9,smoothstep(4.4,7.,R));
        c+=tr*k*den*dop*(.40+.95*e);
        tr*=1.-clamp(den*.72,0.,.92);
      }
    }
  }
  if(!in_) {
    vec3 n=normalize(v);
    vec2 u=vec2(atan(n.z,n.x)*2.2,n.y*3.);
    c+=tr*(vec3(.95)*(stars(u,17.)+.6*stars(u+4.,29.))+uP1*.22*pow(fbm(u*1.2),3.));
  }
  o=vec4(c,1.);
}
`,

  tunnel: LIB + `
void main() {
  vec2 p=scr();
  vec2 w=vec2(sin(uT*.41+uShot),cos(uT*.33))*.42;
  float r0=length(p);
  p-=w*.35*exp(-r0*1.6);
  p=rot(uT*.11)*p;
  float n=8.,a=atan(p.y,p.x),r=length(p);
  float s=2.*PI/n,ka=floor(a/s+.5)*s;
  float R=r*cos(a-ka)*1.02+1e-4;
  float z=.72/R,zz=z+uT*1.25;
  float side=(a-ka)/s+.5,seg=floor(a/s+.5);
  vec2 g=vec2(side*5.,zz*1.35);
  vec2 id=floor(g),f=fract(g);
  float band=hash(vec2(mod(seg+n,n)*5.+id.x,id.y));
  float e=spec(uT-z*.12,.03+.62*band);
  float aa=clamp(z*.05,.02,.4);
  float pn=smoothstep(.04,.04+aa,f.x)*smoothstep(.96,.96-aa,f.x)*smoothstep(.05,.05+aa,f.y)*smoothstep(.95,.95-aa,
      f.y);
  float h=hash(id+seg*13.);
  vec3 c=uP0*.10*pn*(.5+h);
  vec3 k=mix(uP1*1.5,uP2,smoothstep(.45,.8,e));
  k=mix(k,uP3,smoothstep(.85,1.05,e));
  c+=k*pn*pow(e,3.)*.85*(.25+.9*h);
  float ring=exp(-abs(fract(zz*.22)-.5)*46.)*1.;
  c+=uP3*ring*(.22+.6*uBeat);
  c+=uP2*.55*smoothstep(.030,.0,abs(abs(side-.5)-.5)*R*2.2)*(.35+.9*uBass);
  c*=exp(-z*.115)*mix(1.,.45,smoothstep(.3,1.2,R));
  c+=mix(uP2,uP3,.5)*(.4+.9*uBass)*exp(-R*7.);
  o=vec4(c,1.);
}
`,

  rhythm: LIB + `
uniform sampler2D uGame;
// The notes the song itself plays, one place for every tenth of a second: time, lane + 1, hold, strength.
bool note(float slot,out float tk,out float lane,out float hold) {
  vec4 n=slot<0.?vec4(0.):texelFetch(uGame,ivec2(min(slot,float(textureSize(uGame,0).x)-1.),0),0);
  tk=n.x;
  lane=n.y-1.;
  hold=n.z;
  return n.y>.5;
}
float slotOf(float t) {
  return floor(t/uDur*float(textureSize(uGame,0).x));
}
void main() {
  vec2 p=scr(),A=asp();
  float sway=.18*sin(uT*.23+uShot);
  vec3 ro=vec3(sway,1.75,0.),ta=vec3(sway*.3,-.10,-6.);
  if(A.y>A.x)ro.y=2.6;
  vec3 d=ray(rot(sway*.10)*p,ro,ta,A.y>A.x?.98:.72);
  float hz=d.y;
  vec3 c=mix(mix(uP1*.75,uP2*.25,.25)*exp(-max(hz,0.)*4.2),uP0*.35,smoothstep(0.,.5,hz));
  c+=vec3(.7)*stars(p+uT*.004,24.)*smoothstep(.08,.4,hz);
  // the gate at the far end: thin rings that open with the bass
  vec2 g=p-vec2(0.,A.y>A.x?.36:.27);
  float gr=length(g);
  for(int i=0;i<4;i++) {
    float f=float(i),r=.22+.15*f+.05*spec(uT-f*.09,.06+f*.1);
    float a=atan(g.y,g.x)+uT*(.08+.03*f)*(mod(f,2.)*2.-1.);
    float seg=smoothstep(.0,.03,abs(fract(a/(2.*PI)*(3.+f)+.5)-.5)-.05);
    c+=mix(uP2,uP3,f/3.)*smoothstep(.0045,.0012,abs(gr-r))*seg*(.9-.17*f)*step(-.02,hz);
    c+=uP2*.05*exp(-abs(gr-r)*34.)*step(-.02,hz);
  }
  c+=mix(uP2,uP3,.4)*.42*exp(-gr*6.)*(.6+.7*uBass);
  float SP=5.2,ZJ=2.7,W=.62;
  if(d.y<0.) {
    float t=ro.y/-d.y;
    vec3 q=ro+d*t;
    float z=-q.z,fog=exp(-z*.060);
    float x=q.x/W+3.,aa=clamp(z*.006,.006,.2);
    vec3 fl=mix(uP0*.30,uP1*.18,exp(-abs(q.x)*.35));
    float side=abs(q.x)-3.*W;
    if(side<0.) {
      fl=uP0*.32+uP1*.10*(.5+.5*cos((x-3.)*1.1));
      float ln=smoothstep(.022+aa,.004,abs(fract(x+.5)-.5));
      fl+=uP1*.55*ln;
      float lane=floor(x);
      float ts=uT+(z-ZJ)/SP,bk=(ts-uGrid.y)/(uGrid.x*4.),bl=abs(fract(bk+.5)-.5)*uGrid.x*4.*SP;
      fl+=uP3*.13*smoothstep(.05+aa*2.,.0,bl);
      float k0=slotOf(ts);
      for(int i=-12;i<2;i++) {
        float tk,L,H;
        if(!note(k0+float(i),tk,L,H))continue;
        float dz=(ts-tk)*SP,len=H*SP;
        float xx=abs(x-L-.5);
        if(H>0.&&dz>0.&&dz<len&&ts>uT) {
          float b=smoothstep(.34,.30,xx);
          fl=mix(fl,uP2*(.42+.25*uMid),b*.75);
          fl+=uP3*.55*smoothstep(.03,.0,abs(xx-.32));
        }
        if(tk>uT-.02) {
          float bx=max(xx-.40,abs(dz)-.23);
          vec3 nc=mod(L,2.)<.5?uP3:mix(uP2,uP3,.18);
          fl+=nc*.42*exp(-max(bx,0.)*7.);
          fl=mix(fl,nc*1.25,smoothstep(aa,-.01,bx));
          fl=mix(fl,vec3(1.35),smoothstep(aa,0.,abs(dz)-.035)*step(xx,.30));
        }
      }
      fl+=uP3*1.5*smoothstep(.030,.008,abs(z-ZJ))+uP2*.20*exp(-abs(z-ZJ)*4.);
    }      else {
      float b=floor(z*1.6-fract(uT*SP*1.6/8.)*0.),tb=uT+(z-ZJ)/SP;
      float e=spec(uT-abs(z-ZJ)*.04,fract(floor(z*1.6)*.067));
      float sx=side-.10;
      float bar=smoothstep(.05,.0,abs(fract(z*1.6)-.5)-.32)*step(0.,sx)*step(sx,.25+1.9*e);
      fl+=mix(uP1*1.2,uP2,smoothstep(.1,1.7,sx))*bar*.62;
      fl+=uP3*.9*smoothstep(.05,.0,abs(side-.03));
    }
    c=mix(c,fl,fog);
  }
  // a column of light on every hit
  float tj=(ZJ)/-d.z;
  vec3 q=ro+d*tj;
  if(d.z<0.) {
    float kn=slotOf(uT);
    for(int i=0;i<13;i++) {
      float k=kn-float(i),tk,L,H;
      if(!note(k,tk,L,H))continue;
      float a=uT-tk;
      if(a<0.||a>max(H+.3,1.2))continue;
      float s=exp(-min(a,H)*.6-max(a-H,0.)*(H>0.?9.:4.6));
      float X=(L+.5-3.)*W;
      vec3 nc=mod(L,2.)<.5?uP3:mix(uP2,uP3,.18);
      if(q.y>0.)c+=nc*s*(.62*exp(-abs(q.x-X)*9.)*exp(-q.y*2.1)+.28*smoothstep(W*.46,W*.38,abs(q.x-X))*exp(-q.y*2.6));
      vec2 r=vec2(q.x-X,q.y*1.0);
      c+=nc*1.1*smoothstep(.025,.0,abs(length(r)-a*1.5))*exp(-a*5.5);
      for(int j=0;j<7;j++) {
        float jf=float(j),an=.35+jf*.40;
        vec2 v=vec2(cos(an),sin(an))*(.6+.9*hash1(k+jf*3.))*(1.-exp(-a*3.2))-vec2(0.,a*a*.7);
        c+=nc*2.6*exp(-dot(r-v,r-v)*2600.)*exp(-a*3.);
      }
    }
  }
  o=vec4(c,1.);
}
`,

  record: COMMON + `
out vec4 o;
const float R0=1.02,R1=2.86;
// label edge and outer groove
float box(vec3 p,vec3 b,float r) {
  vec3 q=abs(p)-b+r;
  return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;
}
float cyl(vec3 p,float r,float h,float e) {
  vec2 d=vec2(length(p.xz)-r+e,abs(p.y)-h+e);
  return min(max(d.x,d.y),0.)+length(max(d,0.))-e;
}
float cap(vec3 p,vec3 a,vec3 b,float r) {
  vec3 q=p-a,s=b-a;
  return length(q-s*clamp(dot(q,s)/dot(s,s),0.,1.))-r;
}
float grooveR(float time) {
  return mix(R1,R0+.16,clamp(time/uDur,0.,1.));
}
const vec3 PIV=vec3(3.75,.62,-2.15);
vec3 needle() {
  // where the arm of fixed length meets the groove now
  float r=grooveR(uT),D=length(PIV.xz),A=4.05,a=(r*r-A*A+D*D)/(2.*D),h=sqrt(max(r*r-a*a,0.));
  vec2 u=PIV.xz/D;
  vec2 q=u*a+vec2(-u.y,u.x)*h;
  return vec3(q.x,.20,q.y);
}
float bars(vec3 p) {
  // the spectrum as posts round the platter
  float n=72.,a=atan(p.z,p.x),k=floor(a/(2.*PI)*n),am=(k+.5)/n*2.*PI;
  p.xz=rot(am)*p.xz;
  float b=abs(fract((k+.5)/n)*2.-1.),e=spec(uT-.02,b*.85+.03),h=.05+1.15*pow(e,1.6);
  return box(p-vec3(3.42,h-.25,0.),vec3(.045,h,.085),.03);
}
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+.42,0.);
  float d=box(p-vec3(.35,-.30,-.05),vec3(4.55,.14,3.85),.12);
  if(d<r.x)r=vec2(d,1.);
  d=cyl(p-vec3(0,-.06,0),3.08,.12,.03);
  if(d<r.x)r=vec2(d,2.);
  d=cyl(p-vec3(0,.10,0),2.98,.035,.02);
  if(d<r.x)r=vec2(d,3.);
  d=cyl(p-vec3(0,.2,0),.055,.12,.03);
  if(d<r.x)r=vec2(d,4.);
  d=bars(p)*.7;
  if(d<r.x)r=vec2(d,5.);
  vec3 N=needle(),H=N+vec3(0,.12,0),dir=normalize(PIV-H);
  d=cap(p,H+dir*.35,PIV,.052);
  d=min(d,cyl(p-PIV+vec3(0,.35,0),.30,.36,.05));
  d=min(d,cap(p,PIV,PIV+normalize(PIV-H)*.62,.055));
  d=min(d,cap(p,PIV+dir*.45,PIV+dir*.78,.19));
  if(d<r.x)r=vec2(d,4.);
  vec3 q=p-H-dir*.18;
  float an=atan(dir.z,dir.x);
  q.xz=rot(an)*q.xz;
  d=box(q,vec3(.26,.055,.105),.03);
  if(d<r.x)r=vec2(d,6.);
  d=cap(p,N-vec3(0,.05,0),H,.018);
  if(d<r.x)r=vec2(d,4.);
  return r;
}
vec3 nor(vec3 p) {
  vec2 e=vec2(.0015,0);
  return normalize(vec3(map(p+e.xyy).x-map(p-e.xyy).x,map(p+e.yxy).x-map(p-e.yxy).x,map(p+e.yyx).x-map(p-e.yyx).x));
}
float shadow(vec3 p,vec3 l) {
  float s=1.,t=.03;
  for(int i=0;i<22;i++) {
    float h=map(p+l*t).x;
    s=min(s,9.*h/t);
    t+=clamp(h,.04,.35);
    if(s<.01||t>7.)break;
  }
  return clamp(s,0.,1.);
}
vec3 env(vec3 d) {
  // two soft boxes in a dark studio
  vec3 c=uP0*(.10+.18*max(d.y,0.));
  vec3 a=normalize(vec3(-.6,.75,-.35)),b=normalize(vec3(.8,.35,.5));
  c+=uP3*1.5*smoothstep(.80,.93,dot(d,a));
  c+=uP2*1.2*smoothstep(.86,.96,dot(d,b));
  c+=uP1*.5*pow(max(1.-abs(d.y),0.),6.);
  return c;
}
vec3 label(vec2 q) {
  float r=length(q),a=atan(q.y,q.x);
  vec3 c=mix(uP2,uP3,smoothstep(-.7,.7,q.y));
  float w=.12*sin(a*3.+1.)+.08*sin(a*7.-2.);
  c=mix(c,uP1*1.1,smoothstep(.01,-.01,q.y+.1+w*r));
  c=mix(c,uP0,smoothstep(.012,0.,abs(r-.88))+smoothstep(.012,0.,abs(r-.42))*.8);
  return mix(c,vec3(.02),smoothstep(.075,.065,r));
}
void main() {
  vec2 p=(gl_FragCoord.xy*2.-uRes)/min(uRes.y,uRes.x*1.05);
  float a=.35*sin(uT*.11+uShot*1.7)+uShot*1.2+.5;
  float s=mod(uShot,3.);
  vec3 ro,ta;
  float fov;
  if(s<1.) {
    ro=vec3(7.6*sin(a),4.6+.5*sin(uT*.17),7.6*cos(a));
    ta=vec3(.35,-.1,0);
    fov=.52;
  }    else if(s<2.) {
    vec3 N=needle();
    vec2 w=normalize(N.xz),z=vec2(-w.y,w.x);
    z*=-sign(dot(z,PIV.xz-N.xz));
    vec2 g=N.xz-w*1.7+z*(1.45+.35*sin(uT*.12));
    ro=vec3(g.x,1.45+.12*sin(uT*.17),g.y);
    ta=N+vec3(w.x*.35,.12,w.y*.35);
    fov=.56;
  }    else {
    ro=vec3(.01+1.2*sin(uT*.1),9.4-.25*uCut*.2,1.6);
    ta=vec3(.3,0,0);
    fov=.47;
  }
  vec3 f=normalize(ta-ro),r=normalize(cross(f,vec3(0,1,0))),u=cross(r,f),d=normalize(f+fov*(p.x*r+p.y*u));
  float t=.5,m=-1.;
  for(int i=0;i<110;i++) {
    vec2 h=map(ro+d*t);
    if(h.x<.0012*t) {
      m=h.y;
      break;
    }
    t+=h.x*.92;
    if(t>32.)break;
  }
  vec3 c=env(d)*.15+uP0*.12;
  if(m>-.5) {
    vec3 q=ro+d*t,n=nor(q),L=normalize(vec3(-.6,1.1,-.35));
    float sh=shadow(q+n*.01,L),df=max(dot(n,L),0.)*sh;
    vec3 R=reflect(d,n);
    float fr=pow(1.-max(dot(n,-d),0.),4.);
    float ao=clamp(map(q+n*.18).x/.18,0.,1.);
    vec3 al=vec3(.03);
    if(m<.5) {
      al=mix(uP0,uP1,.25)*.5;
      c=al*(.12+.9*df)*ao;
      c+=uP2*.05*uBass*exp(-max(length(q.xz)-4.,0.)*.5);
    }      else if(m<1.5) {
      float g=.5+.5*sin(q.x*3.+sin(q.z*1.4+q.x*.7)*1.5+hash(floor(q.xz*vec2(4.,60.)))*.8);
      al=mix(vec3(.16,.075,.035),vec3(.30,.15,.07),g);
      c=al*(.16+1.1*df)*mix(.45,1.,ao)+env(R)*(.04+.25*fr);
    }      else if(m<2.5) {
      c=vec3(.25)*(.1+.5*df)+env(R)*.55;
    }      else if(m<3.5) {
      float rr=length(q.xz),sp=-uT*3.49,an=atan(q.z,q.x);
      vec2 lq=rot(-sp)*q.xz;
      if(rr<R0-.02&&n.y>.8) {
        c=label(lq/R0)*(.22+1.0*df)+env(R)*.05;
      }        else {
        float time=(R1-rr)/(R1-R0-.16)*uDur,e=spec(time,.12)*.6+spec(time,.45)*.5;
        float ins=step(R0+.14,rr)*step(rr,R1);
        float w=.5+.5*sin(rr*310.+sin(an-sp)*1.2);
        float px=fwidth(rr)*310.;
        w=mix(w,.5,smoothstep(1.5,4.,px));
        vec3 tg=normalize(vec3(-q.z,0,q.x)),H1=normalize(L-d),H2=normalize(normalize(vec3(.8,.35,.5))-d);
        float k1=pow(max(1.-pow(dot(tg,H1),2.),0.),70.),k2=pow(max(1.-pow(dot(tg,H2),2.),0.),90.);
        c=vec3(.010)+env(R)*(.05+.5*fr);
        c+=(uP3*k1*.75*mix(.35,1.,sh)+uP2*k2*.6)*mix(.22,.35+1.1*e,ins)*(.55+.7*w);
        float ply=smoothstep(.03,0.,abs(rr-grooveR(uT)));
        c+=uP2*ply*(.35+1.4*uBeat);
        c+=uP2*.05*step(rr,R1)*step(grooveR(uT),rr)*e;
      }
    }      else if(m<4.5) {
      c=vec3(.45)*(.06+.4*df)+env(R)*.85;
    }      else if(m<5.5) {
      float hh=clamp((q.y+.1)/1.7,0.,1.);
      c=mix(uP2,uP3,hh)*(.18+.35*df+2.1*pow(hh,1.2)+.35*uBeat)+env(R)*.12;
    }      else {
      c=uP2*(.18+.9*df)+env(R)*.25;
    }
    c=mix(c,uP0*.14,1.-exp(-pow(max(t-6.,0.)*.055,2.)));
  }
  o=vec4(c,1.);
}
`,

  cassette: LIB3 + `
float reel(vec3 p,float s,out float pk) {
  float pr=clamp(uT/uDur,0.,1.);
  float A=mix(1.02,.50,pr),B=mix(.50,1.02,pr);
  pk=s<0.?A:B;
  vec3 q=p-vec3(s*.98,.10,.06);
  q.xy=rot(-uT*1.9/pk*.6)*q.xy;
  float d=cylz(q,.36,.10,.02);
  d=max(d,-cylz(q,.25,.3,.01));
  float a=atan(q.y,q.x),k=floor(a/(PI/3.)+.5)*PI/3.;
  vec2 u=rot(k)*q.xy;
  return min(d,box(vec3(u,q.z)-vec3(.235,0,0),vec3(.055,.035,.09),.01));
}
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+1.62,0.);
  float body=box(p,vec3(2.35,1.48,.22),.10);
  float win=box(p-vec3(0,.10,.2),vec3(1.62,.47,.2),.12);
  float b=max(body,-win);
  b=max(b,-cylz(p-vec3(-.98,.10,0),.38,1.,.01));
  b=max(b,-cylz(p-vec3(.98,.10,0),.38,1.,.01));
  float tz=box(p-vec3(0,-1.22,.24),vec3(1.45+.0*p.y,.24,.05),.04);
  b=min(b,tz);
  if(b<r.x)r=vec2(b,1.);
  for(int i=0;i<4;i++) {
    vec2 s=vec2(i%2==0?-1.:1.,i<2?-1.:1.);
    float d=cylz(p-vec3(s*vec2(2.14,1.27),.22),.075,.025,.01);
    if(d<r.x)r=vec2(d,4.);
  }
  float k1,k2;
  float a=reel(p,-1.,k1),c=reel(p,1.,k2);
  float h=min(a,c);
  if(h<r.x)r=vec2(h,3.);
  float t=min(max(cylz(p-vec3(-.98,.10,-.02),k1,.05,.01),box(p-vec3(0,.10,0),vec3(1.6,.46,.2),.1)),
      max(cylz(p-vec3(.98,.10,-.02),k2,.05,.01),box(p-vec3(0,.10,0),vec3(1.6,.46,.2),.1)));
  if(t<r.x)r=vec2(t,2.);
  return r;
}
void main() {
  vec2 p=scr();
  float a=.42*sin(uT*.16+uShot*2.1)+.18,s=mod(uShot,3.);
  vec3 ro=s<1.?vec3(6.4*sin(a),1.5,6.6*cos(a)):s<2.?vec3(-2.2+.8*sin(uT*.2),.9,3.4):vec3(2.4*sin(a),3.6,5.6),
      ta=s>=1.&&s<2.?vec3(-.3,.1,0):vec3(0,-.12,0);
  ro*=uRes.y>uRes.x?1.25:.84;
  vec3 d=ray(p,ro,ta,.50);
  vec2 h=march(ro,d,1.,24.);
  vec3 c=mix(uP1*.42+uP2*.05,uP0*.25,smoothstep(0.,1.5,length(p-vec2(0,.3))));
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,.0015),L=normalize(vec3(-.55,.95,.75));
    float df=max(dot(n,L),0.)*shadow(q+n*.01,L,9.),fr=pow(1.-max(dot(n,-d),0.),4.);
    vec3 R=reflect(d,n);
    if(h.y<.5) {
      float gr=exp(-length(q.xz)*.24);
      c=mix(uP0,uP1,.6)*(.16+1.0*df)*gr+uP2*.10*uBass*exp(-length(q.xz-vec2(0,1.))*.7);
      c+=uP0*.10;
    }      else if(h.y<1.5) {
      vec3 al=mix(uP0,vec3(.05),.5)*1.2;
      if(q.z>.2&&n.z>.8) {
        vec2 u=q.xy;
        float lb=smoothstep(.02,-.02,box(vec3(u-vec2(0,.24),0.),vec3(2.02,1.02,1.),.10));
        lb*=step(-.86,u.y);
        if(lb>0.) {
          al=uP3*.92;
          float st=(u.y+.86)/.62;
          if(u.y<-.42)al=mix(uP2,uP1,clamp(floor(st*4.4)/3.,0.,1.));
          if(u.y>.72) {
            float b=floor((u.x+1.9)/.095),e=spec(uT,(b+.5)/40.);
            float on=step(fract((u.x+1.9)/.095),.68)*step(abs(u.x),1.89)*step(.80,u.y)*step(u.y,.82+.34*e);
            al=mix(al,uP2*.9,on);
            al=mix(al,uP0*.8,smoothstep(.008,.004,abs(u.y-.795))*step(abs(u.x),1.89));
          }
        }
      }
      c=al*(.13+1.15*df)+env(R)*(.05+.35*fr);
    }      else if(h.y<2.5) {
      vec2 u=q.xy-vec2(q.x<0.?-.98:.98,.10);
      float g=.5+.5*sin(length(u)*240.);
      c=vec3(.045,.028,.02)*(.4+1.3*df)*(.7+.5*g)+env(R)*.10;
    }      else if(h.y<3.5)c=uP3*(.16+1.05*df)+env(R)*.1;
    else c=vec3(.35)*(.1+.6*df)+env(R)*.7;
    float gl=step(abs(q.x),1.6)*step(abs(q.y-.10),.46);
    if(q.z>-.3&&q.z<.24&&gl>.5&&h.y>1.5)c+=uP3*.07*smoothstep(.12,.0,abs(fract((q.x+q.y*.6)*.35+.1)-.5)-.10);
  }
  o=vec4(c,1.);
}
`,

  piano: LIB3 + `
float key(float k) {
  return pow(spec(uT,(k+14.5)/29.*.86),2.4);
}
bool blk(float k) {
  float m=mod(k+21.,7.);
  return m<.5||(m>.5&&m<1.5)||(m>2.5&&m<5.5);
}
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+.62,0.);
  float k=clamp(floor(p.x/.5),-14.,13.);
  for(int i=-1;i<2;i++) {
    float j=clamp(k+float(i),-14.,13.);
    float d=box(p-vec3((j+.5)*.5,-.16*key(j),0.),vec3(.236,.20,1.55),.045);
    if(d<r.x)r=vec2(d,1.);
  }
  float b=floor(p.x/.5+.5);
  for(int i=-1;i<2;i++) {
    float j=clamp(b+float(i),-13.,13.);
    if(blk(j-1.)) {
      float d=box(p-vec3(j*.5,.30-.13*key(j-.5),-.52),vec3(.125,.16,1.02),.05);
      if(d<r.x)r=vec2(d,2.);
    }
  }
  float c=box(p-vec3(0,.35,-1.95),vec3(7.5,.75,.32),.06);
  if(c<r.x)r=vec2(c,3.);
  c=min(box(p-vec3(7.35,0.,0.),vec3(.3,.42,1.9),.06),box(p-vec3(-7.35,0.,0.),vec3(.3,.42,1.9),.06));
  if(c<r.x)r=vec2(c,3.);
  return r;
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),m=uT*.12;
  vec3 ro=s<1.?vec3(3.6*sin(m+uShot),3.1,5.4):s<2.?vec3(-5.2+1.2*sin(m),1.25,3.0):vec3(1.5*sin(m),6.4,3.2),
      ta=s<1.?vec3(.8*sin(m),.35,-.9):s<2.?vec3(1.,.15,-.8):vec3(0,0,-.6);
  vec3 d=ray(p,ro,ta,.60);
  vec2 h=march(ro,d,.6,26.);
  vec3 c=uP0*.10;
  float tz=(-2.0-ro.z)/d.z;
  vec3 w=ro+d*tz;
  if(tz>0.&&abs(w.x)<7.&&w.y>1.05) {
    float k=floor(w.x/.5),y=w.y-1.05;
    float e=pow(spec(uT-y*.34,(k+14.5)/29.*.86),2.6);
    float f=abs(fract(w.x/.5)-.5);
    c+=mix(uP2,uP3,e)*e*2.0*smoothstep(.40,.30,f)*exp(-y*.42);
    c+=uP1*.05*exp(-y*.6);
  }
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,.0015),L=normalize(vec3(-.5,1.05,.35));
    float df=max(dot(n,L),0.)*shadow(q+n*.012,L,8.),fr=pow(1.-max(dot(n,-d),0.),5.);
    vec3 R=reflect(d,n);
    float k=clamp(floor(q.x/.5),-14.,13.),e=key(k);
    if(h.y<.5)c=uP0*(.05+.2*df);
    else if(h.y<1.5) {
      c=mix(vec3(.86,.83,.78),uP3,.25)*(.10+.72*df)+env(R)*(.05+.5*fr);
      c+=mix(uP2,uP3,.35)*e*(1.35*smoothstep(1.7,-1.6,q.z)+.15);
    }      else if(h.y<2.5) {
      float j=floor(q.x/.5+.5);
      c=vec3(.012)+env(R)*(.10+.6*fr)+vec3(.03)*df+uP2*key(j-.5)*.8*smoothstep(.5,-1.5,q.z);
    }      else {
      c=vec3(.010)+env(R)*(.13+.7*fr);
      float x=clamp(floor(q.x/.5),-14.,13.);
      c+=uP2*key(x)*.5*smoothstep(.9,.0,q.y)*step(-1.7,q.z);
    }
    c*=exp(-max(h.x-6.,0.)*.06);
  }
  o=vec4(c,1.);
}
`,

  synth: LIB3 + `
float kv(float i,float r) {
  return .12+.80*spec(uT,.04+.105*i+.05*r);
}
float pr(float k) {
  return pow(spec(uT,(k+10.5)/21.*.86),2.4);
}
bool blk(float k) {
  float m=mod(k+21.,7.);
  return m<.5||(m>.5&&m<1.5)||(m>2.5&&m<5.5);
}
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+.62,0.);
  float b=box(p-vec3(0,-.14,0),vec3(5.0,.34,2.75),.10);
  b=max(b,-box(p-vec3(0,.25,1.75),vec3(4.86,.42,1.2),.05));
  if(b<r.x)r=vec2(b,1.);
  float w=box(vec3(abs(p.x)-5.17,p.y+.10,p.z),vec3(.17,.50,2.86),.09);
  if(w<r.x)r=vec2(w,2.);
  float i=clamp(floor((p.x+4.65)/.86+.5),0.,7.),row=clamp(floor((p.z+1.98)/.92+.5),0.,1.);
  vec3 q=p-vec3(-4.65+.86*i+.0,.34,-1.98+.92*row);
  float a=atan(q.z,q.x);
  float k=cyl(q,.235-.05*smoothstep(-.1,.2,q.y)+.006*cos(a*24.),.17,.035);
  if(k*.85<r.x)r=vec2(k*.85,3.);
  float s=clamp(floor((p.x+4.58)/.611+.5),0.,15.);
  k=box(p-vec3(-4.58+.611*s,.215,.12),vec3(.235,.075,.15),.045);
  if(k<r.x)r=vec2(k,4.);
  k=clamp(floor(p.x/.462),-10.,9.);
  for(int j=-1;j<2;j++) {
    float n=clamp(k+float(j),-10.,9.);
    float d=box(p-vec3((n+.5)*.462+.0,-.02-.09*pr(n),1.78),vec3(.216,.13,1.02),.035);
    if(d<r.x)r=vec2(d,5.);
  }
  k=floor(p.x/.462+.5);
  for(int j=-1;j<2;j++) {
    float n=clamp(k+float(j),-9.,9.);
    if(blk(n-1.)) {
      float d=box(p-vec3(n*.462,.17-.07*pr(n-.5),1.40),vec3(.115,.11,.64),.035);
      if(d<r.x)r=vec2(d,6.);
    }
  }
  return r;
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),m=uT*.11+uShot;
  vec3 ro=s<1.?vec3(2.6*sin(m),4.6,6.1):s<2.?vec3(-4.9+.9*sin(m),1.55,2.5):vec3(3.0+1.1*sin(m),2.5,2.9),
      ta=s<1.?vec3(.35*sin(m),0.,-.05):s<2.?vec3(-1.4,.1,-1.):vec3(1.9,.1,-1.1);
  if(uRes.y>uRes.x)ro=ta+(ro-ta)*1.35;
  vec3 d=ray(p,ro,ta,.60);
  vec2 h=march(ro,d,.5,24.);
  vec3 c=uP0*.14+uP1*.10*exp(-length(p-vec2(-.6,.9))*1.4);
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,.0012),L=normalize(vec3(-.55,1.,-.35));
    float df=max(dot(n,L),0.)*shadow(q+n*.01,L,10.),fr=pow(1.-max(dot(n,-d),0.),4.);
    vec3 R=reflect(d,n);
    float beat=floor((uT-uGrid.y)/(uGrid.x*.25)),st=mod(beat,16.),age=fract((uT-uGrid.y)/(uGrid.x*.25));
    if(h.y<.5)c=mix(vec3(.13,.07,.04),uP2*.3,.2)*(.12+.75*df)*(.8+.3*n2(q.xz*vec2(2.,40.)))*exp(-length(q.xz)*.10);
    else if(h.y<1.5) {
      c=mix(uP0,vec3(.055),.45)*(.22+.9*df)*(.94+.1*n2(q.xz*vec2(160.,6.)))+env(R)*(.045+.3*fr);
      if(q.z<.42&&n.y>.7) {
        float i=clamp(floor((q.x+4.65)/.86+.5),0.,7.),row=clamp(floor((q.z+1.98)/.92+.5),0.,1.);
        vec2 u=q.xz-vec2(-4.65+.86*i,-1.98+.92*row);
        float rr=length(u),an=atan(u.x,-u.y),v=kv(i,row);
        float t=(an+2.35)/4.7;
        float dt=smoothstep(.016,.010,length(vec2((fract(t*11.)-.5)*4.7/11.*.33,rr-.33)))*step(0.,t)*step(t,1.);
        float on=step(floor(t*11.)/11.,v);
        c+=dt*mix(uP3*.05,mix(uP2,uP3,.25)*1.7,on);
        c+=uP3*.30*smoothstep(.012,.004,abs(u.y-.40))*step(abs(u.x),.10);
        vec2 z=q.xz-vec2(3.42,-1.50);
        float sc=box(vec3(z,0.),vec3(1.30,.72,1.),.07);
        if(sc<0.) {
          vec3 k=uP0*.10+uP1*.10;
          vec2 g=abs(fract(z*4.)-.5);
          k+=uP1*.16*smoothstep(.47,.5,max(g.x,g.y));
          float X=(z.x+1.3)/2.6;
          float y=0.;
          for(int j=0;j<5;j++) {
            float f=float(j);
            y+=spec(uT-abs(X-.5)*.3,.05+f*.15)*sin(X*6.283*(f*1.6+1.)+uT*(.8+.3*f))*.17;
          }
          y*=sin(X*PI);
          float dy=abs(-z.y-y);
          k+=mix(uP2,uP3,.35)*(1.5*smoothstep(.030,.008,dy)+.35*exp(-dy*10.));
          float bn=floor(X*26.);
          k+=uP2*.38*step(fract(X*26.),.62)*step(-z.y,-.66+.42*spec(uT,bn/28.));
          c=k*smoothstep(0.,-.02,sc)*1.1+env(R)*.05;
        } else c+=uP3*.05*smoothstep(.05,.0,sc);
        c+=mix(uP2,uP3,.2)*.35*exp(-length(q.xz-vec2(-4.58+.611*st,.12))*4.)*exp(-age*1.2);
      }
    }      else if(h.y<2.5) {
      float g=fbm(vec2(q.z*2.2+q.y*9.,q.y*30.+2.5*n2(q.zy*vec2(1.4,5.))));
      c=mix(vec3(.17,.065,.025),vec3(.36,.16,.065),g)*(.15+1.0*df)+env(R)*(.05+.4*fr);
    }      else if(h.y<3.5) {
      float i=clamp(floor((q.x+4.65)/.86+.5),0.,7.),row=clamp(floor((q.z+1.98)/.92+.5),0.,1.);
      vec2 u=q.xz-vec2(-4.65+.86*i,-1.98+.92*row);
      float an=(kv(i,row)-.5)*4.7;
      vec2 v=rot(an)*vec2(u.x,-u.y);
      v=vec2(dot(vec2(u.x,-u.y),vec2(cos(an),-sin(an))),dot(vec2(u.x,-u.y),vec2(sin(an),cos(an))));
      bool top=n.y>.8;
      c=vec3(.028)*(.4+1.6*df)+env(R)*(top?.10:.20)+env(R)*.6*fr;
      if(top) {
        float ra=length(u);
        c+=vec3(.16)*(.3+df)*(.6+.4*abs(sin(atan(u.y,u.x)*2.+.6)))*step(ra,.16);
        c=mix(c,uP3*1.5,smoothstep(.020,.012,abs(v.x))*step(.03,v.y)*step(v.y,.17));
      }
    }      else if(h.y<4.5) {
      float i=clamp(floor((q.x+4.58)/.611+.5),0.,15.);
      float on=step(hash1(i*3.7+2.),.52);
      float hit=(i==st?exp(-age*1.3):0.);
      vec3 k=mod(floor(i/4.),2.)<.5?mix(uP2,uP3,.15):mix(uP3,uP2,.25);
      c=mix(uP3,vec3(.6),.5)*(.03+.13*df)+k*(.26*on+1.35*hit)+env(R)*(.05+.3*fr);
    }      else if(h.y<5.5) {
      float k=clamp(floor(q.x/.462),-10.,9.);
      c=mix(vec3(.84,.81,.76),uP3,.22)*(.09+.66*df)+env(R)*(.05+.45*fr)+mix(uP2,uP3,.3)*.55*pr(k)*smoothstep(2.9,.7,
          q.z);
    }      else c=vec3(.012)+vec3(.03)*df+env(R)*(.09+.5*fr);
    c*=exp(-max(h.x-7.,0.)*.05);
  }
  o=vec4(c,1.);
}
`,

  radio: LIB3 + `
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+1.42,0.);
  float b=box(p,vec3(2.55,1.28,.72),.24);
  b=max(b,-box(p-vec3(0,0,.80),vec3(2.36,1.09,.14),.16));
  if(b<r.x)r=vec2(b,1.);
  b=box(p,vec3(2.34,1.07,.70),.14);
  if(b<r.x)r=vec2(b,2.);
  b=min(cylz(p-vec3(1.02,-.66,.80),.25,.17,.04),cylz(p-vec3(1.88,-.66,.80),.25,.17,.04));
  if(b<r.x)r=vec2(b,3.);
  b=cap(p,vec3(-2.05,1.30,-.35),vec3(-3.05,3.75,-.55),.026);
  b=min(b,length(p-vec3(-3.05,3.75,-.55))-.06);
  if(b<r.x)r=vec2(b,4.);
  vec3 f=vec3(abs(p.x)-1.9,p.y+1.36,abs(p.z)-.4);
  b=cyl(f,.13,.09,.02);
  if(b<r.x)r=vec2(b,3.);
  return r;
}
float sg7(vec2 p,int n) {
  if(p.x<0.||p.x>1.||p.y<0.||p.y>2.)return 0.;
  int m=int[10](119,36,93,109,46,107,123,37,127,111)[n];
  float t=0.,w=.13;
  vec2 h=vec2(max(abs(p.x-.5)-.36,0.),0.);
  for(int i=0;i<3;i++) {
    float y=2.-.13-float(i)*.87;
    if((m>>(i*3)&1)==1)t=max(t,step(length(vec2(h.x,p.y-y)),w));
  }
  for(int i=0;i<2;i++)for(int j=0;j<2;j++) {
    int b=i*3+1+j;
    if((m>>b&1)==1)t=max(t,step(length(vec2(p.x-.13-.74*float(j),max(abs(p.y-1.5+float(i))-.32,0.))),w));
  }
  return t;
}
float ticks(float x,float n,float w) {
  return smoothstep(w,w*.4,abs(fract(x*n+.5)-.5)/n);
}
void main() {
  vec2 p=scr();
  float s=mod(uShot,3.),m=uT*.13+uShot;
  vec3 ro=s<1.?vec3(1.9*sin(m),.75,6.7):s<2.?vec3(2.7+.5*sin(m),.55,3.2):vec3(-3.6+.6*sin(m),.9,4.9),ta=s<1.?vec3(0,
      .12,0):s<2.?vec3(.95,.12,.5):vec3(-.2,.1,0);
  if(uRes.y>uRes.x)ro=ta+(ro-ta)*1.42;
  vec3 d=ray(p,ro,ta,.50);
  vec2 h=march(ro,d,1.,26.);
  // the room behind: a window with evening light and soft lamps
  vec2 b=vec2(d.x/-d.z,d.y/-d.z);
  vec3 c=mix(uP1*.20,uP0*.35,smoothstep(-.2,.9,b.y));
  vec2 w=abs(b-vec2(.55,.42))-vec2(.36,.34);
  float wd=max(w.x,w.y);
  c+=mix(uP2,uP1,smoothstep(.1,.8,b.y))*.50*smoothstep(.10,-.10,wd)*smoothstep(.10,.34,b.y)*smoothstep(.0,.03,
      min(abs(b.x-.55),abs(b.y-.44)));
  for(int i=0;i<9;i++) {
    float f=float(i);
    vec2 k=vec2(-1.05+.21*f+.05*sin(f*3.),.30+.10*sin(f*2.3));
    float r=.030+.022*hash1(f);
    c+=mix(uP2,uP3,hash1(f*3.))*.30*(.4+.9*spec(uT-.1*f,f*.1))*smoothstep(r,r*.75,length(b-k));
  }
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,.0012),L=normalize(vec3(-.45,.85,.75));
    float df=max(dot(n,L),0.)*shadow(q+n*.01,L,8.),fr=pow(1.-max(dot(n,-d),0.),4.);
    vec3 R=reflect(d,n);
    float pu=.72+.5*uBass;
    vec3 dial=mix(uP3,uP2,.38);
    if(h.y<.5) {
      float g=n2(q.xz*vec2(1.5,34.))*.6+.4*n2(q.xz*vec2(5.,90.));
      c=mix(vec3(.11,.045,.02),vec3(.24,.11,.05),g)*(.14+.85*df)*exp(-length(q.xz)*.11);
      c+=dial*.42*pu*exp(-length((q.xz-vec2(1.,1.25))*vec2(.7,1.1))*1.5);
      c+=env(R)*(.03+.4*fr);
    }      else if(h.y<1.5) {
      float g=fbm(vec2(q.x*1.6+q.z*1.6,(q.y+q.z*.3)*22.+2.*n2(q.xy*vec2(1.2,3.))));
      c=mix(vec3(.16,.055,.02),vec3(.38,.165,.065),g)*(.13+1.0*df)+env(R)*(.05+.45*fr);
    }      else if(h.y<2.5) {
      vec2 u=q.xy;
      c=mix(uP3,vec3(.75,.70,.60),.45)*(.10+.62*df);
      float gr=length(u-vec2(-1.17,0.));
      if(gr<.93) {
        vec2 v=(u-vec2(-1.17,0.))*13.;
        v.x+=.5*mod(floor(v.y),2.);
        float e=spec(uT-gr*.18,.06+gr*.3);
        float ho=smoothstep(.36,.30,length(fract(v)-.5))*step(gr,.88);
        c*=mix(1.,.10,ho);
        c+=uP2*.55*ho*e*e*(1.1-gr);
      }
      c*=1.-.5*smoothstep(.022,.0,abs(gr-.93));
      vec2 z=u-vec2(1.17,.34);
      float di=box(vec3(z,0.),vec3(1.0,.58,1.),.09);
      if(di<0.) {
        float X=(z.x+.9)/1.8,lit=pu*(.75+.35*exp(-dot(z,z)*1.3));
        vec3 k=dial*.80*lit;
        float in_=step(0.,X)*step(X,1.);
        float t=0.;
        for(int i=0;i<3;i++) {
          float f=float(i),y=.30-.26*f;
          float yy=z.y-y;
          t=max(t,ticks(X,20.,.007)*step(0.,yy)*step(yy,.055));
          t=max(t,ticks(X,5.,.010)*step(0.,yy)*step(yy,.10));
          t=max(t,smoothstep(.008,.003,abs(yy)));
          float cx=X*10.;
          int nu=int(floor(cx))+(i==0?53:i==1?64:16);
          vec2 gl=vec2((fract(cx)-.5)*.18,yy+.085)/.024;
          t=max(t,max(sg7(gl+vec2(1.2,0.),(nu/10)%10),sg7(gl-vec2(.2,0.),nu%10)));
        }
        k=mix(k,uP0*.25,t*in_*.85);
        float nx=mix(.05,.95,clamp(uT/uDur,0.,1.))+.004*sin(uT*3.)*uMid;
        float nd=abs(X-nx)*1.8;
        k=mix(k,uP2*vec3(1.3,.35,.25),smoothstep(.014,.007,nd));
        k*=1.-.35*smoothstep(.05,.0,abs(X-nx-.012)*1.8)*step(.014,nd);
        c=k*smoothstep(0.,-.05,di)+env(R)*.10;
      } else c*=mix(.35,1.,smoothstep(0.,.03,di));
      vec2 ld=u-vec2(1.45,-.66);
      c=mix(c,uP2*(1.+1.6*uBeat),smoothstep(.040,.030,length(ld)));
      c+=uP2*.12*exp(-length(ld)*14.);
    }      else if(h.y<3.5) {
      vec2 u=q.xy-vec2(q.x<1.45?1.02:1.88,-.66);
      float a=atan(u.y,u.x);
      c=vec3(.22,.17,.11)*(.15+.9*df)*(n.z>.8?.8+.25*sin(length(u)*260.):.75+.35*cos(a*36.))+env(R)*(.22+.5*fr);
      if(n.z>.8) {
        float ka=q.x<1.45?uLevel*3.-2.:uT/uDur*4.-2.;
        vec2 v=rot(ka)*u;
        c=mix(c,uP0*.3,smoothstep(.018,.010,abs(v.x))*step(.09,v.y)*step(v.y,.21));
      }
    }      else c=vec3(.25)*(.15+.6*df)+env(R)*.8;
  }
  o=vec4(c,1.);
}
`,

  pads: LIB3 + `
float pe(vec2 i) {
  float r=length(i+.5);
  return pow(spec(uT-r*.055,clamp((abs(i.x+.5)*1.1+hash(i)*3.)/9.,0.,1.)),2.2);
}
vec2 map(vec3 p) {
  vec2 r=vec2(p.y+.9,0.);
  float b=box(p-vec3(0,-.42,0),vec3(4.72,.34,4.72),.22);
  if(b<r.x)r=vec2(b,1.);
  vec2 k=clamp(floor(p.xz),vec2(-4.),vec2(3.));
  float e=pe(k);
  b=box(p-vec3(k.x+.5,-.02+.10*e,k.y+.5),vec3(.415,.16,.415),.09);
  if(b<r.x)r=vec2(b*.9,2.);
  return r;
}
void main() {
  vec2 p=scr();
  float a=uT*.10+uShot*1.3,s=mod(uShot,2.);
  vec3 ro=s<1.?vec3(9.*sin(a),6.8,9.*cos(a)):vec3(6.2*sin(a),2.7,6.2*cos(a));
  vec3 d=ray(p,ro,s<1.?vec3(0,-.5,0):vec3(0,-.1,0),.52);
  vec2 h=march(ro,d,1.,34.);
  vec3 c=uP0*.10;
  if(h.x>0.) {
    vec3 q=ro+d*h.x,n=nor(q,.002),L=normalize(vec3(-.6,1.,.3));
    float df=max(dot(n,L),0.)*shadow(q+n*.01,L,8.),fr=pow(1.-max(dot(n,-d),0.),4.);
    vec3 R=reflect(d,n);
    vec3 gl=vec3(0.);
    vec2 k=floor(q.xz);
    for(int x=-1;x<2;x++)for(int z=-1;z<2;z++) {
      vec2 j=clamp(k+vec2(x,z),vec2(-4.),vec2(3.));
      float e=pe(j);
      gl+=mix(uP2,uP3,hash(j+2.))*e*exp(-length(q.xz-j-.5)*3.2);
    }
    if(h.y<.5) {
      float r=max(abs(q.x),abs(q.z))-4.7;
      c=uP0*(.06+.16*df)+uP2*.12*uBass*exp(-max(r,0.)*.75);
    }      else if(h.y<1.5)c=mix(uP0,vec3(.03),.6)*(.15+.6*df)+env(R)*(.05+.3*fr)+gl*.55;
    else {
      vec2 j=clamp(k,vec2(-4.),vec2(3.));
      float e=pe(j),v=length(fract(q.xz)-.5);
      vec3 col=hash(j+2.)<.33?uP2:hash(j+2.)<.66?uP3:uP1*2.;
      c=mix(uP3,vec3(.5),.6)*(.03+.12*df)+env(R)*(.05+.3*fr)+col*(.03+1.35*e*(1.15-1.1*v));
    }
  }
  o=vec4(c,1.);
}
`,

  scope: LIB + `
vec2 trace(float u) {
  float s=u*2.*PI,k=mod(uShot,3.);
  if(k<1.) {
    float r=.52;
    for(int i=0;i<7;i++) {
      float f=float(i);
      r+=.13*spec(uT-abs(u-.5)*.25,.04+f*.12)*sin(s*(f*2.+3.)+uT*(.25+.13*f)*(mod(f,2.)*2.-1.));
    }
    return r*vec2(cos(s),sin(s))*1.15;
  }
  if(k<2.) {
    float e=.62+.30*spec(uT,.1),g=.16*spec(uT-u*.2,.4);
    return vec2(sin(s*3.+uT*.31)*1.02*e+g*sin(s*13.+uT),sin(s*4.+uT*.17)*.82*e+g*cos(s*11.-uT));
  }
  float y=0.;
  for(int i=0;i<7;i++) {
    float f=float(i);
    y+=spec(uT-abs(u-.5)*.6,.04+f*.12)*sin(s*(f*1.7+1.)+uT*(.7+.3*f))*.26;
  }
  return vec2((u-.5)*2.35,y*sin(u*PI));
}
void main() {
  vec2 p=scr()*1.07;
  vec2 q=p*(1.+.055*dot(p,p)),A=asp();
  vec2 lim=vec2(min(A.x*.93,1.42),min(A.y*.93,1.0+.3*step(1.2,A.y)));
  vec2 e=abs(q)-lim+.16;
  float sd=length(max(e,0.))+min(max(e.x,e.y),0.)-.16;
  vec3 c;
  if(sd<0.) {
    c=uP1*.055*(1.-.35*dot(q,q)*.5);
    vec2 g=abs(fract(q*4.)-.5);
    c+=uP1*.20*(smoothstep(.485,.5,g.x)+smoothstep(.485,.5,g.y));
    vec2 tk=abs(fract(q*20.)-.5);
    c+=uP1*.35*(smoothstep(.42,.5,tk.x)*step(abs(q.y),.018)+smoothstep(.42,.5,tk.y)*step(abs(q.x),.018));
    float b=0.,m=0.;
    vec2 a=trace(0.);
    for(int i=1;i<=180;i++) {
      vec2 n=trace(float(i)/180.),pa=q-a,ba=n-a;
      float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-6),0.,1.),d=length(pa-ba*h),sp=1./(1.+length(ba)*22.);
      b=max(b,exp(-d*170.)*(.35+sp));
      m+=exp(-d*15.)*sp*.012;
      a=n;
    }
    c+=mix(uP2,uP3,.35)*b*2.6+uP2*m*1.25;
    c*=.86+.14*sin(gl_FragCoord.y*PI*.66);
    c+=uP3*.05*smoothstep(.2,.0,abs(q.x+q.y*.7+.85))*smoothstep(-.02,-.2,sd);
    c*=smoothstep(0.,-.045,sd);
  }    else {
    float r=smoothstep(.0,.05,sd);
    c=mix(vec3(.006),mix(uP0,vec3(.10),.4)*(.30+.25*smoothstep(-1.,1.,p.y)),r);
    c+=uP2*.09*exp(-sd*13.)*(.4+uLevel);
    c*=.93+.07*n2(p*160.);
  }
  o=vec4(c,1.);
}
`,

  liquid: COMMON + `
out vec4 o;
float gB[8];
float smin(float a,float b,float k) {
  float h=max(k-abs(a-b),0.)/k;
  return min(a,b)-h*h*k*.25;
}
float map(vec3 p) {
  vec3 q=p;
  q.xz=rot(uT*.22)*q.xz;
  q.xy=rot(.35+.2*sin(uT*.13))*q.xy;
  float r=1.14+.32*uBass;
  float d=length(q)-r;
  vec3 n=normalize(q);
  float w=sin(n.x*3.+uT*.8)*sin(n.y*3.6-uT*.6)*sin(n.z*3.2+uT*.5);
  d-=w*(.14+.20*uMid);
  d-=.016*uHigh*sin(n.y*15.-uT*3.1+2.*sin(n.x*2.+uT*.7));
  for(int i=0;i<7;i++) {
    float f=float(i),a=uT*(.35+.07*f)+f*2.4,h=gB[i],R=1.45+1.25*h;
    vec3 c=vec3(cos(a)*R,sin(a*1.3+f)*R*.62,sin(a)*R);
    d=smin(d,length(p-c)-(.10+.24*h),.62);
  }
  return d;
}
vec3 nor(vec3 p) {
  vec2 e=vec2(.002,-.002);
  return normalize(e.xyy*map(p+e.xyy)+e.yyx*map(p+e.yyx)+e.yxy*map(p+e.yxy)+e.xxx*map(p+e.xxx));
}
vec3 env(vec3 d) {
  float y=d.y;
  vec3 c=mix(uP0*.25,uP1*.55,smoothstep(-.6,.9,y));
  vec3 e=d;
  e.xz=rot(uT*.06+uShot)*e.xz;
  float a=atan(e.z,e.x);
  c+=uP3*1.9*smoothstep(.10,.0,abs(fract(a/(2.*PI)*3.)-.5)-.10)*smoothstep(-.15,.25,y)*smoothstep(.85,.55,y);
  c+=uP2*2.2*smoothstep(.07,.0,abs(y+.28)-.03)*(.5+.8*uBeat);
  c+=vec3(1.)*.9*smoothstep(.90,.97,y);
  return c;
}
void main() {
  for(int i=0;i<8;i++)gB[i]=spec(uT-.03*float(i),.06+float(i)*.11);
  vec2 p=(gl_FragCoord.xy*2.-uRes)/min(uRes.x,uRes.y);
  float a=uShot*1.9+uT*.09,z=mix(6.4,5.1,mod(uShot,2.))-.35*uBeat*.3;
  vec3 ro=vec3(sin(a)*z,.5*sin(uT*.15),cos(a)*z),f=normalize(-ro),r=normalize(cross(f,vec3(0,1,0))),u=cross(r,f),
      d=normalize(f+.52*(p.x*r+p.y*u));
  // backdrop: rings of the last seconds, newest in the middle
  float R=length(p);
  float e=0.;
  for(int i=-3;i<4;i++)e+=spec(uT-R*1.5+float(i)*.07,.18)/7.;
  float e2=spec(uT-R*1.5,.6);
  vec3 c=uP0*.16+uP1*.20*exp(-R*1.1);
  c+=mix(uP1,uP2,.5)*pow(e,3.)*.15*exp(-R*.9);
  c+=uP3*pow(e2,4.)*.22*smoothstep(.55,.95,fract(R*16.-uT*.5))*exp(-R*.8);
  float t=2.2,hit=0.,near=1.;
  for(int i=0;i<100;i++) {
    float h=map(ro+d*t);
    near=min(near,h/t);
    if(h<.0012) {
      hit=1.;
      break;
    }
    t+=h*.8;
    if(t>11.)break;
  }
  c+=uP2*.35*exp(-near*26.)*(1.-hit)*(.25+uBeat);
  if(hit>.5) {
    vec3 q=ro+d*t,n=nor(q),R1=reflect(d,n);
    float nv=max(dot(n,-d),0.),fr=pow(1.-nv,3.);
    vec3 ir=.5+.5*cos(6.283*(nv*1.1+.15*uMid)+vec3(0.,2.1,4.2));
    vec3 tint=mix(uP2,uP3,ir.x)*(.7+.5*ir);
    float ao=clamp(map(q+n*.35)/.35,0.,1.);
    c=env(R1)*mix(vec3(.72),tint,.42)*(.45+.55*ao);
    c+=tint*fr*.65;
    c+=uP3*pow(max(dot(R1,normalize(vec3(-.4,.9,.3))),0.),60.)*1.6;
  }
  o=vec4(c,1.);
}
`,

  crystal: LIB3 + `
// a crystal is a six-sided prism with a six-sided tip: the ray is clipped by its planes,
// so edges are exact and nothing is marched
float gI;
vec2 map(vec3 p) {
  return vec2((p.y+.55-.18*n2(p.xz*1.3)-.05*n2(p.xz*5.))*.8,0.);
}
float crystals(vec3 ro,vec3 rd,float far,out vec3 n,out float id) {
  float best=far;
  id=-1.;
  n=vec3(0,1,0);
  for(int i=0;i<13;i++) {
    float f=float(i),a=f*2.399,R=.44*sqrt(f),e=spec(uT-.03*f,.05+f*.07),
        hh=(2.25-.82*R)*(.72+.42*hash1(f))*(.82+.42*e),w=.27-.055*R;
    vec3 C=vec3(cos(a)*R,-.62,sin(a)*R),q=ro-C,v=rd;
    float b=dot(q,rd);
    if(dot(q,q)-b*b>(hh+.6)*(hh+.6))continue;
    mat2 A=rot(-a),B=rot(.10+.17*R),D=rot(f);
    q.xz=A*q.xz;
    q.xy=B*q.xy;
    q.xz=D*q.xz;
    v.xz=A*v.xz;
    v.xy=B*v.xy;
    v.xz=D*v.xz;
    float t0=0.,t1=best;
    vec3 m=vec3(0);
    bool ok=true;
    for(int k=0;k<13;k++) {
      float c=float(k%6)*PI/3.;
      vec3 N=k==12?vec3(0,-1,0):k<6?vec3(cos(c),0.,sin(c)):vec3(cos(c)*.7809,.6247,sin(c)*.7809);
      float o_=k==12?1.:k<6?w:.6247*hh,dn=dot(N,v),t=(o_-dot(N,q))/dn;
      if(dn<0.) {
        if(t>t0) {
          t0=t;
          m=N;
        }
      } else if(t<t1)t1=t;
      if(t0>=t1) {
        ok=false;
        break;
      }
    }
    if(ok&&t0>0.&&t0<best) {
      best=t0;
      id=f;
      gI=clamp((q.y+v.y*t0)/hh,0.,1.);
      m.xz=m.xz*D;
      m.xy=m.xy*B;
      m.xz=m.xz*A;
      n=m;
    }
  }
  return best;
}
void main() {
  float A_=uRes.y>uRes.x?.62:.50;
  vec2 p=scr();
  float a=uT*.12+uShot*1.6,s=mod(uShot,2.);
  vec3 ro=vec3(sin(a)*(s<1.?4.5:3.5),s<1.?1.5:.55,cos(a)*(s<1.?4.5:3.5)),d=ray(p,ro,vec3(0,s<1.?.42:.62,0),A_);
  vec3 c=uP0*.10+uP1*.18*exp(-length(p-vec2(0,-.1))*1.6);
  c+=uP3*.3*stars(p,20.)*uHigh*2.;
  vec2 h=march(ro,d,1.5,18.);
  vec3 cn_;
  float id;
  float ct=crystals(ro,d,h.x>0.?h.x:18.,cn_,id);
  if(id>=0.)h=vec2(ct,1.+id*.05);
  if(h.x>0.) {
    vec3 q=ro+d*h.x;
    float y=gI;
    vec3 n=id>=0.?cn_:nor(q,.007),R=reflect(d,n);
    float fr=pow(1.-max(dot(n,-d),0.),3.);
    if(h.y<.5) {
      vec3 L=normalize(vec3(-.5,1.,.3)),sn_;
      float si;
      crystals(q+n*.02,L,9.,sn_,si);
      float sh_=si<0.?1.:.12;
      c=mix(uP0,vec3(.06),.5)*(.12+.5*max(dot(n,L),0.)*sh_);
      float rr=length(q.xz);
      c+=mix(uP1,uP2,.6)*exp(-rr*1.05)*(.18+.9*uBass);
      c+=uP3*.8*step(.992,hash(floor(q.xz*30.)))*uHigh;
      c*=exp(-max(rr-2.5,0.)*.5);
    }      else {
      float f=(h.y-1.)/.05,e=spec(uT-.03*f,.05+f*.07);
      vec3 k=mod(f,3.)<.5?uP2:mod(f,3.)<1.5?mix(uP1*1.6,uP3,.2):mix(uP2,uP3,.6);
      vec3 rr=refract(d,n,.70);
      vec3 T=vec3(env(refract(d,n,.68)).r,env(rr).g,env(refract(d,n,.73)).b);
      float in_=.5+.5*sin(dot(q,vec3(7.,11.,5.))+3.*n2(q.xy*5.));
      c=k*(.12+.26*in_*in_)*(.35+1.5*T)+k*T*.60+env(R)*(.10+.9*fr);
      c+=k*pow(1.-y,2.5)*(.10+.55*e*e)+k*e*e*.22*in_;
      c*=.75+.35*smoothstep(-.3,.3,n.x);
      c+=uP3*fr*.22;
    }
  }
  o=vec4(c,1.);
}
`,

  glass: LIB + `
void main() {
  vec2 p=scr();
  p*=1.04;
  float R=length(p);
  vec2 q=rot(uT*.035)*p;
  float n=mod(uShot,2.)<1.?12.:8.,s=2.*PI/n,a=atan(q.y,q.x);
  a=abs(mod(a,s)-s*.5);
  q=R*vec2(cos(a),sin(a));
  vec2 g=q*5.2+vec2(uT*.10,0.);
  vec2 id=floor(g),f=fract(g);
  float m1=9.,m2=9.;
  vec2 cid=vec2(0.);
  for(int y=-1;y<2;y++)for(int x=-1;x<2;x++) {
    vec2 b=vec2(x,y),h=vec2(hash(id+b),hash(id+b+17.));
    h=.5+.40*sin(uT*.22+6.283*h);
    float d=length(b+h-f);
    if(d<m1) {
      m2=m1;
      m1=d;
      cid=id+b;
    } else m2=min(m2,d);
  }
  float h=hash(cid+3.),e=spec(uT-R*.25,.05+.85*hash(cid+9.));
  vec3 k=h<.27?uP1*1.5:h<.52?uP2:h<.72?uP3:h<.88?mix(uP1,uP2,.5)*1.3:mix(uP0,uP1,.6)*1.4;
  float w=.78+.32*fbm(g*3.)+.16*sin(g.x*9.+g.y*5.);
  vec3 c=k*w*(.16+1.55*e*e)*(1.15-.35*R);
  float ln=smoothstep(.05,.09,m2-m1);
  float ring=1.;
  for(int i=0;i<4;i++) {
    float r=.22+.255*float(i);
    ring=min(ring,smoothstep(.010,.017,abs(R-r)));
  }
  float sp=smoothstep(.008,.014,abs(q.y)*1.);
  ring=min(ring,mix(1.,sp,step(.22,R)));
  float ld=ln*ring;
  vec3 lead=vec3(.012)+uP3*.05*smoothstep(.3,.9,ln)*(1.-ln);
  c=mix(lead,c,ld);
  float core=smoothstep(.215,.205,R);
  float pet=.5+.5*cos(atan(p.y,p.x)*8.+uT*.2);
  vec3 cc=mix(uP2,uP3,smoothstep(.2,.8,pet))*(.5+1.7*uBass)*(1.-.6*smoothstep(.12,.21,R));
  cc*=smoothstep(.02,.06,abs(pet-.45));
  c=mix(c,cc,core);
  if(R>1.0) {
    float st=smoothstep(1.,1.012,R);
    float an=atan(p.y,p.x);
    vec2 bk=vec2(an*9.,(R-1.)*7.);
    bk.x+=.5*mod(floor(bk.y),2.);
    vec2 bf=abs(fract(bk)-.5);
    float mo=smoothstep(.49,.44,bf.x)*smoothstep(.49,.42,bf.y);
    vec3 wall=mix(uP0,vec3(.09),.55)*(.25+.22*hash(floor(bk)))*(.45+.55*mo);
    wall+=k*.16*uLevel*exp(-(R-1.)*4.);
    wall*=.35+.8*smoothstep(1.,1.09,R);
    c=mix(c,wall,st);
  }
  float ry=0.;
  for(int i=1;i<9;i++) {
    vec2 u=p*(1.-.045*float(i));
    ry+=n2(vec2(atan(u.y,u.x)*9.,length(u)*3.-uT*.3));
  }
  c+=mix(uP2,uP3,.4)*.010*ry*uLevel;
  o=vec4(c,1.);
}
`,

  kaleido: LIB + `
vec2 tri(vec2 p,out float m) {
  m=1.;
  for(int i=0;i<5;i++) {
    float a=atan(p.y,p.x),k=PI/3.;
    a=abs(mod(a+k*.5,k)-k*.5);
    p=length(p)*vec2(cos(a),sin(a));
    if(p.x>.98) {
      p.x=1.96-p.x;
      m*=.90;
    } else break;
  }
  return p;
}
vec3 hue(float t) {
  t=fract(t);
  vec3 v=mix(uP1,uP2,.42)*1.1;
  return t<.25?mix(uP1*1.3,v,t*4.):t<.5?mix(v,uP2,t*4.-1.):t<.75?mix(uP2,mix(uP2,uP3,.75),t*4.-2.):mix(mix(uP2,uP3,
      .75),uP1*1.3,smoothstep(0.,1.,t*4.-3.));
}
void main() {
  vec2 p=scr();
  float R=length(p),m;
  vec2 q=rot(uT*.030+uShot)*p*(1.02+.06*sin(uT*.08));
  vec2 u=tri(q,m);
  vec3 c=vec3(0.);
  vec2 w=u*1.7+vec2(uT*.045,-uT*.030)+uShot*3.;
  float a=fbm(w),b=fbm(w*1.4+a*2.2+uT*.03);
  float silk=a*1.5+b*1.2;
  vec3 k=hue(silk+uT*.012);
  float fold=abs(fract(silk*3.)-.5)*2.;
  c=mix(k,uP0*2.,.35)*(.07+.42*pow(fold,2.2))+mix(uP2,uP3,.5)*.35*pow(fold,12.);
  // cut stones tumbling behind the mirrors
  for(int i=0;i<9;i++) {
    float f=float(i),h=hash1(f*3.7+uShot);
    vec2 ctr=vec2(.10+.105*f,.05+.42*(.10+.105*f)*hash1(f+4.))+.055*vec2(cos(uT*(.10+.05*h)+f*2.4),
        sin(uT*(.12+.03*h)+f*1.7));
    vec2 v=rot(uT*.10*(h-.5)*2.+f)*(u-ctr);
    float n=3.+floor(h*4.),e=spec(uT-.04*f,.05+.1*f),r=(.055+.075*h+.004*f)*(.85+.35*e);
    float an=atan(v.y,v.x),s=2.*PI/n,g=cos(floor(.5+an/s)*s-an)*length(v);
    float in_=smoothstep(r+.004,r-.004,g);
    float fc=floor(.5+an/s),sh=.45+.75*hash(vec2(fc,f));
    float tb=smoothstep(r*.55+.005,r*.55-.005,g);
    vec3 st=hue(h*3.+.1*f);
    vec3 g1=st*(.20+.95*e)*mix(sh,1.15,tb);
    g1+=uP3*.16*smoothstep(.010,.0,abs(g-r*.55))+mix(st,uP3,.5)*.50*smoothstep(.009,.0,abs(g-r+.005));
    g1+=vec3(1.)*.35*pow(max(0.,1.-length(v/r-vec2(-.25,.30))*2.2),2.);
    c=mix(c*(1.-.45*smoothstep(r+.07,r,g)),mix(c*.35,g1,.86),in_);
  }
  for(int i=0;i<4;i++) {
    float f=float(i);
    vec2 v=u-vec2(.25+.22*f+.05*sin(uT*.07+f*1.9),0.);
    float r=.07+.045*f+.04*spec(uT-f*.08,.3+f*.1);
    c+=mix(uP2,uP3,f/3.)*.10*exp(-abs(length(v)-r)*60.);
  }
  c*=m*m;
  c+=uP3*.10*smoothstep(.010,.0,abs(u.x-.98));
  c+=mix(uP2,uP3,.6)*.50*(.5+uBass)*exp(-R*5.);
  c*=1.12-.42*R*.7;
  o=vec4(c,1.);
}
`,

  paper: LIB + `
float edge(float a,float f) {
  float k=f/9.;
  float e=spec(uT-(1.-k)*.22,.05+.075*f);
  float n=floor(5.+f*1.5);
  float w=(1.-k)*0.;
  return mix(.16,1.34,pow(k,.88))*(1.+.16*(e-.3))+(.030+.055*k)*cos(a*n+f*1.7+uT*.10*(mod(f,
      2.)*2.-1.))*(.6+e)+.008*cos(a*n*2.+f);
}
void main() {
  vec2 p=scr();
  if(uRes.y>uRes.x)p*=.92;
  vec3 c=uP3*1.15;
  float R=length(p),a=atan(p.y,p.x);
  c=mix(uP3*1.35,uP2*.9,smoothstep(.0,.2,R));
  vec2 st=p*1.;
  float sa=atan(st.x,st.y),sr=.090*(1.+.28*uBeat)*(.72+.28*cos(sa*5.));
  c=mix(c,vec3(1.)*1.1,smoothstep(sr+.004,sr-.004,length(st)));
  for(int i=0;i<10;i++) {
    float f=float(i),k=f/9.;
    float d=R-edge(a,f);
    vec2 so=p+vec2(-.020,.034)*(1.+.4*k);
    float ds=length(so)-edge(atan(so.y,so.x),f);
    c*=1.-.52*smoothstep(-.055,.030,ds)*(1.-smoothstep(-.003,.003,d));
    vec3 col=k<.33?mix(uP3,uP2,k*3.):k<.70?mix(uP2,uP1,(k-.33)*2.7):mix(uP1,uP0,(k-.70)*3.3);
    col*=.80+.10*fbm(p*52.+f*9.)+.10*n2(p*vec2(170.,130.));
    col+=uP3*.13*smoothstep(.012,.0,d)*max(dot(normalize(p),normalize(vec2(.5,-.85))),0.);
    float nn=floor(8.+f*3.),aa=(fract(a/(2.*PI)*nn+.5*mod(f,2.))-.5)/nn*2.*PI*R;
    float dd=d-.060-.02*k;
    float hole=smoothstep(.004,-.002,length(vec2(aa,dd))-.0135*(1.+.5*spec(uT,.1*f)))*step(3.,f)*step(f,8.)*step(.5,
        mod(f,2.));
    float m=smoothstep(-.003,.003,d)*(1.-hole);
    m=smoothstep(-.003,.003,d);
    c=mix(c,mix(c*.42,col,m),smoothstep(-.003,.003,d));
  }
  o=vec4(c*.82,1.);
}
`,

  ink: LIB + `
void main() {
  vec2 p=scr();
  float gr=fbm(p*vec2(38.,42.))*.5+fbm(p*4.)*.5;
  vec3 paper=uP3*(.80+.16*gr);
  vec3 c=paper;
  vec2 s=p-vec2(.52*asp().x,.50);
  float sr=.155+.012*uBeat;
  float sun=smoothstep(sr+.012*(fbm(p*22.)-.3),sr-.018,length(s));
  c=mix(c,uP2*(.85+.2*gr),sun*.93);
  for(int i=0;i<6;i++) {
    float f=float(i),k=f/5.,x=p.x+uT*(.004+.012*k)+f*5.3+.16*(fbm(vec2(p.x*2.6+f*3.+uT*(.004+.012*k)*2.6,f))-.5);
    float e=spec(uT-k*.10-abs(p.x)*.10,.06+.13*(5.-f));
    float r=0.,am=.62,fr=.95+.3*f;
    for(int j=0;j<4;j++) {
      r+=am*(1.-abs(2.*n2(vec2(x*fr,f*7.+float(j)*3.1))-1.));
      am*=.48;
      fr*=2.07;
    }
    float y=.34-.20*f+(.42-.05*f)*pow(r,1.6)+.075*n2(vec2(x*7.,f))+.030*n2(vec2(x*19.,f))+.012*n2(vec2(x*47.,
        f))+.11*(e-.35);
    float d=y-p.y;
    float edge=smoothstep(-.002,.012+.01*n2(p*60.),d);
    float wash=exp(-max(d,0.)*(6.2-2.4*k))*(.55+.75*fbm(vec2(x*5.,p.y*13.-x*2.)));
    float dry=smoothstep(.20,.62,fbm(vec2(x*11.+p.y*7.,p.y*36.)));
    float ink=edge*clamp(wash*(.35+.62*k)*(.62+.6*dry)+edge*.05,0.,1.);
    c=mix(c,mix(uP1*.55,uP0*.20,k),ink);
    c=mix(c,paper,edge*(1.-exp(-max(d-.22,0.)*4.))*.55*(1.-k*.8));
  }
  float w=-.62;
  if(p.y<w+.02) {
    float l=n2(vec2(p.x*3.,(p.y-w)*46.+uT*.25));
    c=mix(c,uP0*.5,.20*smoothstep(.60,.78,l)*smoothstep(w+.02,w-.05,p.y));
  }
  for(int i=0;i<7;i++) {
    float f=float(i);
    vec2 q=p-vec2(-.9*asp().x+mod(uT*.045+f*.075+.25,2.2*asp().x),.52+.05*sin(f*2.1)-.045*abs(f-3.)+.015*sin(uT+f));
    float fl=.55+.45*sin(uT*5.+f*1.3);
    q*=26.;
    float wng=abs(q.y-fl*abs(q.x)*.75+q.x*q.x*.42);
    c=mix(c,uP0*.18,smoothstep(.16,.04,wng)*smoothstep(1.15,.75,abs(q.x))*.85);
  }
  vec2 b=p-vec2(.30*asp().x,w-.045);
  float hull=smoothstep(.012,.004,abs(b.y-b.x*b.x*.75)-.010*(1.-abs(b.x)*4.))*step(abs(b.x),.17);
  float mst=smoothstep(.004,.001,abs(b.x+.02))*step(0.,b.y)*step(b.y,.15);
  float man=smoothstep(.022,.017,length((b-vec2(.07,.035))*vec2(1.2,.75)));
  c=mix(c,uP0*.16,max(max(hull,mst),man)*.92);
  o=vec4(c*.80,1.);
}
`,

  fneon: FLASH + `
float poly(vec2 p,bool one) {
  vec2 A[11];
  if(one)A=vec2[11](vec2(.16,1.05),vec2(.50,1.05),vec2(.50,-.66),vec2(.84,-.66),vec2(.84,-1.02),vec2(-.34,-1.02),
      vec2(-.34,-.66),vec2(.05,-.66),vec2(.05,.30),vec2(-.34,.18),vec2(-.34,.66));
  else A=vec2[11](vec2(-2.10,1.05),vec2(-1.68,1.05),vec2(-1.21,-.40),vec2(-1.18,-.44),vec2(-1.15,-.40),vec2(-.70,
      1.05),vec2(-.28,1.05),vec2(-.95,-1.02),vec2(-1.41,-1.02),vec2(-1.50,-.80),vec2(-1.80,.12));
  float d=dot(p-A[0],p-A[0]),s=1.;
  for(int i=0,j=10;i<11;j=i,i++) {
    vec2 e=A[j]-A[i],w=p-A[i],b=w-e*clamp(dot(w,e)/dot(e,e),0.,1.);
    d=min(d,dot(b,b));
    bvec3 c=bvec3(p.y>=A[i].y,p.y<A[j].y,e.x*w.y>e.y*w.x);
    if(all(c)||all(not(c)))s=-s;
  }
  return s*sqrt(d);
}
void main() {
  vec2 p=scr();
  bool tall=uRes.y>uRes.x;
  float m=uT*.14+uShot*1.7;
  vec3 ro=vec3(.75*sin(m)-.35,.22*cos(m*.8),2.02-.06*uBass+.25*sin(m*.5)),ta=vec3(-.55+.10*sin(m*.6),.02,0.);
  if(tall)ro.z*=2.15;
  vec3 d=ray(rot(.03*sin(m))*p,ro,ta,.80);
  vec3 c=vec3(0.);
  for(int i=0;i<12;i++) {
    float f=float(i),z=-f*(.085+.03*sin(m*.7));
    float t=(z-ro.z)/d.z;
    vec2 q=(ro+d*t).xy+vec2(.020*f,0.);
    float px=1.5*t/min(uRes.x,uRes.y);
    for(int L=0;L<2;L++) {
      bool one=L==1;
      float sd=poly(q,one)-.045;
      float run=q.x*(one?.6:.9)+q.y*1.15;
      float a1=pow(.5+.5*sin(run*1.7-uT*.85+f*.30+(one?2.:0.)),5.),a2=pow(.5+.5*sin(run*.9+uT*.55-f*.22),3.);
      float e=spec(uT-f*.055,.06+f*.055);
      float I=(i==0?.95:.80*exp(-f*.17))*(.13+.70*a2+1.5*a1)*(.45+1.1*e);
      vec3 k=mix(uP2*vec3(.95,.16,.05),uP2*1.05,smoothstep(.1,.6,a2));
      k=mix(k,vec3(1.,.72,.26)*1.2,smoothstep(.2,.8,a1));
      k=mix(k,vec3(1.1,1.02,1.12),smoothstep(.75,1.,a1));
      k+=vec3(.25,.08,.55)*smoothstep(.35,.6,a1)*smoothstep(.95,.65,a1)*.6;
      float wd=i==0?.0085:.0050;
      c+=k*I*(E(abs(sd)-wd,px+.0018)*.72+.12*exp(-abs(sd)*40.)+.014*exp(-abs(sd)*6.));
      if(i<2)c+=k*I*.10*smoothstep(-.10,-.0,sd)*step(sd,0.);
      if(i==0)c+=uP2*vec3(.30,.06,.02)*.16*smoothstep(0.,-.03,sd)*(.4+a2);
    }
  }
  o=vec4(c,1.);
}
`,
};

const theme = (id, group, palette, options = {}) => ({id, group, palette, glow: 1, light: false, ...options});

/** The themes in menu order. Names are in the page's catalogs as visuals.theme.ID. */
export const THEMES = [
  theme("fflow", "flash", ["#0a0505", "#b87a54", "#ff6f26", "#ffe6cf"]),
  theme("ball", "real", ["#1c1a22", "#3d5a73", "#ff6a3a", "#fff1dc"], {glow: 0.55}),
  theme("digits", "real", ["#04070a", "#1f5f52", "#ff7a2e", "#fff0d8"]),
  theme("path", "real", ["#04050c", "#2c5cd8", "#ff5a7a", "#ffe9c8"]),
  theme("mirror", "real", ["#0a0716", "#5b2a8c", "#ff6a3c", "#ffeeb8"], {glow: 0.7}),
  theme("orbit", "real", ["#030807", "#0f7f8a", "#4df0c0", "#f2fff4"]),
  theme("term", "real", ["#050505", "#7a5a48", "#ff7a2e", "#ffe9d2"], {glow: 0.6}),
  theme("still", "own", ["#0b0d14", "#33507a", "#ff8f5a", "#ffe9cf"], {glow: 0.35}),
  theme("gallery", "own", ["#07080c", "#2c4666", "#ff9340", "#fff0d2"], {glow: 0.5}),
  theme("blocks", "own", ["#07080c", "#33507a", "#ff8f5a", "#ffe9cf"], {glow: 0.4}),
  theme("xmas", "holiday", ["#07142a", "#14523f", "#ff4438", "#ffcf7a"]),
  theme("city", "city", ["#0b1a24", "#1f5a6b", "#f0713a", "#ffd9a0"]),
  theme("rain", "city", ["#070d18", "#1c4a63", "#ff5a3c", "#ffd27a"]),
  theme("train", "city", ["#0a1430", "#33407e", "#ff8f5a", "#ffe3b0"]),
  theme("lantern", "city", ["#0a1226", "#2a3a72", "#f2762e", "#ffe0a0"]),
  theme("pixel", "city", ["#1a1238", "#4b3a8c", "#ff7a59", "#ffe9a8"]),
  theme("jelly", "nature", ["#03101c", "#0d4a66", "#ff7fa8", "#b8f1ff"]),
  theme("aurora", "nature", ["#071225", "#4a3c9c", "#3fe0a0", "#e6f6ff"]),
  theme("dunes", "nature", ["#1a1430", "#7a3f5c", "#e8703a", "#ffdca0"]),
  theme("ocean", "nature", ["#04131f", "#10566b", "#ff8a4c", "#ffe6b8"]),
  theme("ripple", "nature", ["#060d1e", "#2a4684", "#f08aa0", "#ffeccb"]),
  theme("clouds", "nature", ["#141a44", "#5a5fa8", "#ff9a7a", "#ffe9cf"]),
  theme("fire", "nature", ["#080c14", "#1e3340", "#ff5a14", "#ffd066"], {glow: 0.45}),
  theme("flower", "nature", ["#120812", "#8a1746", "#f2517a", "#ffd3c2"]),
  theme("galaxy", "space", ["#070814", "#2f4ea8", "#e0669a", "#ffe8c4"]),
  theme("blackhole", "space", ["#05060a", "#6a2a14", "#ff7a24", "#ffe7bd"], {glow: 0.2}),
  theme("tunnel", "space", ["#080a16", "#1c4fb0", "#ff4d6a", "#fff0c0"]),
  theme("rhythm", "music", ["#0a0c22", "#3c46b4", "#ff5c9a", "#bdf3ff"]),
  theme("record", "music", ["#0b1a24", "#1f5a6b", "#f0713a", "#ffd9a0"]),
  theme("cassette", "music", ["#1d2430", "#2f7f86", "#e8593a", "#f4e3c0"]),
  theme("piano", "music", ["#0c0d12", "#2c4666", "#ff9340", "#fff0d2"]),
  theme("synth", "music", ["#11141b", "#2c5a78", "#ff7a3a", "#ffe6bd"]),
  theme("radio", "music", ["#10141c", "#2d4a5c", "#ff8a3c", "#ffe0a6"]),
  theme("pads", "music", ["#0d0d18", "#4a3fa6", "#ff5f8c", "#ffc27a"]),
  theme("scope", "music", ["#161a18", "#1d5c3c", "#3dff8e", "#dcffe6"]),
  theme("liquid", "shapes", ["#0d1420", "#3a5f8f", "#8fd0e8", "#ffffff"]),
  theme("crystal", "shapes", ["#0c0a1c", "#4a38a8", "#d85ad0", "#c8f4ff"]),
  theme("glass", "shapes", ["#0a0c18", "#1c49a8", "#d8342e", "#ffc94a"]),
  theme("kaleido", "shapes", ["#130a2c", "#2b56b8", "#f0567c", "#ffdf9a"]),
  theme("paper", "shapes", ["#12263a", "#2a6f78", "#ee7752", "#ffe7c2"]),
  theme("ink", "shapes", ["#14181a", "#4a5a5e", "#c23a24", "#f1e8d6"], {light: true}),
];

/** Closes a film made only of Flash scenes; not offered in the menu. */
export const ENDING = theme("fneon", "flash", ["#0a0505", "#b87a54", "#ff6f26", "#ffe6cf"]);

// ---- the film look, applied to every theme ----

// Bright parts, for the glow.
export const BRIGHT = COMMON + `
uniform sampler2D uA;
out vec4 o;
void main() {
  vec2 u=gl_FragCoord.xy/uRes;
  vec3 c=min(texture(uA,u).rgb,vec3(6.));
  float l=max(c.r,max(c.g,c.b));
  o=vec4(c*smoothstep(.55,1.4,l),1.);
}
`;

export const BLUR = COMMON + `
uniform sampler2D uA;
uniform vec2 uDir;
out vec4 o;
void main() {
  vec2 u=gl_FragCoord.xy/uRes;
  vec3 c=texture(uA,u).rgb*.1964;
  float w[4]=float[4](.2969,.0945,.0104,.0004);
  float q[4]=float[4](1.4118,3.2941,5.1765,7.0588);
  for(int i=0;i<4;i++) {
    vec2 d=uDir*q[i]/uRes;
    c+=(texture(uA,u+d).rgb+texture(uA,u-d).rgb)*w[i];
  }
  o=vec4(c,1.);
}
`;

// A wide horizontal streak from strong lights.
export const STREAK = COMMON + `
uniform sampler2D uA;
uniform vec2 uDir;
out vec4 o;
void main() {
  vec2 u=gl_FragCoord.xy/uRes;
  vec3 c=vec3(0.);
  float w=0.;
  for(int i=-12;i<13;i++) {
    float f=float(i),g=exp(-f*f*.022);
    vec2 v=u+vec2(f*uDir.x,0.);
    float in_=smoothstep(0.,.05,v.x)*smoothstep(1.,.95,v.x);
    c+=max(texture(uA,v).rgb-uDir.y,0.)*g*in_;
    w+=g;
  }
  o=vec4(c/w,1.);
}
`;

// From one theme to the next, bright parts first.
export const DISSOLVE = COMMON + `
uniform sampler2D uA,uB;
uniform float uK;
out vec4 o;
void main() {
  vec2 u=gl_FragCoord.xy/uRes;
  vec3 a=texture(uA,u).rgb,b=texture(uB,u).rgb;
  float k=smoothstep(0.,1.,uK);
  float l=max(b.r,max(b.g,b.b));
  k=smoothstep(0.,1.,clamp(k*1.5-.25+.25*clamp(l,0.,1.)*sin(k*PI),0.,1.));
  o=vec4(mix(a,b,k),1.);
}
`;

// Colour, glow, vignette, grain, edge smoothing, then the mark and the title.
export const GRADE = COMMON + `
uniform sampler2D uA,uB,uC,uD,uMark,uMarkDark,uCard;
uniform vec2 uOut;
uniform float uGlow,uDim,uBlack,uLight,uClean,uMarkOn,uCardOn,uFade;
out vec4 o;
float grain(uvec3 v) {
  v=v*1664525u+1013904223u;
  v.x+=v.y*v.z;
  v.y+=v.z*v.x;
  v.z+=v.x*v.y;
  v^=v>>16u;
  v.x+=v.y*v.z;
  return float(v.x>>8)/16777216.;
}
float n2(vec2 p) {
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
vec3 px(vec2 u) {
  vec3 c=texture(uA,u).rgb;
  return c/(1.+max(c.r,max(c.g,c.b)));
}
vec3 smooth_(vec2 u) {
  // edges smoothed along their own direction, in display-like values so that bright edges soften too
  vec2 e=1./vec2(textureSize(uA,0));
  vec3 L=vec3(.3,.59,.11),m=px(u);
  float a=dot(px(u+e*vec2(-1,-1)),L),b=dot(px(u+e*vec2(1,-1)),L),c=dot(px(u+e*vec2(-1,1)),L),d=dot(px(u+e),L),l=dot(m,
      L);
  float lo=min(l,min(min(a,b),min(c,d))),hi=max(l,max(max(a,b),max(c,d)));
  vec2 g=vec2(-((a+b)-(c+d)),(a+c)-(b+d));
  g=clamp(g/(min(abs(g.x),abs(g.y))+max((a+b+c+d)*.031,.0078)),-8.,8.)*e;
  vec3 A=.5*(px(u-g/6.)+px(u+g/6.)),B=A*.5+.25*(px(u-g*.5)+px(u+g*.5));
  float q=dot(B,L);
  vec3 r=q<lo||q>hi?A:B;
  return r/max(1.-max(r.r,max(r.g,r.b)),.02);
}
void main() {
  vec2 u0=gl_FragCoord.xy/uOut,u=(u0-.5)*mix(.985+.010*sin(uT*.16),1.,uClean)+.5,c=u-.5;
  float far=dot(c,c);
  vec3 s=smooth_(u);
  float split=.35*smoothstep(.10,.45,far)*(1.-uClean);
  s=vec3(mix(s.r,texture(uA,u-c*.0016).r,split),s.g,mix(s.b,texture(uA,u+c*.0016).b,split));
  vec3 b=texture(uB,u).rgb,w=texture(uC,u).rgb;
  float soft=clamp(smoothstep(.22,.52,far)*.22*(1.-uLight)*(1.-uClean)+uCardOn*.8*uDim,0.,1.);
  vec3 a=mix(s,w*1.35,soft);
  float glow=(1.-.75*uLight)*uGlow;
  a+=b*.24*glow+w*vec3(1.10,.84,.74)*.46*glow;
  a+=texture(uD,u).rgb*mix(uP2,uP3,.35)*1.5*glow;
  float leak=n2(vec2(u.x*1.3+uT*.05,uT*.07))*smoothstep(.30,1.05,length(c*vec2(1.5,1.)+vec2(.25*sin(uT*.05),.2)));
  a+=mix(uP2,uP3,.4)*leak*.045*glow*(1.-uBlack);
  a+=mix(uP0,uP1,.6)*.030*glow*(1.-uBlack)*(.6+.8*n2(u*vec2(3.,2.)+vec2(uT*.03,0.)));
  // haze lifts the blacks
  a*=1.-far*mix(mix(1.05,.45,uLight),.12,uClean);
  a=mix(a,a*.30+uP0*.03,uCardOn*(1.-uLight*.4)*uDim);
  a=(a*(2.35*a+.05))/(a*(2.20*a+.66)+.16);
  a=pow(clamp(a,0.,1.),vec3(1./2.2));
  a=mix(a,a*a*(3.-2.*a),.16);
  float g=dot(a,vec3(.3,.59,.11));
  a=mix(vec3(g),a,1.04);
  // quiet the picture behind the small mark and behind the end card, so both stay readable
  {
    vec2 z=vec2(u0.x,1.-u0.y)*uOut/min(uOut.x,uOut.y),q=max(abs(z-vec2(.205,.07))-vec2(.15,.012),0.)/vec2(.20,.11);
    a*=1.-(.50-.28*uClean)*exp(-dot(q,q)*2.)*uMarkOn*(1.-uLight);
    q=max(abs(z-.5*uOut/min(uOut.x,uOut.y)-vec2(0.,.04))-vec2(.33,.07),0.)/vec2(.14,.12);
    a*=1.-.80*exp(-dot(q,q)*2.)*uCardOn*(1.-uLight);
  }
  vec4 m=mix(texture(uMark,vec2(u0.x,1.-u0.y)),texture(uMarkDark,vec2(u0.x,1.-u0.y)),uLight);
  a=a*(1.-m.a*uMarkOn)+m.rgb*uMarkOn;
  vec4 k=texture(uCard,vec2(u0.x,1.-u0.y));
  a=a*(1.-k.a*uCardOn)+k.rgb*uCardOn;
  a+=(grain(uvec3(gl_FragCoord.xy,uint(max(uT,0.)*24.)))-.5)*mix(.018,.008,uClean);
  a*=uFade;
  o=vec4(a,1.);
}
`;
