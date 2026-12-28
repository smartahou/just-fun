"""Public X widget, current status layout and video renditions. Offline only."""
from pathlib import Path
from playwright.sync_api import sync_playwright

POST = '1900123456789012345'
VIDEO = '1900123456789012222'
ROOT = 'https://platform.twitter.com/embed/Tweet.html'
EMBED = ROOT + '?id=' + POST + '&dnt=true'
URL = 'https://x.com/river/status/' + POST
SRC = 'https://video.twimg.com/amplify_video/' + VIDEO + '/vid/avc1/'
FOUR_K = SRC + '3840x2160/movie.mp4'
ITEM = {'type': 'video', 'media_url_https': 'https://pbs.twimg.com/amplify_video_thumb/' + VIDEO + '/img/a.jpg',
        'ext_media_availability': {'status': 'Available'}, 'video_info': {'duration_millis': 92500, 'variants': [
            {'content_type': 'application/x-mpegURL', 'url': 'https://video.twimg.com/amplify_video/' + VIDEO + '/pl/m.m3u8'},
            *[{'content_type': 'video/mp4', 'bitrate': rate, 'url': SRC + size + '/movie.mp4'}
              for size, rate in [('480x270', 256000), ('640x360', 832000), ('1280x720', 2176000),
                                 ('1920x1080', 10368000), ('3840x2160', 25128000)]]]}}
DATA = {'__typename': 'Tweet', 'id_str': POST, 'text': '花园记录', 'user': {'screen_name': 'river', 'name': '春水'},
        'entities': {'media': [{'type': 'photo'}]}, 'mediaDetails': [ITEM]}


def run(page):
    page.route('**/*', lambda route: route.fulfill(content_type='text/html', body=f"""<!doctype html>
      <article class="group/post">
        <a aria-hidden="true" href="{URL}"></a>
        <div class="whitespace-pre-wrap" dir="auto">x</div>
        <div data-testid="videoComponent" style="height:330px"></div>
      </article>"""))
    for address in (EMBED, URL):
        page.goto(address)
        page.add_script_tag(path=str(Path(__file__).resolve().parents[1] / 'extensions/web-clipper/x.js'))
        page.evaluate("""tweet=>{
          window.tweet=tweet;
          window.article=document.querySelector('article');
          let f=article.__reactFiber$demo={};
          for(let i=0;i<20;i++)f=f.return={};
          f.memoizedProps={tweet};
          window.capture=()=>jfXClips(location.href,readXPost(location.href));
        }""", DATA)
        expected = {'id': 'x-' + POST + '-' + VIDEO, 'url': URL, 'urls': [FOUR_K],
                    'width': 3840, 'height': 2160, 'bitrate': 25128000}
        result = page.evaluate('capture()')
        assert len(result.get('clips', [])) == 1 and expected.items() <= result['clips'][0].items(), result
        page.evaluate('tweet.mediaDetails[0].ext_media_availability.status="Unavailable"')
        assert page.evaluate('capture()').get('error') == 'restricted'
        page.evaluate('tweet.mediaDetails[0].ext_media_availability.status="Available"')
        page.evaluate("tweet.id_str='998'")
        assert not page.evaluate('capture()').get('clips')
        if address == EMBED:
            for bad in [ROOT+'?id=1&id=2', ROOT+'?id=abc', ROOT+'/suffix?id=1',
                        'https://platform.twitter.com.evil.test/embed/Tweet.html?id=1']:
                assert not page.evaluate('url=>jfXPage(url)', bad)
        else:
            # No test IDs, unlinked time or visible player is required for a
            # mounted detail with an exact post ID and its own variant list.
            page.evaluate("""post=>{
              article.innerHTML='<div style="height:900px">long caption</div>';
              tweet.id_str=post; tweet.media_entities2=tweet.mediaDetails;delete tweet.mediaDetails;
              delete tweet.media_entities2[0].media_url_https;
            }""", POST)
            assert page.evaluate('capture()')['clips'][0]['urls'] == [FOUR_K]
            page.evaluate("tweet.media_entities2[0].video_info.variants[1].url=tweet.media_entities2[0].video_info.variants[1].url.replace('"+VIDEO+"','993')")
            assert not page.evaluate('capture()').get('clips'), 'ambiguous attachment IDs'
    print('PASS X public preview, 4K selection, exact attachment binding, restricted and mismatched posts')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chromium')
        try:
            run(browser.new_page())
        finally:
            browser.close()
