const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync('src/client/scripts/99e-pip-sizing.js','utf8'),context);
const {jfPipRatio:ratio,jfPipSize:size}=context;
const drag=context.jfPipDragSpan;
const wide={width:480,height:270};
assert.equal(drag(16/9,wide,64,36,true,true),544);
assert.equal(drag(16/9,wide,36,-64,true,true),480);
assert.equal(drag(9/16,wide,18,32,true,true),512);
assert.equal(drag(9/16,wide,-192,0,true,false),512);
assert.equal(drag(9/16,wide,0,242,false,true),512);
assert.equal(drag(16/9,wide,0,-45,false,true),400);

assert.equal(ratio({videoWidth:360,videoHeight:640},{resolution:'640×360'}),9/16);
assert.equal(ratio({videoWidth:0,videoHeight:0},{resolution:'1080×1920'}),9/16);
assert.equal(ratio(null,{resolution:'1440 x 1080'}),4/3);
for(const value of ['','1920×0','0×720','unknown',undefined])assert.equal(ratio(null,{resolution:value}),16/9);

const frame={innerWidth:420,innerHeight:236,outerWidth:448,outerHeight:284};
let cases=0;
for(const [width,height] of [[1920,1080],[1280,720],[1228,691],[800,600],[390,844],[320,430]]){
  for(const aspect of [16/9,9/16,4/3,1,21/9,2/3]){
    for(const span of [-100,0,260,420,560,750,2000]){
      const dock=size(aspect,span);
      assert(dock.width>=240&&dock.height>=140);
      assert(Math.abs(dock.width-dock.height*aspect)<=(1+aspect)*.5+1e-6);
      const pip=size(aspect,span,{width,height},frame);
      assert(pip.width+28<=width*.8+1&&pip.height+48<=height*.8+1);
      assert((pip.width+27.5)*(pip.height+47.5)<=width*height*.25+1e-6);
      assert(Math.abs(pip.width-pip.height*aspect)<=(1+aspect)*.5+1e-6);
      cases++;
    }
  }
}
console.log('PASS PiP decoded ratio, metadata fallback and',cases,'sizing cases');
