import sys
s=open('/tmp/oldscript.html').read()
old=s[s.index('function route(){'):s.index('function cur(){')]
new='''const ANCH=['how','tools','faq'];
let lastV='';
function route(){let h=location.hash.slice(1);let v=VIEWS[h]?h:'home';const land=v==='home';document.body.classList.toggle('landing',land);
 document.querySelectorAll('section.v').forEach(s=>s.hidden=s.id!=='v-'+v);document.querySelectorAll('.side a.nv').forEach(a=>{if(a.getAttribute('href')==='#'+v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
 if(land&&ANCH.includes(h)){document.getElementById(h)?.scrollIntoView()}else if(v!==lastV)window.scrollTo(0,0);lastV=v;globeOn(land);if(D)VIEWS[v]();}
'''
s=s.replace(old,new)
s=s.replace("function cur(){return location.hash.slice(1)||'home'}","function cur(){const h=location.hash.slice(1);return VIEWS[h]?h:'home'}")
extra=open(sys.argv[1]).read()
assert '// boot\n' in s
s=s.replace('// boot\n',extra+'\n// boot\n')
a="fetch('data.json').then(r=>r.json()).then(j=>{D=j;prep();OPT=optimise();route()})"
assert a in s
s=s.replace(a,"fetch('data.json').then(r=>r.json()).then(j=>{D=j;prep();OPT=optimise();renderLanding();route()})")
open('/tmp/newscript.html','w').write(s)
