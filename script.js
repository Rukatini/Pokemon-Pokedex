const API_LIST = 'https://pokeapi.co/api/v2/pokemon?limit=2000';
const grid = document.getElementById('grid');
const message = document.getElementById('message');
const searchInput = document.getElementById('search');
const genSelect = document.getElementById('generation');

let allPokemon = []; // {name, url, id}
let renderedCount = 0;
const BATCH = 60; // render in batches to keep UI responsive
const TYPE_API = 'https://pokeapi.co/api/v2/type';
const pokemonTypesMap = new Map(); // id -> [type names]
let activeTypeFilters = new Set();
const noEvolutionSet = new Set(); // ids that have no pre-evo or evo (singleton chains)
let noEvoFilterActive = false;

function idFromUrl(url){
  const parts = url.split('/').filter(Boolean);
  return Number(parts[parts.length-1]);
}

function imageUrl(id){
  // prefer official artwork; fallback to animated sprites
  return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`;
}

function createCard(p){
  const el = document.createElement('article');
  el.className = 'card';
  el.dataset.id = p.id;

  // open dex on click
  el.addEventListener('click', ()=> openDex(p.id, p.name));

  const num = document.createElement('div');
  num.className = 'num';
  num.textContent = `#${String(p.id).padStart(3,'0')}`;

  const sprite = document.createElement('div');
  sprite.className = 'sprite';
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.alt = p.name;
  img.src = imageUrl(p.id);
  sprite.appendChild(img);

  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = p.name;

  el.appendChild(num);
  el.appendChild(sprite);
  el.appendChild(name);

  return el;
}

function byGeneration(id, gen){
  if(gen === 'all') return true;
  const g = Number(gen);
  // Generation ranges (inclusive) based on National Dex
  const ranges = {
    1: [1,151], 2: [152,251], 3: [252,386], 4: [387,493], 5: [494,649],
    6: [650,721], 7: [722,809], 8: [810,905], 9: [906,1010]
  };
  const [low,high] = ranges[g] || [1,9999];
  return id >= low && id <= high;
}

function filterAndRender(reset=true){
  const q = searchInput.value.trim().toLowerCase();
  const gen = genSelect.value;

  let list = allPokemon.filter(p=> byGeneration(p.id, gen));
  if(q){
    if(/^[0-9]+$/.test(q)){
      const n = Number(q);
      list = list.filter(p=> p.id === n);
    } else {
      list = list.filter(p=> p.name.includes(q));
    }
  }

  // apply type filters: require ALL selected types (AND semantics)
  if(activeTypeFilters.size){
    const required = Array.from(activeTypeFilters);
    list = list.filter(p=>{
      const types = pokemonTypesMap.get(p.id) || [];
      // only include if the pokemon's types include every required type
      return required.every(req => types.includes(req));
    });
  }

  // apply no-evolution filter if active: only include Pokemon identified as singleton chains
  if(noEvoFilterActive){
    list = list.filter(p=> noEvolutionSet.has(p.id));
  }

  // set up for progressive render
  renderedCount = 0;
  grid.innerHTML = '';
  message.textContent = list.length ? '' : 'No Pokémon found.';

  const batches = [];
  for(let i=0;i<list.length;i+=BATCH) batches.push(list.slice(i,i+BATCH));

  // render batches with small delays to keep UI responsive
  (function renderBatch(i){
    if(i>=batches.length) return;
    const batch = batches[i];
    const frag = document.createDocumentFragment();
    for(const p of batch){
      frag.appendChild(createCard(p));
      renderedCount++;
    }
    grid.appendChild(frag);
    // schedule next
    requestAnimationFrame(()=> setTimeout(()=> renderBatch(i+1), 60));
  })(0);
}

async function loadAll(){
  try{
    const res = await fetch(API_LIST);
    if(!res.ok) throw new Error('Failed to fetch list');
    const data = await res.json();
    allPokemon = data.results.map(r=> ({name:r.name,id:idFromUrl(r.url),url:r.url}));
    allPokemon.sort((a,b)=> a.id-b.id);
    message.textContent = '';
    // start loading types in background
    fetchTypeMap();
    filterAndRender();
  }catch(err){
    console.error(err);
    message.textContent = 'Could not load Pokémon. Check your connection.';
  }
}

// events
searchInput.addEventListener('input', ()=> filterAndRender());
genSelect.addEventListener('change', ()=> filterAndRender());

// search clear button behavior
const searchClear = document.getElementById('searchClear');
if(searchClear){
  function updateClearVisibility(){
    if(searchInput.value && searchInput.value.trim().length) searchClear.style.display = 'block';
    else searchClear.style.display = 'none';
  }
  searchInput.addEventListener('input', updateClearVisibility);
  // initialize
  updateClearVisibility();
  searchClear.addEventListener('click', ()=>{
    searchInput.value = '';
    searchInput.focus();
    updateClearVisibility();
    filterAndRender();
  });
}

// dex modal
const dexModal = createDexElements();
const pokemonCache = new Map();
let lastActiveElement = null;
let trapHandler = null;

function createDexElements(){
  const modal = document.getElementById('dexModal');
  modal.querySelectorAll('[data-close]').forEach(b=> b.addEventListener('click', closeDex));
  return modal;
}

// sidebar collapse behavior
function initSidebar(){
  const sidebar = document.getElementById('typeFilters');
  const toggle = document.getElementById('toggleFilters');
  if(!sidebar || !toggle) return;
  // restore state
  const collapsed = localStorage.getItem('pf_sidebar_collapsed') === 'true';
  if(collapsed) sidebar.classList.add('collapsed');
  toggle.addEventListener('click', ()=>{
    sidebar.classList.toggle('collapsed');
    localStorage.setItem('pf_sidebar_collapsed', sidebar.classList.contains('collapsed'));
  });
}

// --- Type filters: fetch types and build a pokemon->types map ---
async function fetchTypeMap(){
  try{
    const res = await fetch(TYPE_API);
    if(!res.ok) throw new Error('Failed to load types');
    const data = await res.json();
    const types = data.results.map(t=> t.name);
    renderTypeChips(types);
    // fetch members for each type (fills pokemonTypesMap)
    for(const t of types){
      try{
        const r = await fetch(`${TYPE_API}/${t}`);
        if(!r.ok) continue;
        const td = await r.json();
        for(const p of td.pokemon){
          const id = idFromUrl(p.pokemon.url);
          const arr = pokemonTypesMap.get(id) || [];
          if(!arr.includes(t)) arr.push(t);
          pokemonTypesMap.set(id, arr);
        }
      }catch(e){console.warn('type fetch failed', t, e)}
    }
    // enable the no-evolution filter button (we will start population in background)
    const noBtn = document.getElementById('noEvoFilter');
    if(noBtn){ noBtn.disabled = false; noBtn.addEventListener('click', toggleNoEvoFilter); }
    // start populating noEvolutionSet in background without blocking UI
    populateNoEvolutionSet();
  }catch(e){console.warn('could not load types', e); const list = document.getElementById('typeList'); if(list) list.textContent = 'Types unavailable';}
}

async function populateNoEvolutionSet(){
  // We'll iterate over allPokemon and fetch their species entry to inspect evolution_chain.
  // To avoid hammering the API, do this in small batches with delays.
  if(!allPokemon || !allPokemon.length) return;
  const batchSize = 30;
  for(let i=0;i<allPokemon.length;i+=batchSize){
    const batch = allPokemon.slice(i, i+batchSize);
    await Promise.all(batch.map(async p=>{
      try{
        const spRes = await fetch(`https://pokeapi.co/api/v2/pokemon-species/${p.id}`);
        if(!spRes.ok) return;
        const sp = await spRes.json();
        if(sp && sp.evolution_chain && sp.evolution_chain.url){
          // fetch chain data (cached by browser) and inspect whether chain is only this single species
          try{
            const evRes = await fetch(sp.evolution_chain.url);
            if(!evRes.ok) return;
            const ev = await evRes.json();
            // collect all species names in the chain
            const names = [];
            (function walk(node){
              names.push(node.species.name);
              if(node.evolves_to && node.evolves_to.length) node.evolves_to.forEach(n=> walk(n));
            })(ev.chain);
            // if chain length is 1 (only itself) then it's a singleton chain
            if(names.length === 1){
              noEvolutionSet.add(p.id);
            }
          }catch(e){/* ignore per-pokemon chain errors */}
        }
      }catch(e){/* ignore species errors */}
    }));
    // small delay between batches
    await new Promise(r=> setTimeout(r, 300));
  }
  // if filter active, re-render
  if(noEvoFilterActive) filterAndRender();
}

function toggleNoEvoFilter(){
  noEvoFilterActive = !noEvoFilterActive;
  const btn = document.getElementById('noEvoFilter');
  if(btn){ btn.classList.toggle('active', noEvoFilterActive); btn.setAttribute('aria-pressed', String(noEvoFilterActive)); }
  filterAndRender();
}

function renderTypeChips(types){
  const list = document.getElementById('typeList');
  if(!list) return;
  list.innerHTML = '';
  for(const t of types){
    const chip = document.createElement('button');
    chip.className = 'type-chip';
    chip.textContent = t;
    chip.addEventListener('click', ()=> toggleTypeFilter(t, chip));
    list.appendChild(chip);
  }
}

function toggleTypeFilter(t, chip){
  if(activeTypeFilters.has(t)){
    activeTypeFilters.delete(t); chip.classList.remove('active');
  } else { activeTypeFilters.add(t); chip.classList.add('active'); }
  filterAndRender();
}

async function fetchPokemonDetails(id){
  if(pokemonCache.has(id)) return pokemonCache.get(id);
  const url = `https://pokeapi.co/api/v2/pokemon/${id}`;
  const res = await fetch(url);
  if(!res.ok) throw new Error('Failed to fetch details');
  const data = await res.json();
  // also fetch species for flavor text
  try{
    const spRes = await fetch(`https://pokeapi.co/api/v2/pokemon-species/${id}`);
    if(spRes.ok){
      const sp = await spRes.json();
      data.species = sp;
    }
  }catch(e){/* ignore species errors */}
  pokemonCache.set(id, data);
  return data;
}

async function openDex(id, name){
  try{
    const data = await fetchPokemonDetails(id);
    const modal = document.getElementById('dexModal');
  modal.setAttribute('aria-hidden','false');
  // focus management: save last focused element and move focus into modal
  lastActiveElement = document.activeElement;
  const closeBtn = modal.querySelector('.dex-close');
  if(closeBtn) closeBtn.focus();
  trapFocus(modal);
    document.getElementById('dexTitle').textContent = name;
    document.getElementById('dexNum').textContent = `#${String(id).padStart(3,'0')}`;
    const img = document.getElementById('dexImg');
    const imgAlt = document.getElementById('dexImgAlt');
    const artWrap = document.querySelector('.dex-artwrap');
    const primaryUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${id}.png`;
    const fallbackUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${id}.png`;
    // set primary image with fallback
    img.src = primaryUrl;
    img.alt = name;
    img.onerror = ()=>{ img.onerror = null; img.src = fallbackUrl };
  // prepare alt image for authentic shiny sprite (will be set when shiny is confirmed available)
  imgAlt.src = '';
  imgAlt.alt = name + ' shiny';

    // shiny handling: preload shiny image in-memory (no visible thumbnail) and enable toggle when available
    const toggle = document.getElementById('toggleShiny');
    const mainImg = document.getElementById('dexImg');
    if(toggle){
      toggle.disabled = true; toggle.setAttribute('aria-pressed','false');
      // create an off-DOM Image to test shiny availability
      const shinyTester = new Image();
      let shinyUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/${id}.png`;
      let shinyAvailable = false;
      // preload the authentic shiny sprite and enable toggle only if it exists
      // try official-artwork shiny first, then fall back to the classic shiny sprite
      const oaShinyUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/shiny/${id}.png`;
      const spriteShinyUrl = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/shiny/${id}.png`;
      const shinyLoader = document.getElementById('shinyLoader');
      // show loader while we attempt to fetch the shiny image
      if(shinyLoader){ shinyLoader.setAttribute('aria-hidden','false'); }
      shinyTester.onload = ()=>{
        shinyAvailable = true;
        imgAlt.src = shinyTester.src;
        toggle.disabled = false;
        if(shinyLoader){ shinyLoader.setAttribute('aria-hidden','true'); }
      };
      shinyTester.onerror = ()=>{
        // first try failed (official-artwork shiny missing) — try classic sprite shiny
        if(shinyLoader){ /* keep showing until fallback resolves */ }
        shinyTester.onload = ()=>{
          shinyAvailable = true;
          imgAlt.src = shinyTester.src;
          toggle.disabled = false;
          if(shinyLoader){ shinyLoader.setAttribute('aria-hidden','true'); }
        };
        shinyTester.onerror = ()=>{
          shinyAvailable = false;
          imgAlt.src = '';
          toggle.disabled = true;
          if(shinyLoader){ shinyLoader.setAttribute('aria-hidden','true'); }
        };
        shinyTester.src = spriteShinyUrl;
      };
      // start by attempting official-artwork shiny
      shinyTester.src = oaShinyUrl;

      let showingShiny = false;
      const origSrc = img.src;
      toggle.onclick = ()=>{
        if(toggle.disabled || !shinyAvailable) return;
        showingShiny = !showingShiny;
        if(showingShiny){
          // trigger CSS crossfade by toggling wrapper class
          if(artWrap) artWrap.classList.add('swap');
          toggle.textContent = 'Show Normal';
          toggle.setAttribute('aria-pressed','true');
        } else {
          if(artWrap) artWrap.classList.remove('swap');
          toggle.textContent = 'Show Shiny';
          toggle.setAttribute('aria-pressed','false');
        }
      };
    }

    // types
    const typesEl = document.getElementById('dexTypes');
    typesEl.innerHTML = '';
    for(const t of data.types){
      const d = document.createElement('div');
      d.className = 'type';
      d.textContent = t.type.name;
      typesEl.appendChild(d);
    }

    // weight / height / abilities
    const right = document.querySelector('.dex-right');
    const extra = document.getElementById('dexExtra');
    if(!extra){
      const ex = document.createElement('div');
      ex.id = 'dexExtra';
      ex.style.marginTop = '8px';
      right.insertBefore(ex, right.firstChild);
    }
    const ex = document.getElementById('dexExtra');
    ex.innerHTML = `<strong>Height:</strong> ${data.height / 10} m &nbsp; <strong>Weight:</strong> ${data.weight / 10} kg<br><strong>Abilities:</strong> ${data.abilities.map(a=>a.ability.name).join(', ')}`;

    // stats
    const statsEl = document.getElementById('dexStats');
    statsEl.innerHTML = '';
    // flavor text
    const flavorEl = document.getElementById('dexFlavor');
    flavorEl.textContent = '';
    if(data.species && data.species.flavor_text_entries){
      const entry = data.species.flavor_text_entries.find(e=> e.language.name === 'en');
      if(entry) flavorEl.textContent = entry.flavor_text.replace(/\n|\f/g,' ');
    }

    // evolution chain
    const evoEl = document.getElementById('dexEvo');
    evoEl.innerHTML = '';
    try{
      if(data.species && data.species.evolution_chain && data.species.evolution_chain.url){
        const evRes = await fetch(data.species.evolution_chain.url);
        if(evRes.ok){
          const evData = await evRes.json();
          // flatten chain
          const chain = [];
          function walk(node){
            chain.push(node.species.name);
            if(node.evolves_to && node.evolves_to.length) walk(node.evolves_to[0]);
          }
          walk(evData.chain);
          // render chain
          for(const name of chain){
            const nDiv = document.createElement('div');
            nDiv.className = 'evo-item';
            const link = document.createElement('div');
            link.textContent = name;
            const img = document.createElement('img');
            // attempt to find id via cache or simple fetch
            const found = Array.from(pokemonCache.values()).find(p=> p.name === name);
            if(found) img.src = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/other/official-artwork/${found.id}.png`;
            else img.src = `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/${name}.png`;
            img.alt = name;
            img.style.width = '72px';
            img.style.height = '72px';
            nDiv.appendChild(img);
            nDiv.appendChild(link);
            evoEl.appendChild(nDiv);
          }
        }
      }
    }catch(e){console.warn('evo load failed', e)}

    // render stat bars and total
    let total = 0;
    const maxStat = 255; // scale reference
    for(const s of data.stats){
      total += s.base_stat;
      const li = document.createElement('li');
      // display name: replace all hyphens with spaces
      const statKey = s.stat.name.replace(/-/g,' ');
      // assign stat color class using the original hyphenated stat name (matches CSS selectors)
      const cls = s.stat.name.toLowerCase();
      const name = document.createElement('div');
      name.className = 'stat-name';
      // also add the stat-specific class to the label so CSS icons can target it
      name.classList.add('stat-'+cls);
      name.textContent = statKey;
      const barWrap = document.createElement('div');
      barWrap.className = 'stat-bar';
      const inner = document.createElement('i');
      li.classList.add('stat-'+cls);
      // add subtle numeric threshold hints: high (>=100), medium (50-99), low (<50)
      const statValue = Number(s.base_stat) || 0;
      if(statValue >= 100) li.classList.add('threshold-high');
      else if(statValue >= 50) li.classList.add('threshold-med');
      else li.classList.add('threshold-low');
      barWrap.appendChild(inner);
      const valEl = document.createElement('div');
      valEl.style.minWidth = '36px';
      valEl.textContent = s.base_stat;
      li.appendChild(name);
      li.appendChild(barWrap);
    li.appendChild(valEl);
      statsEl.appendChild(li);
    }
    document.getElementById('dexTotal').textContent = `Total: ${total}`;
    // animate bars after a tick
    requestAnimationFrame(()=>{
      const items = statsEl.querySelectorAll('li');
      items.forEach(li=>{
        const v = Number(li.querySelector('div:last-child').textContent) || 0;
        const pct = Math.round((v / maxStat) * 100);
        const inner = li.querySelector('.stat-bar > i');
        inner.style.width = pct + '%';
      });
    });
  }catch(err){
    console.error(err);
    alert('Could not load Pokémon details.');
  }
}

function closeDex(){
  const modal = document.getElementById('dexModal');
  modal.setAttribute('aria-hidden','true');
  releaseFocusTrap();
  if(lastActiveElement && typeof lastActiveElement.focus === 'function') lastActiveElement.focus();
}

// accessibility: close on Escape
document.addEventListener('keydown', (e)=>{
  const modal = document.getElementById('dexModal');
  if(modal.getAttribute('aria-hidden') === 'false' && e.key === 'Escape') closeDex();
});

// focus trap implementation
function trapFocus(modal){
  const focusable = 'a[href], button, textarea, input, select, [tabindex]:not([tabindex="-1"])';
  const nodes = Array.from(modal.querySelectorAll(focusable)).filter(n=> !n.hasAttribute('disabled'));
  if(!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length-1];
  trapHandler = function(e){
    if(e.key !== 'Tab') return;
    if(e.shiftKey){
      if(document.activeElement === first){ e.preventDefault(); last.focus(); }
    } else {
      if(document.activeElement === last){ e.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', trapHandler);
}

function releaseFocusTrap(){
  if(trapHandler) document.removeEventListener('keydown', trapHandler);
  trapHandler = null;
}

// kick off
loadAll();
// init UI helpers
initSidebar();
