for(const [id,op] of [['open','openBrowser'],['native','switchNative']]){
 document.getElementById(id).onclick=()=>window.lunariaDesktop.invoke(op).catch(e=>document.getElementById('state').textContent=e.message);
}
