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


if __name__ == '__main__':
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chromium')
        try:
            exercise(browser.new_page())
        finally:
            browser.close()
