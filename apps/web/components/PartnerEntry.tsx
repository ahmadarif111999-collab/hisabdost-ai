'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { isProductionApi } from '@/lib/api';
export const partnerLogin = 'https://hisabdost-ai-web.vercel.app/login';
export function PartnerEntry({children,recover=false}:{children:ReactNode;recover?:boolean}) {
  const [ready,setReady] = useState(!isProductionApi);
  useEffect(()=>{
    if (!isProductionApi) return;
    // Avoid collecting production passwords on a branch alias. Never forward
    // query strings, fragments, cookies, form fields or an existing session.
    if (window.location.origin !== new URL(partnerLogin).origin && window.location.hostname.endsWith('.vercel.app')) {
      window.location.replace(recover ? 'https://hisabdost-ai-web.vercel.app/recover' : partnerLogin);
      return;
    }
    setReady(true);
  },[recover]);
  if(!ready)return <main className="min-h-screen bg-slate-950 grid place-items-center text-white"><a className="underline" href={recover?'https://hisabdost-ai-web.vercel.app/recover':partnerLogin}>Continue to HisabDost partner sign-in</a></main>;
  return <>{children}</>;
}
