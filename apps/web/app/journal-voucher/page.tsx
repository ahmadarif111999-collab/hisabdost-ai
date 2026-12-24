'use client';
import {useWorkspace} from '@/components/AppShell';
import {ClientRequired} from '@/components/ClientRequired';
import {JournalEditor} from '@/components/JournalEditor';
export default function JournalVoucherPage(){
  const {businessId}=useWorkspace();
  return <ClientRequired><JournalEditor key={businessId} businessId={businessId}/></ClientRequired>;
}
