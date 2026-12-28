export const shell = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Traffic · The Blue Board</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f1f5fa;color:#102a4c;font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
header{background:#09234a;color:white;border-bottom:4px solid #388aff}
main,header div{width:min(1080px,94%);margin:auto;padding:22px 0}
header div,nav,.row,.legend{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
header b,.label{font-size:11px;letter-spacing:.14em;text-transform:uppercase} header span{font-size:13px;color:#b8d6ff}
h1{font-size:clamp(26px,4vw,38px);letter-spacing:-.04em;line-height:1.15;margin:0 0 8px}
h2{font-size:17px;margin:0 0 12px;letter-spacing:-.02em}
nav{justify-content:flex-start;gap:4px}a{background:white;border:1px solid #cfdaea;border-radius:8px;color:#174a8b;padding:7px 12px;text-decoration:none;font-weight:600;font-size:13px}
a[aria-current],a:hover{background:#154d9a;color:white}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin:14px 0}
.cards{grid-template-columns:repeat(4,minmax(0,1fr))}
section,article{background:white;border:1px solid #dbe4ef;border-radius:14px;padding:18px;min-width:0}
article strong{display:block;font-size:clamp(22px,3.2vw,34px);line-height:1.5;letter-spacing:-.04em}
small,p,.label,.legend{color:#526882;font-size:13px}p{margin:6px 0}.label{letter-spacing:.04em;font-weight:600}
.note{margin:15px 0;border-left:4px solid #216de3;padding:12px 15px;background:#e3eeff}.warn{color:#813a06;background:#fff2d6;border-color:#ec9306}
.line{display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid #edf1f6;overflow-wrap:anywhere}
.plot{height:155px;display:flex;gap:3px;align-items:end;background:repeating-linear-gradient(0deg,#e9eff7 0 1px,transparent 1px 25%);margin-top:14px}
.bar{flex:1;display:flex;flex-direction:column-reverse;justify-content:start;min-width:0;height:100%}
.bar span{display:block}.bar:focus{outline:2px solid #164884}
.legend{justify-content:start;margin-top:8px}.legend b:before{content:'';display:inline-block;background:var(--ink);width:10px;height:10px;border-radius:3px;margin-right:6px}
details{margin-top:10px}summary{cursor:pointer;color:#195399;font-weight:600}
table{border-collapse:collapse;width:100%;font-size:14px}td,th{padding:8px 0;text-align:right;border-bottom:1px solid #edf1f6}
td:first-child,th:first-child{text-align:left}td:not(:first-child){padding-left:6px}
@media(max-width:720px){.grid{grid-template-columns:1fr;gap:10px}.cards{grid-template-columns:repeat(2,minmax(0,1fr))}article,section{padding:13px}.plot{gap:2px}table{font-size:12px}.label{font-size:11px}main{padding-top:16px}header div{padding:14px 0}}
</style><script src="/ops-traffic.js" defer></script></head>
<body><header><div><b>The Blue Board ✈</b><span>Private operations</span></div></header>
<main><div class="row"><div><h1>Traffic &amp; lookup costs</h1><small id="stamp" role="status">Loading counters…</small></div>
<nav aria-label="Report window"><a href="?hours=1">1h</a><a href="?hours=24">24h</a><a href="?hours=48">48h</a><a href="?hours=168">7d</a><a href="">Refresh</a></nav></div>
<div id="report"></div></main></body></html>`;
