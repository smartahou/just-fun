#!/usr/bin/env node
'use strict';
// Continuous video speed mapping, exact preset positions and independent audio options.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const audio=read('src/client/scripts/20-audio-controls.js');
const player=read('src/client/scripts/50-video-playback.js');
const timeline=read('src/client/scripts/95-annotations.js');
const markup=read('src/client/scripts/60-video-tools.js');
const styles=read('src/client/styles/30-overrides.css');
const audioMatch=audio.match(/const AUDIO_SPEED_OPTIONS\s*=\s*(\[[^\]]+\]);/);
const videoMatch=player.match(/const JF_VIDEO_SPEED_OPTIONS\s*=\s*(\[[^\]]+\]);/);
assert(audioMatch&&videoMatch,'audio and video speed lists exist');
const audioOptions=vm.runInNewContext(audioMatch[1]);
const videoOptions=vm.runInNewContext(videoMatch[1]);
for(const [name,options] of [['audio',audioOptions],['video',videoOptions]]){
  assert(options.includes(0.25),name+' includes 0.25x');
  assert(options.includes(0.5),name+' includes 0.5x');
  assert(options.includes(1),name+' includes normal 1x');
  assert.equal(new Set(options).size,options.length,'no duplicate speeds');
  assert(options.every(x=>Number.isFinite(x)&&x>=0.25&&x<=2));
}
assert(audioOptions.includes(1.75),'preserve audio 1.75x');
assert(videoOptions.includes(1.25)&&videoOptions.includes(1.5),'preserve video speeds');
assert(audio.includes('AUDIO_SPEED_OPTIONS.map(rate=>'),'audio popup unchanged');
assert(audio.includes('AUDIO_SPEED_OPTIONS.includes(savedRate)'),'saved audio speed restored');
assert(markup.includes('class="jfTimelineRate"')&&markup.includes('aria-expanded="false"'));
assert(timeline.includes('JF_VIDEO_SPEED_OPTIONS.map('),'preserve exact speed shortcuts');
assert(styles.includes('.jfRatePopup'),'floating speed controls styled');
const mapping=player.slice(player.indexOf('const JF_VIDEO_RATE_MIN'),player.indexOf('function jfVideoRateRange'));
const {rate,pos}=vm.runInNewContext(mapping+'\n;({rate:jfVideoRateOf,pos:jfVideoRatePosition})',{JF_VIDEO_SPEED_OPTIONS:videoOptions});
assert.equal(rate(0),0.0625);
assert.equal(rate(800),1);
assert.equal(rate(1000),2);
for(const v of videoOptions)assert.equal(rate(pos(v)),v,'preset has an exact slider position');
for(let i=1;i<=1000;i++){
  assert(rate(i)>rate(i-1),'continuous, monotonic slow motion');
  assert.equal(pos(rate(i)),i,'position roundtrip');
}
assert.equal(rate(-1),0.0625);
assert.equal(rate(1001),2);
assert.equal(pos(0),0);
assert.equal(pos(10),1000);
console.log('PASS 1001 video rate positions, exact shortcuts and existing audio speeds');
