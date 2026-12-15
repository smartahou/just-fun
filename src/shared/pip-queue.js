function jfPipNextIndex(length,index,direction,mode,random=Math.random){
  if(!Number.isInteger(length)||length<1||index<0||index>=length)return -1;
  if(direction===0&&mode==='loop')return index;
  if(mode==='random'&&direction>=0&&length>1)return (index+1+Math.floor(random()*(length-1)))%length;
  return (index+(direction<0?-1:1)+length)%length;
}
