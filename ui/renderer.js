const $=id=>document.getElementById(id);
const api=window.hls;
$('new').onclick=()=>api.newTab();
$('back').onclick=()=>api.back();
$('forward').onclick=()=>api.forward();
$('reload').onclick=()=>api.reload();
$('address').onsubmit=e=>{e.preventDefault();api.go($('url').value);};
api.onTabs(({active,tabs})=>{
 $('tabs').replaceChildren();
 for(const tab of tabs){
  const item=document.createElement('div');item.className='tab'+(tab.id===active?' active':'');
  const label=document.createElement('button');label.textContent=tab.title;label.onclick=()=>api.selectTab(tab.id);
  const close=document.createElement('button');close.textContent='×';close.onclick=()=>api.closeTab(tab.id);
  item.append(label,close);$('tabs').append(item);
  if(tab.id===active&&document.activeElement!==$('url'))$('url').value=tab.url.startsWith('file:')?'':tab.url;
 }
});
const dark=matchMedia('(prefers-color-scheme: dark)');
function theme(){document.body.classList.toggle('night', (localStorage.getItem('theme')||'auto')==='auto'?dark.matches:localStorage.getItem('theme')==='night');}
$('night').onclick=()=>{localStorage.setItem('theme',document.body.classList.contains('night')?'day':'night');theme();};
dark.addEventListener('change',theme);theme();
$('pixel').onclick=()=>document.body.classList.toggle('pixel');
