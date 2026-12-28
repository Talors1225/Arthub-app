// Expand nested selectors before packaging: Android 15 may still include WebView 110.
// Author in the shared source stylesheets. Only the staged web tree is modified.
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');
const nesting = require('postcss-nesting');
const values = require('postcss-value-parser');

const supports = 'not (color: color-mix(in srgb, black, white))';
const alias = {
  'tool-surface':'panel', surface:'panel', 'tool-current':'selected', 'tool-edge':'edge',
  'tool-field':'field', 'tool-muted':'muted', 'pv-accent':'accent', 'card-glow':'accent', text:'ink'
};
const colors = { 'action-danger':'255 148 148', 'pv-danger':'240 106 118', 'pv-sys':'110 132 194' };
const channels = hex => hex.match(/[a-f0-9]{2}/gi).map(s=>parseInt(s,16)).join(' ');

// A translucent first colour over the existing control gives older WebViews
// a readable tint. Text keeps a solid colour. Modern engines use the original.
function fallback(decl) {
  const parsed = values(decl.value);
  parsed.walk(fn => {
    if (fn.type !== 'function' || fn.value !== 'color-mix') return;
    const [space, first, weight, other] = fn.nodes.filter(n=>n.type!=='div' && n.type!=='space' && n.value!=='in');
    if (space?.value !== 'srgb' || !weight?.value.endsWith('%') || !other) {
      throw Error('Unexpected mix in '+decl.toString());
    }
    const name = first.type==='function' ? first.nodes[0].value.replace(/^--(ui-)?/,'') : '';
    let value;
    if (['--active-ink','--meta','color','fill'].includes(decl.prop) ||
        (other.value!=='transparent' && ['panel','canvas','muted'].includes(name))) {
      value = values.stringify(first);
    } else {
      const rgb = first.value.startsWith('#') ? channels(first.value) :
        colors[name] || 'var(--ah-rgb-'+(alias[name]||name)+')';
      value = 'rgb('+rgb+' / '+weight.value+')';
    }
    fn.type='word';
    fn.value=value;
    delete fn.nodes;
    return false;
  });
  return parsed.toString();
}

function addFallbacks(root, theme) {
  // Retain custom light/dark palettes and the user's accent choice without JS.
  if (theme) root.walkDecls(/^--ui-/,decl=>{
    const {value,prop}=decl;
    if (!/^--ui-(?:accent|ink|muted|panel|edge|canvas|field|selected)(?:-(?:dark|light))?$/.test(prop)) return;
    const rgb = /^#[a-z0-9]{6}$/i.test(value) ? channels(value) :
      /^var\(--ui-/.test(value) ? value.replace('--ui-','--ah-rgb-') : null;
    if (rgb) decl.cloneAfter({prop:prop.replace('--ui-','--ah-rgb-'),value:rgb});
  });
  // Custom properties retain unsupported functions until they are consumed, so
  // a simple duplicate declaration placed before the modern value is not enough.
  const rules=[];
  root.walkRules(rule=>rules.push(rule));
  for (const rule of rules) {
    const declarations=rule.nodes.filter(d=>d.type==='decl'&&d.value.includes('color-mix('));
    if (!declarations.length) continue;
    const legacy = postcss.rule({selector:rule.selector});
    for(const d of declarations) legacy.append(d.clone({value:fallback(d)}));
    rule.after(postcss.atRule({name:'supports',params:supports}).append(legacy));
  }
}

async function compile(directory) {
  const dir=fs.realpathSync(directory);
  if (!fs.existsSync(path.join(dir,'app/common/theme.css')) || !fs.existsSync(path.join(dir,'server/offline-ui.css')) ||
      fs.existsSync(path.join(dir,'../Build.ps1'))) throw Error('Expected a staged ArtHub directory');
  const result=[];
  for (const name of fs.readdirSync(dir,{recursive:true}).filter(n=>n.endsWith('.css')).sort()) {
    const file=path.join(dir,name);
    const css=fs.readFileSync(file,'utf8');
    const out=await postcss([nesting()]).process(css,{from:file,map:false});
    if(out.warnings().length) throw Error(out.warnings().join('\n'));
    const root=out.root;
    root.walkRules(rule=>{
      if (rule.selector.includes('&') || rule.parent.type==='rule') throw Error(name+' nested '+rule.selector);
    });
    // Chromium 110 ignores unprefixed mask. Without the prefix, the opaque
    // currentColor rectangle underneath download and disclosure icons leaks out.
    // Include mask:none resets, but leave the modern composite rail fade alone.
    root.walkDecls('mask',decl=>{
      if (/\bsubtract\b/.test(decl.value)) return;
      if (!decl.parent.some(x=>x.prop==='-webkit-mask')) decl.cloneBefore({prop:'-webkit-mask'});
    });
    addFallbacks(root,name.endsWith('theme.css'));
    const flat=root.toString();
    if(flat!==css){ fs.writeFileSync(file,flat);result.push(name); }
  }
  console.log('WebView-compatible CSS: '+result.length+' stylesheets');
}
if(require.main===module)compile(process.argv[2]).catch(e=>{console.error(e);process.exitCode=1});
module.exports={compile};
