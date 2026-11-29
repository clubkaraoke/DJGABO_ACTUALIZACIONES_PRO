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
  const columns=pack==="basic"?"grid-cols-[minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_100px]":"grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_100px_56px]";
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
        if(demos&&pack!=="basic")p.set("year","2026");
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
  return <VipShell hideSearch catalogHeader={
    <div className="mx-auto flex w-full max-w-[1120px] min-w-0 items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Link to="/panel/paquetes" aria-label="Volver a paquetes" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.08] text-muted-foreground hover:text-primary"><ArrowLeft className="h-4 w-4"/></Link>
        <div className="min-w-0">
          <p className="hidden font-mono text-[9px] font-bold tracking-widest text-primary md:block">CATÁLOGO</p>
          <h1 className="truncate text-base font-black sm:text-xl">PACK {info.name}</h1>
        </div>
      </div>
      <a href={whatsapp} target="_blank" rel="noreferrer" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-extrabold text-black hover:brightness-95 md:h-10 md:px-5 md:text-sm"><ShoppingBag className="h-3.5 w-3.5"/> LO QUIERO</a>
    </div>
  }>
    <div className="mx-auto max-w-[1120px]">
      <section className="sticky top-14 z-10 border-b border-white/[0.08] bg-background/95 px-1 pb-2 pt-2 backdrop-blur md:top-16 md:px-0 md:pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"/>
          <input aria-label="Buscar en este catálogo" placeholder="Buscar por artista o canción..." maxLength={100} value={query} onChange={e=>{setOffset(0);setQuery(e.target.value);}} className="h-10 w-full rounded-lg border border-white/[0.09] bg-secondary pl-10 pr-4 text-base outline-none focus:border-primary/50 md:text-sm"/>
        </div>
        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-1 md:flex-wrap" aria-label="Filtrar catálogo">
          {info.tabs.slice(0,1).map(([value,label])=><button key={value} type="button" aria-pressed={!demos&&tab===value} onClick={()=>selectTab(value)} className={`h-8 shrink-0 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${!demos&&tab===value?"bg-primary text-black":"border border-white/[0.09] bg-secondary text-muted-foreground hover:text-foreground"}`}>{label}</button>)}
          {demoAllowed&&<button type="button" aria-pressed={demos} onClick={toggleDemos} className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-primary px-3 text-xs font-bold ${demos?"bg-primary text-black":"text-primary hover:bg-primary/10"}`}><Headphones className="h-3.5 w-3.5"/> Recién agregados 2026</button>}
          {info.tabs.slice(1).map(([value,label])=><button key={value} type="button" aria-pressed={!demos&&tab===value} onClick={()=>selectTab(value)} className={`h-8 shrink-0 whitespace-nowrap rounded-md px-3 text-xs font-semibold ${!demos&&tab===value?"bg-primary text-black":"border border-white/[0.09] bg-secondary text-muted-foreground hover:text-foreground"}`}>{label}</button>)}
        </div>
      </section>
      <div className="mt-2 flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground"><span aria-live="polite">{busy&&rows.length===0?"Cargando catálogo…":error?"No se pudo cargar el catálogo":count+" karaokes encontrados"}</span><span>{demos?"DEMOS 2026":"CATÁLOGO"}</span></div>
      <section aria-label="Resultados del catálogo" className="mt-2 overflow-hidden rounded-lg border border-white/[0.07] bg-card">
        <div className={`hidden sm:grid ${columns} gap-2 border-b border-white/[0.06] px-3 py-3 font-mono text-[10px] font-bold tracking-wide text-muted-foreground`}><span>CANCIÓN / ARTISTA</span><span>FORMATO</span>{pack!=="basic"&&<span className="text-center">DEMO</span>}</div>
        {rows.map(track=>{
          const display=publicKaraokeDisplay(track);
          return <div key={track.id} className={`grid ${columns} min-h-[56px] items-center gap-2 border-b border-white/[0.05] px-2.5 py-2 sm:min-h-[65px] sm:px-3 last:border-b-0 hover:bg-white/[0.025]`}>
            <div className="flex min-w-0 items-center gap-2 sm:gap-3"><span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-md bg-secondary text-primary/80 sm:flex"><Music2 className="h-4 w-4"/></span><div className="min-w-0"><p className="break-words text-[13px] font-semibold">{display.title}</p><p className="break-words text-[11px] text-muted-foreground">{display.artist}</p><div className="mt-1 flex flex-wrap items-center gap-1.5"><KaraokeTypeBadges karaoke={track}/><span className="text-[10px] text-muted-foreground sm:hidden">{track.format}</span></div></div></div>
            <span className="hidden text-[10px] text-muted-foreground sm:block">{track.format}</span>
            {pack!=="basic"&&<div className="flex justify-center">{demoAllowed&&track.demoId?<button type="button" aria-label={"Escuchar demo de "+display.label} onClick={()=>setDemo(track)} className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-black hover:brightness-95"><Play className="h-3.5 w-3.5 fill-current"/></button>:<span className="hidden text-muted-foreground/40 sm:inline">—</span>}</div>}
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
