// Share the same single-video parser between the MV3 worker and action panel.
// Never forward playlists, timestamps, share tokens, player data or media URLs.
const jfYouTubeHosts=['www.youtube.com','youtube.com','m.youtube.com','youtu.be',
  'www.youtube-nocookie.com','youtube-nocookie.com'];
function jfYouTubePage(raw){
  let page;
  try{page=new URL(raw);}catch{return null;}
  if(!jfYouTubeHosts.includes(page.hostname))return null;
  if(page.protocol!=='https:'||page.username||page.password||page.port)return {};
  const path=page.pathname;
  let id;
  if(page.hostname==='youtu.be')id=/^\/([^/]+)\/?$/.exec(path)?.[1];
  else if(page.hostname.endsWith('youtube-nocookie.com'))id=/^\/embed\/([^/]+)\/?$/.exec(path)?.[1];
  else if(/^\/watch\/?$/.test(path)){
    const videos=page.searchParams.getAll('v');
    if(videos.length===1)id=videos[0];
  }else id=/^\/(?:shorts|embed|live)\/([^/]+)\/?$/.exec(path)?.[1];
  if(!/^[\w-]{11}$/.test(id||''))return {};
  return {id:'yt-'+id,url:'https://www.youtube.com/watch?v='+id};
}
