export type Client = {
  id: string;
  name: string;
  city?: string;
  businessType?: string;
  nextDeadline?: {
    title: string;
    dueDate: string;
  } | null;
};

type Member = {
  id: string;
  role: string;
  user: {
    name: string;
    email: string;
  };
};

export type Dashboard = {
  canManageTeam:boolean;
  firm: {
    id: string;
    name: string;
    planName: string;
    clientSlotLimit: number;
    firmUserLimit: number;
  };
  clientSlotsUsed: number;
  clientSlotLimit: number;
  clients: Client[];
  members: Member[];
  pendingAiActions: number;
  pendingAccountHeadRequests?: number;
  pendingReportRequests?: number;
  missingDocuments: number;
  clientPendingInvoices: number;
};
