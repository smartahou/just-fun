// The catalog keeps its original string field. Only the ideographic comma
// separates people, so names such as "Lee, Alex" survive a round trip.
function jfCreatorNames(value){
  const text=String(value||'').trim();
  if(!text)return [];
  if(!text.includes('、'))return [text];
  return [...new Set(text.split('、').map(name=>name.trim()).filter(Boolean))];
}

function jfRenameCreator(item,from,to){
  const value=item.creator;
  if(!value)return value;
  // Preserve the existing whole-credit rename on non-video media.
  if(item.kind!=='video'||!String(value).includes('、'))return String(value).trim()===from?to:value;
  const names=jfCreatorNames(value);
  if(!names.includes(from))return value;
  return [...new Set(names.map(name=>name===from?to:name))].join('、');
}
