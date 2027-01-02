const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const read = name => fs.readFileSync(path.join(__dirname, '../dist',name),'utf8');
const source = read('app.js'), html = read('index.html');
for (const input of ['homeQuery','searchInput']) {
  assert.match(html,new RegExp(`<input id="${input}"[^>]*autocomplete="off"`));
}
assert.doesNotMatch(html,/<button[^>]+onclick="openPlayerView\(\)"/);
const calls = [];
const ctx = vm.createContext({
  state:{lists:{searchResults:[]},player:{current:{id:2}}},
  tr:x=>x,trQuality:x=>x,isFavoriteSong:()=>true,fmtDuration:()=> '3:40',cacheSong:()=>{},
  toggleFavorite:s=>calls.push(['like',s.id]),enqueueSingleDownload:s=>calls.push(['download',s.id]),
  playFrom:()=>calls.push('play')
});
vm.runInContext(source.match(/^const esc = .*$/m)[0]+'\n'+source.slice(source.indexOf('function artistLinks('),source.indexOf('const detailTrail')),ctx);
const song = {id:1,artists:[{name:'A & B'},{name:'<test>'}],name:'<song>',album:'Album',vip:true,max_quality:'Hi-Res',duration:220};
ctx.state.lists.searchResults.push(song);
const row = ctx.songRow(song,0,'searchResults');
assert.doesNotMatch(row,/data-track="mv"/);
assert.match(ctx.songRow({...song,mv_id:'14300698'},0,'searchResults'),/class="vip-badge mv-badge" data-track="mv"/);
assert.match(row,/&lt;song&gt;/);
assert.match(row,/&lt;test&gt;/);
assert.equal(row.match(/data-track="artist"/g).length,2);
for (const label of ['Album','VIP','Hi-Res','3:40','aria-pressed="true"']) assert.ok(row.includes(label));
for (const track of ['like','download']) {
  const button = {dataset:{track},closest:()=>({dataset:{row:'0'},parentElement:{id:'searchResults'}})};
  ctx.onTrackAction({target:{closest:()=>button}});
}
assert.deepEqual(calls,[['like',1],['download',1]]);
assert.equal(ctx.state.player.current.id,2);

vm.runInContext(source.slice(source.indexOf('function visibleRange('),source.indexOf('function mountList(')),ctx);
for (const count of [201,1719,10000]) {
  for (const height of [320,760,1440]) {
    for (const step of [56,58]) {
      for (const offset of [-250,0,step*78+5,step*count/2,step*count-height,step*count]) {
        const [lo,hi]=ctx.visibleRange(count,offset,height,step);
        assert.ok(lo>=0 && hi<=count && hi>lo);
        assert.ok(hi-lo<=Math.ceil(height/step)+24);
        assert.ok(lo*step<=Math.max(0,offset));
        assert.ok(hi*step>=Math.min(count*step,offset+height));
      }
    }
  }
}
