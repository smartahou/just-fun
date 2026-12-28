"""Exercise the page-world reader and worker validation against disposable X timelines."""
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = 'https://x.com/river/status/123'
HOST = 'https://video.twimg.com/amplify_video/'
HIGH = HOST + '42/vid/1920x1080/a.mp4?tag=12'
LOW = HOST + '42/vid/avc1/640x360/b.mp4'
TWEET = {'rest_id': '123', 'core': {'user_results': {'result': {
    'core': {'screen_name': 'river', 'name': '春水'}, 'privacy': {'protected': False}}}},
    'legacy': {'full_text': '镜头一 https://t.co/abcdef', 'extended_entities': {'media': [
        {'type': 'photo'},
        {'type': 'video', 'media_key': '13_42', 'original_info': {'width': 3840, 'height': 2160},
         'video_info': {'variants': [
             {'content_type': 'application/x-mpegURL', 'url': HOST + '42/pl/list.m3u8'},
             {'content_type': 'video/mp4', 'bit_rate': 2100000, 'url': LOW},
             {'content_type': 'video/mp4', 'bit_rate': 400000, 'url': HIGH},
             {'content_type': 'video/mp4', 'bit_rate': 360000, 'url': HIGH.replace('/a.', '/c.')}
         ]}}]}}}


def exercise(page):
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body="""<!doctype html>
      <article data-testid="tweet"><a href="/river/status/123"><time>now</time></a>
      <video width="200" height="160"></video></article>
      <article data-testid="tweet"><a href="/other/status/222"><time>now</time></a>
      <video width="200" height="160"></video></article>""") if r.request.resource_type == 'document' else r.abort())
    page.goto(URL)
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1] / 'extensions/web-clipper/x.js'))
    page.evaluate("""tweet=>{
      const [article,other]=document.querySelectorAll('article');
      const [video,second]=document.querySelectorAll('video');
      video.poster='https://pbs.twimg.com/amplify_video_thumb/42/img/a.jpg';
      article.__reactFiber$test={return:{memoizedProps:{tweet}}};
      other.__reactFiber$test={memoizedProps:{tweet:{...tweet,rest_id:'222'}}};
      window.tweet=tweet;
      window.media=tweet.legacy.extended_entities.media[1];
      window.capture=(hint='',expected=location.href)=>jfXClips(expected,readXPost(expected,hint));
    }""", TWEET)
    result = page.evaluate('capture()')
    [clip] = result['clips']
    assert clip['urls'] == [HIGH] and clip['width'] == 1920 and clip['height'] == 1080, result
    assert clip['id'] == 'x-123-42' and clip['url'] == URL and clip['title'] == '镜头一', clip
    assert '春水' in clip['author'], clip
    assert page.evaluate("capture('',location.href+'?changed')").get('error')
    assert page.evaluate("""() => {
      history.replaceState(null,'','/home');
      return capture();
    }""").get('error'), 'ambiguous timelines must not select a random video'
    assert page.evaluate("capture('/river/status/123')")['clips'] == [clip]
    assert page.evaluate("""() => {
      Object.defineProperty(document.querySelector('video'),'paused',{value:false});
      return capture();
    }""")['clips'] == [clip]
    page.evaluate("history.replaceState(null,'','/river/status/123/video/1')")
    for flag in ['tweet.core.user_results.result.privacy.protected=true',
                 'media.allow_download_status={allow_download:false}',
                 'media.ext_media_availability={status:"Unavailable"}',
                 'tweet.legacy.exclusive_tweet_results={result:{}}',
                 'tweet.rest_id="456"']:
        result = page.evaluate("() => {const t=structuredClone(tweet);"+flag+""";
          const r=capture();
          Object.assign(tweet,t); window.media=t.legacy.extended_entities.media[1]; return r;
        }""")
        assert not result.get('clips'), (flag, result)
    page.evaluate("""() => {media.video_info.variants=media.video_info.variants.slice(0,3)}""")
    for url in [HIGH.replace('twimg.com', 'twimg.com.example'), HIGH.replace('/42/', '/43/'),
                HIGH.replace('https:', 'http:'), HIGH + '&token=private']:
        value = page.evaluate("url => { media.video_info.variants[2].url=url;return capture() }", url)
        assert not value.get('clips'), value
    page.evaluate("""url=>{
        media.video_info.variants=[{url,content_type:'video/mp4'}];
        document.querySelector('video').src=url;
    }""", LOW)
    assert page.evaluate('capture()')['clips'][0]['urls'] == [LOW]
    page.evaluate("""()=>{media.video_info.variants=[]; document.querySelector('video').src='blob:https://x.com/1'}""")
    assert page.evaluate('capture()').get('error')
    # Player-only props and visibility wrappers appear independently of
    # the full tweet. A quote can have player props with another tweet ID.
    page.evaluate("""tweet=>{
      history.replaceState(null,'','/home');
      const a=document.querySelector('article'),v=a.querySelector('video');
      const wrapper=document.createElement('div');
      wrapper.tabIndex=0;wrapper.setAttribute('role','link');
      a.append(wrapper);wrapper.append(v);
      window.props=a.__reactFiber$test.return.memoizedProps;
      delete props.tweet;
      props.tweetResult={result:{__typename:'TweetWithVisibilityResults',tweet}};
    }""", TWEET)
    assert page.evaluate('capture()').get('clips') == [clip]
    page.evaluate("""()=>{
      props.media=props.tweetResult.result.tweet.legacy.extended_entities.media;
      props.tweetId='123';delete props.tweetResult;
    }""")
    assert page.evaluate("capture('/river/status/123')")['clips'][0]['urls'] == [HIGH]
    page.evaluate("props.tweetId='222'")
    assert page.evaluate("capture('/river/status/123')").get('error')
    page.evaluate("""url=>{
      delete props.tweetId;delete props.media;
      history.replaceState(null,'','/river/status/123');
      const article=document.querySelector('article');
      const video=article.querySelector('video');
      video.src=url;
      for (const id of ['43','44']){
        const wrapper=document.createElement('div');
        wrapper.tabIndex=0;wrapper.setAttribute('role','link');
        if(id==='44')wrapper.innerHTML='<a href="/quote/status/999"><time>now</time></a>';
        const child=video.cloneNode();
        child.src=url.replace('/42/','/'+id+'/');
        child.poster=video.poster.replace('/42/','/'+id+'/');
        wrapper.append(child);article.append(wrapper);
      }
    }""", HIGH)
    direct = page.evaluate('capture()')
    assert [c['id'] for c in direct['clips']] == ['x-123-42', 'x-123-43'], direct
    print('PASS X GraphQL tweet, video bindings, timeline, quality, invalid and restricted sources')


def exercise_x_web(page):
    # Current X-web uses a plain article for the focal post and wrappers
    # with data-href for timeline items. Neither needs a time or test ID.
    status = '2001234567890123456'
    url = 'https://x.com/river/status/' + status
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body="""<!doctype html>
      <article class="group/post">
        <a aria-hidden="true" href="/river/status/2001234567890123456"></a>
        <div dir="auto" class="whitespace-pre-wrap">春水初生</div>
        <video width="220" height="110" src="blob:https://x.com/focal"></video>
        <div role="link" data-slot="embedded-tweet-frame" data-href="/quote/status/333">
          <article><a aria-hidden="true" href="/quote/status/333"></a>
            <video width="200" height="100" poster="https://pbs.twimg.com/amplify_video_thumb/44/img/q.jpg"
              src="https://video.twimg.com/amplify_video/44/vid/3840x2160/q.mp4"></video>
          </article>
        </div>
      </article>
      <div role="link" data-href="/other/status/222">
        <article class="group/post"><video width="200" height="100" src="blob:https://x.com/reply"></video></article>
      </div>""") if r.request.resource_type == 'document' else r.abort())
    page.goto(url)
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1] / 'extensions/web-clipper/x.js'))
    page.evaluate("""([id,low,high])=>{
      const ref=key=>({__ref:key}), refs=(...keys)=>({__refs:keys});
      const key=post=>btoa('Tweet:'+post);
      const records=new Map();
      const environment={getStore:()=>({getSource:()=>({get:k=>records.get(k)})})};
      let fiber={memoizedProps:{value:{environment}}};
      // The provider lives above a deep app shell, beyond the budget
      // used for ordinary post props. Intermediate props also contain
      // unrelated children, which can consume that budget even sooner.
      for(let i=0;i<320;i++)fiber={return:fiber,memoizedProps:{children:[
        {props:{label:'a'}},{props:{label:'b'}},{props:{label:'c'}}]}};
      for(const article of document.querySelectorAll('article'))article.__reactFiber$test=fiber;
      window.focal={rest_id:id,legacy:{entities:{}},core:ref('core'),media_entities2:refs('main')};
      window.privacy={protected:false};
      records.set(key(id),focal);
      records.set('core',{user_results:ref('users')});
      records.set('users',{result:ref('user')});
      records.set('user',{core:ref('profile'),privacy:ref('privacy')});
      records.set('profile',{name:'春水',screen_name:'river'});
      records.set('privacy',privacy);
      // Only the MP4 variants carry the focal attachment ID. The smaller
      // rendition deliberately has a higher bitrate and is listed first.
      records.set('main',{type:'video',video_info:ref('info')});
      records.set('info',{variants:ref('qualities')});
      records.set('qualities',refs('low','high'));
      records.set('low',{content_type:'video/mp4',bitrate:2100000,url:low});
      records.set('high',{content_type:'video/mp4',bitrate:400000,url:high});
      for(const [post,media] of [['222','43'],['333','44']]){
        records.set(key(post),{rest_id:post,media_entities2:refs(media)});
        records.set(media,{type:'video',media_url_https:'https://pbs.twimg.com/amplify_video_thumb/'+media+'/img/a.jpg',
                           video_info:ref('info'+media)});
        records.set('info'+media,{variants:refs('high'+media)});
        records.set('high'+media,{content_type:'video/mp4',url:high.replace('/42/','/'+media+'/')});
      }
      window.capture=(hint='',expected=location.href)=>jfXClips(expected,readXPost(expected,hint));
    }""", [status, LOW, HIGH])
    result = page.evaluate('capture()')
    assert result.get('total') == 1, result
    [clip] = result['clips']
    assert clip['id'] == f'x-{status}-42' and clip['url'] == url and clip['urls'] == [HIGH], clip
    assert page.evaluate('()=>{privacy.protected=true; return capture()}').get('error') == 'restricted'
    assert not page.evaluate("""()=>{
      privacy.protected=false; focal.rest_id='222'; return capture();
    }""").get('clips'), 'a mismatched Relay record must not be imported'
    # Relay may expose only its opaque ID. Never let a matching record
    # key override an explicit conflicting post number.
    encoded = page.evaluate("""id=>{
      focal.__id=focal.id=btoa('Tweet:'+id);
      const wrong=capture();
      delete focal.rest_id;
      const right=capture();
      focal.__id=focal.id=btoa('Tweet:222');
      const mismatch=capture();
      delete focal.__id; delete focal.id;
      return {wrong,right,mismatch};
    }""", status)
    assert not encoded['wrong'].get('clips') and not encoded['mismatch'].get('clips'), encoded
    assert encoded['right'].get('clips') == [clip], encoded
    # On a timeline, the reply wrapper identifies a standalone post.
    # The quote embedded in the first article is not standalone.
    page.evaluate("""id=>{
      focal.rest_id=id;
      history.replaceState(null,'','/home');
    }""", status)
    reply = page.evaluate("capture('/other/status/222')")
    assert [c['id'] for c in reply.get('clips', [])] == ['x-222-43'], reply
    assert not page.evaluate("capture('/quote/status/333')").get('clips')
    print('PASS X-web focal article, timeline wrapper, quoted media exclusion and Relay bindings')


def exercise_x_post_fields(page):
    page.route('**/*', lambda r: r.fulfill(content_type='text/html', body="""<!doctype html>
      <article><a aria-hidden="true" href="/river/status/123"></a>
        <video width="220" height="110" src="blob:https://x.com/focal"></video>
      </article>""") if r.request.resource_type == 'document' else r.abort())
    page.goto(URL)
    page.add_script_tag(path=str(Path(__file__).resolve().parents[1] / 'extensions/web-clipper/x.js'))
    page.evaluate("""tweet=>{
      const video=document.querySelector('video');
      const data={rest_id:tweet.rest_id,core:tweet.core,
        details:{full_text:tweet.legacy.full_text},
        media_entities2:tweet.legacy.extended_entities.media};
      window.props=video.__reactFiber$test={memoizedProps:data};
      window.capture=()=>jfXClips(location.href,readXPost(location.href));
    }""", TWEET)
    result = page.evaluate('capture()')
    assert result.get('total') == 1, result
    [clip] = result['clips']
    assert clip['id'] == 'x-123-42' and clip['title'] == '镜头一' and clip['urls'] == [HIGH], clip
    assert page.evaluate("""()=>{
      const post=props.memoizedProps;
      post.id_str=post.rest_id;
      delete post.rest_id;
      const result=capture();
      post.rest_id=post.id_str;
      delete post.id_str;
      return result;
    }""").get('clips') == [clip]
    # Child props on the surrounding card must not starve the player.
    assert page.evaluate("""()=>{
      let fiber={};
      for(let i=0;i<150;i++)fiber={return:fiber,memoizedProps:{
        children:Array.from({length:5},()=>({props:{}}))}};
      document.querySelector('article').__reactFiber$test=fiber;
      return capture();
    }""").get('clips') == [clip]
    assert page.evaluate("""()=>{
      props.memoizedProps.core.user_results.result.privacy.protected=true;
      return capture();
    }""").get('error') == 'restricted'
    assert not page.evaluate("""()=>{
      props.memoizedProps.core.user_results.result.privacy.protected=false;
      props.memoizedProps.rest_id='222';
      return capture();
    }""").get('clips')
    print('PASS X post with direct media_entities2 props, no legacy, protected author and wrong post')


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        try:
            exercise(browser.new_page())
            exercise_x_web(browser.new_page())
            exercise_x_post_fields(browser.new_page())
        finally:
            browser.close()
