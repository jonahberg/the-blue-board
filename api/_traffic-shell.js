export const shell = `<!doctype html>
<html lang="en" class="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Traffic · The Blue Board</title>
<link rel="stylesheet" href="/ops-theme.css">
<style>
*{box-sizing:border-box}
html{color-scheme:dark}
body{margin:0;background:var(--background);color:var(--foreground);font:var(--text-sm)/1.5 'Geist Variable',sans-serif}
header{background:var(--card);border-bottom:1px solid var(--border)}
main,header div{width:min(67.5rem,94%);margin:auto;padding:1.25rem 0}
header div,nav,.row,.legend{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
header b,.label{font-size:var(--text-xs);letter-spacing:.08em;text-transform:uppercase}
header span{font-size:var(--text-sm);color:var(--muted-foreground)}
h1{font-size:var(--text-2xl);font-weight:600;letter-spacing:-.03em;line-height:1.25;margin:0 0 .5rem}
h2{font-size:var(--text-base);font-weight:600;margin:0 0 .75rem;letter-spacing:-.01em}
nav{justify-content:flex-start;gap:.25rem}
a{border:1px solid var(--border);border-radius:.5rem;color:var(--foreground);padding:.625rem .875rem;text-decoration:none;font-weight:600;font-size:var(--text-sm)}
a[aria-current],a:hover{background:var(--primary-fill);color:var(--primary-foreground)}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.75rem;margin:.75rem 0}
.cards{grid-template-columns:repeat(4,minmax(0,1fr))}
section,article{background:var(--card);border:1px solid var(--border);border-radius:.75rem;padding:1rem;min-width:0}
article strong{display:block;font-size:var(--text-2xl);line-height:1.5;letter-spacing:-.04em;font-weight:600}
small,p,.label,.legend{color:var(--muted-foreground);font-size:var(--text-xs)}
p{margin:.5rem 0}.label{letter-spacing:.04em;font-weight:600}
strong,.line b,.targets .line,td:not(:first-child),#stamp,.row small,.legend b,nav a{font-family:'Geist Mono Variable',monospace;font-variant-numeric:tabular-nums}
.note{margin:1rem 0;border-left:3px solid var(--primary);padding:.75rem 1rem;background:var(--secondary)}
.warn{color:var(--color-bb-warn);border-color:var(--color-bb-warn)}
.line{display:flex;justify-content:space-between;gap:.5rem;padding:.375rem 0;border-bottom:1px solid var(--border);overflow-wrap:anywhere}
.plot{height:10rem;display:flex;gap:2px;align-items:end;border-bottom:1px solid var(--border);margin-top:1rem}
.bar{flex:1;display:flex;flex-direction:column-reverse;justify-content:start;min-width:0;height:100%}
.bar span{display:block}
.legend{justify-content:start;margin-top:.5rem}
.legend b:before{content:'';display:inline-block;background:var(--ink);width:.625rem;height:.625rem;border-radius:.125rem;margin-right:.375rem}
details{margin-top:.75rem}summary{cursor:pointer;color:var(--primary);font-weight:600}
table{border-collapse:collapse;width:100%;font-size:var(--text-sm)}
td,th{padding:.5rem 0;text-align:right;border-bottom:1px solid var(--border)}
td:first-child,th:first-child{text-align:left}td:not(:first-child){padding-left:.25rem}
@media(max-width:45rem){.grid{grid-template-columns:1fr;gap:.5rem}.cards{grid-template-columns:repeat(2,minmax(0,1fr))}article,section{padding:.75rem}.plot{gap:1px}table{font-size:var(--text-xs)}main{padding-top:1rem}header div{padding:.75rem 0}a{padding:.625rem .75rem}}
</style><script src="/ops-traffic.js" defer></script></head>
<body><header><div><b>The Blue Board</b><span>Private operations</span></div></header>
<main><div class="row"><div><h1>Traffic &amp; lookup costs</h1><small id="stamp" role="status">Loading counters…</small></div>
<nav aria-label="Report window"><a href="?hours=1">1h</a><a href="?hours=24">24h</a><a href="?hours=48">48h</a><a href="?hours=168">7d</a><a href="">Refresh</a></nav></div>
<div id="report"></div></main></body></html>`;
