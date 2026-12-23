'use client';
import {TransactionRegisterPage} from '@/components/TransactionRegisterPage';
import {CommercialRegisterActions} from '@/components/CommercialRegisterActions';
export default function RegisterPage(){return <div className="space-y-4"><CommercialRegisterActions kind="purchase"/><TransactionRegisterPage kind="purchase"/></div>}
