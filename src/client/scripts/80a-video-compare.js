
// Hold only the two requested frames. Long reads always require a separate click.
(()=>{
  const open=document.getElementById('jfCompareVideos');
  const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
  const bytes=n=>{
    const i=n>=2**30?3:n>=2**20?2:n>=1024?1:0;
    return (n/1024**i).toLocaleString('zh-CN',{maximumFractionDigits:2})+' '+['B','KiB','MiB','GiB'][i];
  };
  const rate=n=>n>0?(n>=1e6?(n/1e6).toFixed(2)+' Mbps':Math.round(n/1000)+' kbps'):'未知';
  const clock=n=>{
    const ms=Math.round(n*1000),pad=x=>String(x).padStart(2,'0');
    return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60].map(pad).join(':')+'.'+String(ms%1000).padStart(3,'0');
  };
  const color=v=>v.dolby?'Dolby Vision':v.transfer==='smpte2084'?'HDR · PQ':v.transfer==='arib-std-b67'?'HDR · HLG':v.transfer||'未知';
  const language={chi:'中文',zho:'中文',cmn:'普通话',yue:'粤语',eng:'英语',jpn:'日语',kor:'韩语',fre:'法语',fra:'法语',spa:'西语',und:''};
  const join=values=>values.filter(Boolean).join(' · ');
  function describe(track){
    return join([Object.hasOwn(language,track.language)?language[track.language]:track.language,
      track.title,track.codec.toUpperCase(),({mono:'单声道',stereo:'立体声'})[track.channels]||track.channels,
      track.sampleRate?track.sampleRate/1000+' kHz':'',track.rate?rate(track.rate):'',
      track.default?'默认':'',track.forced?'强制':'',track.comment?'解说':'',track.hearingImpaired?'听障':'']);
  }
  function showTable(table,items,results){
    const rows=[];
    const row=(label,fn,title='')=>{
      const values=items.map(fn);
      rows.push('<tr'+(values[0]!==values[1]?' class="different"':'')+'><th scope="row" title="'+esc(title)+'">'+label+'</th>'+
        values.map(value=>'<td>'+esc(value||'—')+'</td>').join('')+'</tr>');
    };
    row('文件',x=>join([x.container,bytes(x.size)]));
    row('时长',x=>x.duration?clock(x.duration):'未知');
    row('画面',({video:v})=>v.width+' × '+v.height+(v.rotation?' · '+v.rotation+'°':''));
    row('帧率',({video:v})=>v.fps?+v.fps.toFixed(3)+' fps':'未知');
    row('编码',({video:v})=>join([v.codec.toUpperCase(),v.profile]));
    row('位深',({video:v})=>join([v.depth?v.depth+' bit':'',v.pix]));
    row('色彩',({video:v})=>join([color(v),v.primaries,v.range==='tv'?'有限范围':v.range==='pc'?'全范围':v.range]));
    row('视频码率',x=>rate(x.video.rate),results?'主视频包总比特数 ÷ 画面时长':'视频轨报告值，未知时可核对全片');
    if(results){
      const sums=results.map(tracks=>{
        const sizes={video:0,audio:0,subtitle:0};
        for(const t of tracks)sizes[t.kind]+=t.bytes;
        return sizes;
      });
      row('视频数据',(_,i)=>bytes(sums[i].video));
      if(sums.some(s=>s.audio))row('音频数据',(_,i)=>bytes(sums[i].audio));
      if(sums.some(s=>s.subtitle))row('字幕数据',(_,i)=>bytes(sums[i].subtitle));
    }
    for(const [key,name] of [['audio','音轨'],['subtitles','字幕']]){
      const n=Math.max(...items.map(x=>x[key].length));
      for(let i=0;i<Math.max(1,n);i++)row(name+(n>1?' '+(i+1):''),x=>x[key][i]?describe(x[key][i]):'无');
    }
    if(items.some(x=>x.chapters))row('章节',x=>String(x.chapters));
    if(items.some(x=>x.other))row('其他流',x=>String(x.other),'包含封面、附件、附加视频或数据流，未逐包核对');
    table.innerHTML='<thead><tr><th>参数</th><th scope="col">A</th><th scope="col">B</th></tr></thead><tbody>'+rows.join('')+'</tbody>';
  }

  function verdict([a,b],results){
    const x=a.video,y=b.video;
    const delta=Math.abs(a.size-b.size);
    const saving=delta?(a.size<b.size?'A':'B')+' 少占 '+bytes(delta):'体积相同';
    const extras=['audio','subtitles'].map((k,i)=>{
      const diff=a[k].length-b[k].length;
      return diff?(diff>0?'A':'B')+' 多 '+Math.abs(diff)+' 条'+(i?'字幕':'音轨'):'';
    }).filter(Boolean);
    const displayMatch=['width','height','rotation','sar','transfer','primaries','matrix','range','dolby'].every(k=>x[k]===y[k]);
    const fpsMatch=x.fps&&y.fps&&Math.abs(x.fps-y.fps)<.01;
    if(results){
      const [p,q]=results;
      if(p[0].payload===q[0].payload&&x.codec===y.codec){
        if(!displayMatch||p[0].timing!==q[0].timing)
          return ['主视频编码数据相同','显示参数或时间戳不同，检查色彩与音画同步'];
        if(extras.length)return ['主视频数据相同',join([...extras,saving])];
        const same=p.length===q.length&&p.every((t,i)=>t.packets&&t.kind===q[i].kind&&t.payload===q[i].payload&&t.timing===q[i].timing);
        if(!same)return ['主视频数据相同','音轨或字幕数据不同，按语言、音质和字幕选'];
        if(a.other||b.other||a.chapters||b.chapters||
          ['audio','subtitles'].some(k=>a[k].some((t,i)=>describe(t)!==describe(b[k][i]))))
          return ['主视频数据相同','还需核对轨道标记、附件或章节'];
        return ['已核对的轨道数据一致',delta?'想省空间可留 '+(a.size<b.size?'A':'B')+'，节省 '+bytes(delta):'按封装兼容性选择'];
      }
    }
    const label=results?'主视频编码数据不同':'尚未核对全片';
    if(Math.abs(a.duration-b.duration)>1)return ['时长不同','先确认剪辑版本，再对齐画面'];
    if(!displayMatch||!fpsMatch)return [label,'画面规格不同，先检查色彩、帧率与画幅'];
    if(extras.length)return [label,join(extras)+'，文件大小包含这些轨道'];
    if(x.codec===y.codec&&x.pix===y.pix&&x.rate&&y.rate){
      const percent=Math.round((Math.max(x.rate,y.rate)/Math.min(x.rate,y.rate)-1)*100);
      if(percent>=5)return [label,(x.rate>y.rate?'A':'B')+' 视频码率高 '+percent+'%，放大看纹理和暗部，肉眼无差别时可优先省空间'];
    }
    return [label,join([saving,x.codec!==y.codec?'编码不同，不能直接比码率':'拖动分界线对照细节'])];
  }

  function stageControls(d){
    const stage=d.querySelector('.jfCmpStage'),canvas=stage.querySelector('canvas');
    const cut=d.querySelector('#jfCmpCut'),zoom=d.querySelector('#jfCmpZoom');
    const diff=d.querySelector('#jfCmpDiff');
    const ctx=canvas.getContext('2d',{alpha:false});
    let images=[],factor=1,cx=.5,cy=.5,drag,difference=false;
    function draw(){
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w||!h||!images.length)return;
      const pixel=Math.min(devicePixelRatio||1,2);
      if(canvas.width!==Math.round(w*pixel)||canvas.height!==Math.round(h*pixel)){
        canvas.width=Math.round(w*pixel);
        canvas.height=Math.round(h*pixel);
      }
      ctx.setTransform(pixel,0,0,pixel,0,0);
      ctx.fillStyle=difference?'#000':'#04070e';
      ctx.fillRect(0,0,w,h);
      const x=w*Number(cut.value)/100;
      images.forEach((img,i)=>{
        const scale=Math.min(w/img.width,h/img.height)*factor;
        const width=img.width*scale,height=img.height*scale;
        const left=width<=w?(w-width)/2:clamp(w/2-cx*width,w-width,0);
        const top=height<=h?(h-height)/2:clamp(h/2-cy*height,h-height,0);
        ctx.save();
        if(difference){
          if(i)ctx.globalCompositeOperation='difference';
        }else{
          ctx.beginPath();ctx.rect(i?x:0,0,i?w-x:x,h);ctx.clip();
        }
        ctx.imageSmoothingEnabled=scale<1.5;
        ctx.imageSmoothingQuality='high';
        ctx.drawImage(img,left,top,width,height);
        ctx.restore();
      });
    }
    const resize=new ResizeObserver(draw);
    resize.observe(stage);
    function split(){
      stage.style.setProperty('--cut',cut.value+'%');
      cut.setAttribute('aria-valuetext','左侧 A '+cut.value+'%，右侧 B '+(100-cut.value)+'%');
      draw();
    }
    cut.oninput=split;
    function setDifference(enabled){
      difference=enabled;
      cut.disabled=enabled;
      diff.setAttribute('aria-pressed',String(enabled));
      stage.classList.toggle('difference',enabled);
      d.querySelector('.jfCmpHint').hidden=enabled;
      d.querySelector('.jfCmpDiffHint').hidden=!enabled;
    }
    diff.onclick=()=>{setDifference(!difference);draw();};
    for(const btn of stage.querySelectorAll('button')){
      btn.onclick=()=>{
        cut.value=!difference&&cut.value===btn.value?'50':btn.value;
        setDifference(false);
        split();
      };
    }
    zoom.onclick=()=>{
      factor=factor===8?1:factor*2;
      zoom.querySelector('span').textContent=factor+'×';
      zoom.setAttribute('aria-label','缩放画面，当前 '+factor+' 倍');
      if(factor===1)cx=cy=.5;
      stage.classList.toggle('zoomed',factor>1);
      draw();
    };
    stage.onpointerdown=e=>{
      if(!images.length||e.target.closest('button')||e.button!==0)return;
      const rect=stage.getBoundingClientRect();
      const x=e.clientX-rect.left,pan=difference||(factor>1&&Math.abs(x-rect.width*cut.value/100)>22);
      const img=images[0],s=Math.min(rect.width/img.width,rect.height/img.height)*factor;
      drag={pan,x:e.clientX,y:e.clientY,cx,cy,w:s*img.width,h:s*img.height,id:e.pointerId};
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      if(!difference)cut.focus({preventScroll:true});
      stage.onpointermove(e);
    };
    stage.onpointermove=e=>{
      if(!drag||drag.id!==e.pointerId)return;
      const rect=stage.getBoundingClientRect();
      if(drag.pan){
        const rx=Math.min(.5,rect.width/(2*drag.w)),ry=Math.min(.5,rect.height/(2*drag.h));
        cx=clamp(drag.cx-(e.clientX-drag.x)/drag.w,rx,1-rx);
        cy=clamp(drag.cy-(e.clientY-drag.y)/drag.h,ry,1-ry);
        draw();
      }else{
        cut.value=clamp((e.clientX-rect.left)/rect.width*100,0,100);
        split();
      }
    };
    stage.onlostpointercapture=()=>{drag=null;};
    split();
    function clear(){for(const img of images)img.close();images=[];}
    return {
      update(pair){clear();images=pair;draw();},
      dispose(){resize.disconnect();clear();canvas.width=canvas.height=0;}
    };
  }

  const post=async(data,signal)=>{
    const response=await fetch('/api/video-compare',{method:'POST',signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if(!response.ok)throw new Error((await response.json()).error||'读取失败');
    return response;
  };
  async function verify(keys,revisions,signal,update){
    const response=await post({action:'verify',keys,revisions},signal);
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer='';
    for(;;){
      const {value,done}=await reader.read();
      if(done)throw new Error('校验中断，请重试');
      const lines=(buffer+value).split('\n');
      buffer=lines.pop();
      for(const line of lines){
        const msg=JSON.parse(line);
        if(msg.error)throw new Error(msg.error);
        if(msg.results)return msg.results;
        update(msg);
      }
    }
  }

  const iconButton=(name,label,id)=>'<button type="button" title="'+label+'" aria-label="'+label+'" id="'+id+'">'+studioIcon(name)+'</button>';
  open.onclick=async()=>{
    const keys=[...mediaSelectedKeys];
    const files=keys.map(key=>allItems.find(x=>x.key===key));
    if(keys.length!==2||files.some(x=>x?.kind!=='video')||document.querySelector('#jfVideoCompare'))return;
    const d=document.createElement('dialog');
    d.id='jfVideoCompare';
    d.setAttribute('aria-label','影片对比');
    d.innerHTML=`
      <div class="jfCmpTop">
        ${open.innerHTML}<strong>影片对比</strong>
        <button type="button" id="jfCmpVerify" title="逐包核对主视频、音轨和内封字幕，读取两份文件，不改原片" disabled>${studioIcon('select')}<span>核对全片</span></button>
        ${iconButton('close','关闭','jfCmpClose')}
      </div>
      <div class="jfCmpNames"></div>
      <div class="jfCmpAdvice" role="status"><strong>正在读取影片参数…</strong><span></span></div>
      <div class="jfCmpBody" hidden>
        <div class="jfCmpMedia">
          <div class="jfCmpStage">
            <canvas aria-hidden="true"></canvas>
            <input id="jfCmpCut" aria-label="画面对比分界线" type="range" min="0" max="100" value="50">
            <i aria-hidden="true"><b>‹ ›</b></i>
            <button type="button" value="100" title="单看 A / 恢复对比" aria-label="单看 A 或恢复对比">A</button>
            <button type="button" value="0" title="单看 B / 恢复对比" aria-label="单看 B 或恢复对比">B</button>
            <span class="jfCmpLoading" role="status">正在取帧…</span>
          </div>
          <div class="jfCmpSeek">
            <input type="range" min="0" value="0" step="0.000001" aria-label="对比时间" id="jfCmpTime">
            <output for="jfCmpTime"></output>
            <button type="button" id="jfCmpDiff" aria-label="画面差异" title="画面差异" aria-pressed="false">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="8.5" cy="12" r="7"/><circle cx="15.5" cy="12" r="7"/><path fill="currentColor" stroke="none" d="M12 6a7 7 0 0 1 0 12 7 7 0 0 1 0-12"/></svg>
            </button>
            <button type="button" id="jfCmpZoom" title="放大后拖动画面，拖动中线对比" aria-label="缩放画面，当前 1 倍">${studioIcon('magnify')}<span>1×</span></button>
          </div>
          <div class="jfCmpAdjust">
            ${iconButton('minus','两边后退一帧','jfCmpPrev')}
            <span>逐帧</span>
            ${iconButton('plus','两边前进一帧','jfCmpNext')}
            <label for="jfCmpOffset">B 偏移 (秒)</label>
            ${iconButton('minus','B 后退一帧','jfCmpEarlier')}
            <input type="number" value="0" step="any" id="jfCmpOffset" aria-label="B 偏移秒数" title="B 相对 A 的秒数">
            ${iconButton('plus','B 前进一帧','jfCmpLater')}
          </div>
          <div class="jfCmpHint"></div>
          <div class="jfCmpDiffHint" hidden>预览差异放大 4 倍。越亮差异越大，画面错位也会发亮。</div>
        </div>
        <div class="jfCmpInfo"><table aria-label="影片参数对照"></table></div>
      </div>`;
    const $=selector=>d.querySelector(selector);
    files.forEach((item,i)=>{
      const row=document.createElement('div');
      const name=unifiedMediaName(item);
      const location=[(item.relativeDir||'').replace(/^source\//,''),item.originalName].filter(Boolean).join('/');
      row.innerHTML='<b>'+(i?'B':'A')+'</b><div><strong>'+esc(name)+'</strong>'+
        (location&&name!==location?'<small>'+esc(location)+'</small>':'')+'</div>';
      row.title=location;
      $('.jfCmpNames').append(row);
    });
    const life=new AbortController();
    let current,job,timer;
    const frames=stageControls(d);
    const check=$('#jfCmpVerify'),label=check.querySelector('span');
    function say(title,detail=''){
      $('.jfCmpAdvice strong').textContent=title;
      $('.jfCmpAdvice span').textContent=detail;
    }
    $('#jfCmpClose').onclick=()=>d.close();
    d.onclose=()=>{
      life.abort();current?.abort();job?.abort();clearTimeout(timer);
      frames.dispose();d.remove();
      open.focus({preventScroll:true});
    };
    document.body.append(d);
    d.showModal();
    let items;
    try{
      const response=await post({action:'inspect',keys},life.signal);
      items=(await response.json()).items;
    }catch(error){say(error.message);return;}
    if(!d.open)return;
    const revisions=items.map(x=>x.revision);
    const table=$('table'),time=$('#jfCmpTime'),offset=$('#jfCmpOffset'),loading=$('.jfCmpLoading');
    $('.jfCmpBody').hidden=false;
    showTable(table,items);
    say(...verdict(items));
    check.disabled=false;

    const ends=items.map(x=>Math.max(0,x.duration-1/(x.video.fps||24)));
    const both=Math.min(...ends);
    time.max=both;
    time.value=both*.35;
    const hdr=items.some(x=>x.video.dolby||['smpte2084','arib-std-b67'].includes(x.video.transfer));
    $('.jfCmpHint').textContent=hdr?'HDR 预览仅供对照细节，色彩请用原片确认。':'拖动分界线，点 A / B 单看。若动作错位，可微调 B。';
    function seek(delay=0){
      clearTimeout(timer);
      current?.abort();
      const controller=current=new AbortController();
      const {signal}=controller;
      const t=Number(time.value);
      const second=clamp(t+(Number(offset.value)||0),0,ends[1]);
      $('output').textContent=clock(t);
      time.setAttribute('aria-valuetext',clock(t));
      loading.hidden=false;
      loading.textContent='正在取帧…';
      timer=setTimeout(async()=>{
        const images=[];
        try{
          await Promise.all(keys.map(async(key,i)=>{
            const r=await post({action:'frame',keys:[key],revisions:[revisions[i]],time:i?second:t},signal);
            const img=await createImageBitmap(await r.blob());
            if(signal.aborted)img.close();
            else images[i]=img;
          }));
          if(signal.aborted)return;
          frames.update(images);
          loading.hidden=true;
        }catch(error){
          if(!signal.aborted)loading.textContent=error.message;
          controller.abort();
        }finally{
          if(signal.aborted)for(const img of images)img?.close();
        }
      },delay);
    }
    function adjust(value){
      const t=Number(time.value);
      offset.value=Number(clamp(value,-t,ends[1]-t).toFixed(6));
      time.min=Math.max(0,-Number(offset.value));
      time.max=Math.min(ends[0],ends[1]-Number(offset.value));
      seek(90);
    }
    time.oninput=()=>seek(140);
    time.onchange=()=>seek();
    time.onkeydown=e=>{
      const seconds={ArrowLeft:-1/(items[0].video.fps||24),ArrowRight:1/(items[0].video.fps||24),ArrowUp:5,ArrowDown:-5}[e.key];
      if(!seconds)return;
      e.preventDefault();
      time.value=Number(time.value)+seconds;
      seek(80);
    };
    offset.onchange=()=>adjust(Number(offset.value)||0);
    for(const [id,step] of [['Prev',-1],['Next',1]]){
      $('#jfCmp'+id).onclick=()=>{time.value=Number(time.value)+step/(items[0].video.fps||24);seek(80);};
    }
    $('#jfCmpEarlier').onclick=()=>adjust(Number(offset.value)-1/(items[1].video.fps||24));
    $('#jfCmpLater').onclick=()=>adjust(Number(offset.value)+1/(items[1].video.fps||24));
    seek();

    check.onclick=async()=>{
      if(job){job.abort();return;}
      job=new AbortController();
      check.title='停止核对';
      check.setAttribute('aria-label','停止核对');
      label.textContent='停止';
      say('正在核对全片','逐包读取，不修改原文件');
      try{
        const results=await verify(keys,revisions,job.signal,({index,seconds})=>{
          const pct=Math.floor(50*(index+clamp(seconds/(items[index].duration||1),0,.99)));
          label.textContent='停止 · '+pct+'%';
        });
        job.signal.throwIfAborted();
        results.forEach((tracks,i)=>{
          const item=items[i];
          const meta=[item.video,...item.audio,...item.subtitles];
          if(tracks.length!==meta.length||tracks.some((t,j)=>t.kind!==(j===0?'video':j<=item.audio.length?'audio':'subtitle')))
            throw new Error('轨道信息已变化，请重新打开对比');
          if(item.duration-tracks[0].seconds>Math.max(2,item.duration*.02))
            throw new Error('读取的视频明显短于标注时长，请检查片尾是否完整');
        });
        results.forEach((tracks,i)=>{
          const item=items[i],video=tracks[0];
          item.video.rate=video.seconds>0?8*video.bytes/video.seconds:0;
          item.audio.forEach((a,j)=>{
            const track=tracks[1+j];
            if(track.seconds>0)a.rate=8*track.bytes/track.seconds;
          });
        });
        showTable(table,items,results);
        say(...verdict(items,results));
        label.textContent='已核对';
        check.title='已核对主视频、音轨与内封字幕的编码数据，不含封面、附件和外部文件';
        check.setAttribute('aria-label',check.title);
        check.disabled=true;
      }catch(error){
        if(job.signal.aborted)say(...verdict(items));
        else say('未能完成核对',error.message);
        check.removeAttribute('aria-label');
        label.textContent='核对全片';
        check.title='重新核对';
      }finally{job=null;}
    };
  };
})();
