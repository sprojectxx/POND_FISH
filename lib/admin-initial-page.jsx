'use client';

import {createContext,useContext,useEffect,useState} from 'react';

export const AdminInitialPageContext=createContext(null);

// The layout owns the seed and clears it once a mounted consumer accepts it.
// The consumer keeps only its own initial response, including a retryable
// page failure. StrictMode's repeated effects must not initiate a second GET.
export function useAdminInitialPage(page) {
  const context=useContext(AdminInitialPageContext);
  const [initial]=useState(()=>context?.seed?.payload?.page===page
    ? {seed:context.seed,consume:context.consume}:null);
  useEffect(()=>{
    if(initial) initial.consume(initial.seed);
  },[initial]);
  return initial?.seed.payload??null;
}

export function initialAdminPage(pathname,isAdminSubdomain) {
  const path=String(pathname||'').replace(/\/+$/,'')||'/';
  if(path==='/admin'||(isAdminSubdomain&&path==='/')) return 'overview';
  if(path==='/admin/sales-controls'||(isAdminSubdomain&&path==='/sales-controls')) return 'sales-controls';
  if(path==='/admin/fish'||(isAdminSubdomain&&path==='/fish')) return 'fish';
  return null;
}
