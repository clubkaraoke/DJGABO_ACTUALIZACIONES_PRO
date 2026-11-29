import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Headphones, Music2, Play, Search, ShoppingBag } from "lucide-react";
import { Link, Navigate, useParams } from "react-router-dom";
import { VipShell } from "../components/VipShell";
import { CdgDemoModal } from "../components/CdgDemoModal";
import { KaraokeTypeBadges } from "../components/KaraokeTypeBadges";
import { publicKaraokeDisplay } from "../lib/publicCatalogPresentation";
import { api } from "../lib/apiClient";

type Pack = "basic" | "pro" | "premium";
type Track = { id: string; title: string; artist: string; format: string; demoId: string | null; year?: number; month?: number };
type Page = { results: Track[]; total: number; nextOffset: number; hasMore: boolean };
const CATALOG_API = "https://gabokaraoke-catalogs.clubkaraokedjgabo.workers.dev/api/search";
const packs: Record<Pack, {name:string; description:string; tabs: Array<[string,string]>}> = {
  basic: {name:"BASIC",description:"Karaokes para cantar en casa, fiestas y reuniones.",tabs:[["all","Todos"],["party","Party"],["baladas","Baladas"],["en","Inglés"]]},
  pro: {name:"PRO",description:"Colección profesional de karaokes para eventos y DJs.",tabs:[["all","Todos"],["top","Top Hits Mundiales"],["es","Español"],["en","Inglés"]]},
  premium: {name:"PREMIUM",description:"Explora nuestra colección profesional para bares y karaokes.",tabs:[["all","Todos"],["top","Top Hits Mundiales"],["es","Español"],["en","Inglés"]]},
};

function Catalog({pack}: {pack:Pack}) {
  const info=packs[pack];
  const {data:demoSettings}=useQuery({queryKey:["demo-player-settings"],queryFn:()=>api.get<{enabled:boolean}>("/demo-player/settings"),enabled:pack!=="basic"});
  const demoAllowed=pack!=="basic"&&demoSettings?.enabled===true;
  const columns=pack==="basic"?"grid-cols-[minmax(0,1fr)_70px] sm:grid-cols-[minmax(0,1fr)_100px]":"grid-cols-[minmax(0,1fr)_70px_48px] sm:grid-cols-[minmax(0,1fr)_100px_56px]";
  const [query,setQuery]=useState("");
  const [tab,setTab]=useState("all");
  const [demos,setDemos]=useState(false);
  const [rows,setRows]=useState<Track[]>([]);
  const [total,setTotal]=useState(0);
  const [offset,setOffset]=useState(0);
  const [hasMore,setHasMore]=useState(false);
  const [busy,setBusy]=useState(true);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [demo,setDemo]=useState<Track|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    setBusy(true);setError(false);
    if(offset===0){setRows([]);setTotal(0);setHasMore(false);}
    const timer=window.setTimeout(async()=>{
      try{
        const p=new URLSearchParams({pack,tab,q:query.trim(),demos:demos&&pack!=="basic"?"1":"0",offset:String(offset)});
        const r=await fetch(CATALOG_API+"?"+p,{signal:controller.signal});
        if(!r.ok)throw Error("catalog");
        const data=await r.json() as Page;
        if(controller.signal.aborted)return;
        if(!Array.isArray(data.results)||typeof data.total!=="number")throw Error("catalog");
        setRows(prev=>offset===0?data.results:[...prev,...data.results.filter(x=>!prev.some(y=>y.id===x.id))]);
        setTotal(data.total);setHasMore(data.hasMore);
      }catch(e){if(!controller.signal.aborted)setError(true);}
      finally{if(!controller.signal.aborted)setBusy(false);}
    },offset===0?250:0);
    return()=>{window.clearTimeout(timer);controller.abort();};
  },[pack,tab,demos,query,offset,retry]);
  useEffect(()=>{if(!demoAllowed){setDemos(false);setDemo(null);}},[demoAllowed]);
  function selectTab(value:string){setOffset(0);setTab(value);setDemos(false);}
  function toggleDemos(){setOffset(0);setTab("all");setDemos(v=>!v);}
  const whatsapp="https://wa.me/51921675846?text="+encodeURIComponent("Hola DJGABO, quiero adquirir el PACK "+info.name+" de GABOKARAOKE.COM. ¿Podemos coordinar la compra e instalación?");
  const count=new Intl.NumberFormat("es-PE").format(total);
  return <VipShell hideSearch>
    <div className="mx-auto max-w-[1120px]">
      <Link to="/panel/paquetes" className="mb-5 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4"/> Volver a paquetes</Link>
      <section className="sticky top-16 z-10 rounded-xl border border-white/[0.08] bg-background/95 p-4 backdrop-blur md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-1 font-mono text-[10px] font-bold tracking-widest text-primary">EXPLORAR CATÁLOGO</p>
            <h1 className="text-2xl font-black md:text-3xl">PACK {info.name}</h1>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{info.description}</p>
          </div>
          <a href={whatsapp} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-2 rounded-md bg-primary px-5 py-3 text-sm font-extrabold text-black hover:brightness-95"><ShoppingBag className="h-4 w-4"/> LO QUIERO</a>
        </div>
        <div className="relative mt-5">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/>
          <input aria-label="Buscar en este catálogo" placeholder="Buscar por artista o canción..." maxLength={100} value={query} onChange={e=>{setOffset(0);setQuery(e.target.value);}} className="h-11 w-full rounded-lg border border-white/[0.09] bg-secondary pl-10 pr-4 text-sm outline-none focus:border-primary/50"/>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {info.tabs.map(([value,label])=><button key={value} type="button" aria-pressed={!demos&&tab===value} onClick={()=>selectTab(value)} className={`rounded-md px-3 py-2 text-xs font-semibold ${!demos&&tab===value?"bg-primary text-black":"border border-white/[0.08] bg-secondary text-muted-foreground hover:text-foreground"}`}>{label}</button>)}
          {demoAllowed&&<button type="button" aria-pressed={demos} onClick={toggleDemos} className={`inline-flex items-center gap-1.5 rounded-full border border-primary px-3 py-2 text-xs font-bold ${demos?"bg-primary text-black":"text-primary hover:bg-primary/10"}`}><Headphones className="h-4 w-4"/> Escuchar demos</button>}
        </div>
        {demoAllowed&&demos&&<p className="mt-3 text-xs text-muted-foreground">Demos disponibles de Top Hits Mundiales.</p>}
      </section>
      <div className="mt-5 flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground"><span aria-live="polite">{busy&&rows.length===0?"Cargando catálogo…":error?"No se pudo cargar el catálogo":count+" karaokes encontrados"}</span><span>{demos?"SOLO DEMOS":"CATÁLOGO"}</span></div>
      <section aria-label="Resultados del catálogo" className="mt-3 overflow-hidden rounded-lg border border-white/[0.07] bg-card">
        <div className={`grid ${columns} gap-2 border-b border-white/[0.06] px-3 py-3 font-mono text-[10px] font-bold tracking-wide text-muted-foreground`}><span>CANCIÓN / ARTISTA</span><span>FORMATO</span>{pack!=="basic"&&<span className="text-center">DEMO</span>}</div>
        {rows.map(track=>{
          const display=publicKaraokeDisplay(track);
          return <div key={track.id} className={`grid ${columns} min-h-[65px] items-center gap-2 border-b border-white/[0.05] px-3 py-2 last:border-b-0 hover:bg-white/[0.025]`}>
            <div className="flex min-w-0 items-center gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-secondary text-primary/80"><Music2 className="h-4 w-4"/></span><div className="min-w-0"><p className="break-words text-[13px] font-semibold">{display.title}</p><p className="break-words text-[11px] text-muted-foreground">{display.artist}</p><div className="mt-1"><KaraokeTypeBadges karaoke={track}/></div></div></div>
            <span className="text-[10px] text-muted-foreground">{track.format}</span>
            {pack!=="basic"&&<div className="flex justify-center">{demoAllowed&&track.demoId?<button type="button" aria-label={"Escuchar demo de "+display.label} onClick={()=>setDemo(track)} className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-black hover:brightness-95"><Play className="h-3.5 w-3.5 fill-current"/></button>:<span className="text-muted-foreground/40">—</span>}</div>}
          </div>;
        })}
        {rows.length===0&&!busy&&!error&&<p className="p-10 text-center text-sm text-muted-foreground">No se encontraron karaokes.</p>}
        {error&&<div className="p-6 text-center"><p className="text-sm text-muted-foreground">No pudimos cargar los resultados.</p><button className="mt-3 rounded-md border border-primary px-4 py-2 text-xs font-bold text-primary" onClick={()=>setRetry(v=>v+1)}>Reintentar</button></div>}
        {busy&&<p className="p-5 text-center text-sm text-muted-foreground">Cargando karaokes…</p>}
      </section>
      {hasMore&&!busy&&!error&&<button onClick={()=>setOffset(v=>v+50)} className="mx-auto mt-5 block rounded-md border border-white/[0.12] bg-secondary px-6 py-3 text-sm font-semibold hover:border-primary/50">Cargar más karaokes</button>}
    </div>
    {demoAllowed&&demo?.demoId&&<CdgDemoModal key={demo.demoId} karaokeId={demo.demoId} title={publicKaraokeDisplay(demo).label} onClose={()=>setDemo(null)}/>}
  </VipShell>;
}
export default function PackageCatalogPage(){const {pack}=useParams();if(pack!=="basic"&&pack!=="pro"&&pack!=="premium")return <Navigate to="/panel/paquetes" replace/>;return <Catalog key={pack} pack={pack}/>;}
