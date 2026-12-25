'use client';
import {FileActions} from '@/components/Evidence';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

import {
  FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppShell, useWorkspace } from '@/components/AppShell';
import {
  Button,
  Card,
  Input,
  Select,
} from '@/components/Card';
import {
  api,
  getBusinessId,
  setBusinessId,
} from '@/lib/api';

type ExtractedReceipt = {
  vendorName?: string;
  invoiceNumber?: string;
  date?: string;
  totalAmount?: number;
  taxAmount?: number;
  suggestedCategory?: string;
  paymentMethod?: string;
  duplicateRisk?:
    | 'low'
    | 'medium'
    | 'high';
  confidence?: number;
  requiresAccountantReview?: boolean;
  notes?: string;
  provider?: string;
  model?: string;
};

type ManualResolutionJson = {
  resolutionType?: string;
  note?: string;
  resolvedAt?: string;
  resolvedByName?: string;
};

type OcrJob = {
  id: string;
  provider: string;
  status: string;
  rawText?: string;
  extractedJson?: ExtractedReceipt;
  confidenceScore?: string | number;
  errorMessage?: string;
};

type Document = {
  id: string;
  originalFilename: string;
  documentNo?: string;
  referenceNo?: string;
  uploadedByName?: string;
  resolvedByName?: string;
  linkedReferenceNo?: string | null;
  linkedJournalReferenceNo?: string | null;
  documentType: string;
  fileType?: string | null;
  fileUrl?: string;
  ocrStatus: string;
  createdAt: string;
  linkedEntityType?: string;
  linkedEntityId?: string;
  manualJson?:
    | Record<string, unknown>
    | null;
  ocrJobs?: OcrJob[];
};

type Client = {
  id: string;
  name: string;
};

type MissingDocumentItem = {
  id: string;
  expenseDate: string;
  kind: string;
  amount: string | number;
  description?: string | null;
  documentId?: string | null;
  businessId?: string;
  businessName?: string;
};

type MissingDocumentsResponse = {
  count: number;
  items: MissingDocumentItem[];
};

type ViewMode =
  | 'documents'
  | 'missing';

type ManualFields = {
  amount: string;
  category: string;
  vendorName: string;
  date: string;
  paymentMethod: string;
  kind: string;
  description: string;
};

const emptyManual: ManualFields = {
  amount: '',
  category: '',
  vendorName: '',
  date: '',
  paymentMethod: 'cash',
  kind: 'expense',
  description: '',
};

export default function DocumentsPage() {
  const router = useRouter();
  const queryKey = useSearchParams().toString();
  const [
    file,
    setFile,
  ] = useState<File | null>(null);

  const [
    documents,
    setDocuments,
  ] = useState<Document[]>([]);

  const [
    missingItems,
    setMissingItems,
  ] = useState<
    MissingDocumentItem[]
  >([]);

  const [
    selected,
    setSelected,
  ] = useState<Document | null>(
    null,
  );

  const [
    view,
    setView,
  ] = useState<ViewMode>(
    'documents',
  );

  const [
    firmScope,
    setFirmScope,
  ] = useState(false);

  const [
    message,
    setMessage,
  ] = useState('');

  const [
    error,
    setError,
  ] = useState('');

  const [
    busy,
    setBusy,
  ] = useState(false);

  const [
    missingBusyId,
    setMissingBusyId,
  ] = useState('');

  const [
    loading,
    setLoading,
  ] = useState(true);

  const [
    manual,
    setManual,
  ] = useState<ManualFields>(
    emptyManual,
  );

  const [
    attachmentFiles,
    setAttachmentFiles,
  ] = useState<
    Record<string, File | null>
  >({});

  const [
    resolutionNotes,
    setResolutionNotes,
  ] = useState<
    Record<string, string>
  >({});

  const requestVersion = useRef(0);
  const [linkedReference, setLinkedReference] = useState('');

  function clearReferenceLink() {
    const url = new URL(window.location.href);
    if (url.searchParams.has('reference')) {
      url.searchParams.delete('reference');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    setLinkedReference('');
  }

  async function load() {
    const version = ++requestVersion.current;
    const params =
      new URLSearchParams(
        window.location.search,
      );

    const requestedView:
      ViewMode =
      params.get('missing') ===
      'true'
        ? 'missing'
        : 'documents';

    const requestedFirmScope =
      params.get('scope') ===
      'firm';
    const requestedReference = requestedView === 'documents'
      ? params.get('reference')?.trim().toUpperCase() || ''
      : '';
    setLinkedReference(requestedReference);

    const businessId =
      getBusinessId();

    setView(requestedView);
    setFirmScope(
      requestedFirmScope,
    );
    setLoading(true);
    setError('');

    if (
      requestedView === 'missing' &&
      requestedFirmScope
    ) {
      try {
        const clients =
          await api<Client[]>(
            '/firm/clients',
          );

        const results =
          await Promise.allSettled(
            clients.map(
              async (client) => {
                const missing =
                  await api<MissingDocumentsResponse>(
                    `/accounting/businesses/${client.id}/reports/missing-documents`,
                  );

                return (
                  missing.items || []
                ).map((item) => ({
                  ...item,
                  businessId:
                    client.id,
                  businessName:
                    client.name,
                }));
              },
            ),
          );

        if (version !== requestVersion.current) return;

        setMissingItems(
          results
            .flatMap((result) =>
              result.status ===
              'fulfilled'
                ? result.value
                : [],
            )
            .sort(
              (
                left,
                right,
              ) =>
                new Date(
                  right.expenseDate,
                ).getTime() -
                new Date(
                  left.expenseDate,
                ).getTime(),
            ),
        );

        setDocuments([]);
        setSelected(null);
        setLoading(false);

        return;
      } catch {
        if (version !== requestVersion.current) return;
        setFirmScope(false);
      }
    }

    if (!businessId) {
      setDocuments([]);
      setMissingItems([]);
      setSelected(null);

      setError(
        'Select a client company before viewing documents.',
      );

      setLoading(false);

      return;
    }

    try {
      const [
        documentResult,
        missingResult,
      ] = await Promise.all([
        api<Document[]>(
          `/documents/businesses/${businessId}`,
        ),
        api<MissingDocumentsResponse>(
          `/accounting/businesses/${businessId}/reports/missing-documents`,
        ),
      ]);

      if (version !== requestVersion.current || getBusinessId() !== businessId) return;

      setDocuments(
        documentResult,
      );

      setMissingItems(
        (
          missingResult.items || []
        ).map((item) => ({
          ...item,
          businessId,
          businessName:
            'Selected client',
        })),
      );

      if (requestedReference) {
        const linked = documentResult.find((document) =>
          (document.documentNo || document.referenceNo || '').toUpperCase() === requestedReference,
        ) || null;
        setSelected(linked);
        fillManualFrom(linked);
        if (!linked) {
          setError('The linked document was not found for the selected client.');
        }
      } else {
        setSelected((current) => {
          if (!current) return null;
          return documentResult.find((document) => document.id === current.id) || null;
        });
      }
    } catch (loadError) {
      if (version !== requestVersion.current || getBusinessId() !== businessId) return;
      if (requestedReference) setSelected(null);
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Could not load documents.',
      );
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    const onBusinessChanged = () => {
      clearReferenceLink();
      setDocuments([]);
      setSelected(null);
      setManual(emptyManual);
      void load();
    };
    window.addEventListener('pakbooks-business-changed', onBusinessChanged);
    return () => {
      requestVersion.current++;
      window.removeEventListener('pakbooks-business-changed', onBusinessChanged);
    };
  }, [queryKey]);

  function selectView(
    nextView: ViewMode,
  ) {
    const keepFirmScope =
      nextView === 'missing' &&
      firmScope;

    const params =
      new URLSearchParams();

    if (nextView === 'missing') {
      params.set(
        'missing',
        'true',
      );
    }

    if (keepFirmScope) {
      params.set(
        'scope',
        'firm',
      );
    }

    const query =
      params.toString();

    const target = query ? `/documents?${query}` : '/documents';
    if (query === queryKey) { void load(); }
    else { router.replace(target, { scroll: false }); }
  }

  function openClient(
    item: MissingDocumentItem,
  ) {
    if (!item.businessId) {
      return;
    }

    setBusinessId(
      item.businessId,
    );

    router.push('/documents?missing=true');
  }

  function fillManualFrom(
    document: Document | null,
  ) {
    const extracted =
      document?.ocrJobs?.[0]
        ?.extractedJson ||
      (document?.manualJson as
        | ExtractedReceipt
        | undefined) ||
      {};

    setManual({
      amount:
        extracted.totalAmount
          ? String(
              extracted.totalAmount,
            )
          : '',
      category:
        extracted.suggestedCategory ||
        '',
      vendorName:
        extracted.vendorName ||
        '',
      date:
        extracted.date || '',
      paymentMethod:
        extracted.paymentMethod ===
        'wallet'
          ? 'wallet'
          : extracted.paymentMethod ===
              'bank'
            ? 'bank'
            : 'cash',
      kind: 'expense',
      description:
        extracted.vendorName
          ? `Receipt from ${extracted.vendorName}`
          : '',
    });
  }

  async function submit(
    event: FormEvent,
  ) {
    event.preventDefault();

    const businessId =
      getBusinessId();

    if (
      !businessId ||
      !file ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setMessage('');
    setError('');

    try {
      const body =
        new FormData();

      body.append(
        'file',
        file,
      );

      const result = await api<{ documentNo?: string; document?: Document; message?: string; ocrError?: string }>(
        `/documents/businesses/${businessId}/upload?documentType=RECEIPT&process=true`,
        {
          method: 'POST',
          body,
        },
      );

      setMessage(
        result.message || `${result.documentNo || result.document?.documentNo || 'Receipt'} uploaded. Review OCR and correct fields before posting.`,
      );

      setFile(null);

      await load();
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : 'Could not upload receipt.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function attachToMissingExpense(
    item: MissingDocumentItem,
  ) {
    if (missingBusyId) {
      return;
    }

    const businessId =
      item.businessId ||
      getBusinessId();

    const attachment =
      attachmentFiles[item.id];

    if (!businessId) {
      setError(
        'Select the client company before attaching a document.',
      );

      return;
    }

    if (!attachment) {
      setError(
        'Select a receipt or document for this expense.',
      );

      return;
    }

    setMissingBusyId(item.id);
    setMessage('');
    setError('');

    try {
      const body =
        new FormData();

      body.append(
        'file',
        attachment,
      );

      const result =
        await api<{
          message?: string;
        }>(
          `/documents/businesses/${businessId}/expenses/${item.id}/attach?documentType=RECEIPT&process=true`,
          {
            method: 'POST',
            body,
          },
        );

      setAttachmentFiles(
        (current) => ({
          ...current,
          [item.id]: null,
        }),
      );

      setMessage(
        result.message ||
          'Document attached and the missing-document issue was resolved.',
      );

      await load();
    } catch (attachmentError) {
      setError(
        attachmentError instanceof
          Error
          ? attachmentError.message
          : 'Could not attach the document.',
      );
    } finally {
      setMissingBusyId('');
    }
  }

  async function resolveWithoutDocument(
    item: MissingDocumentItem,
  ) {
    if (missingBusyId) {
      return;
    }

    const businessId =
      item.businessId ||
      getBusinessId();

    const note = String(
      resolutionNotes[item.id] ||
        '',
    ).trim();

    if (!businessId) {
      setError(
        'Select the client company before resolving this item.',
      );

      return;
    }

    if (note.length < 5) {
      setError(
        'Enter a short reason explaining why no document is available.',
      );

      return;
    }

    setMissingBusyId(item.id);
    setMessage('');
    setError('');

    try {
      const result =
        await api<{
          message?: string;
        }>(
          `/documents/businesses/${businessId}/expenses/${item.id}/resolve`,
          {
            method: 'POST',
            body: JSON.stringify({
              note,
            }),
          },
        );

      setResolutionNotes(
        (current) => ({
          ...current,
          [item.id]: '',
        }),
      );

      setMessage(
        result.message ||
          'Missing-document issue marked resolved with an audit note.',
      );

      await load();
    } catch (resolveError) {
      setError(
        resolveError instanceof
          Error
          ? resolveError.message
          : 'Could not resolve the missing-document issue.',
      );
    } finally {
      setMissingBusyId('');
    }
  }

  async function processOcr(
    document: Document,
  ) {
    const businessId =
      getBusinessId();

    if (
      !businessId ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setMessage('');
    setError('');

    try {
      await api(
        `/documents/businesses/${businessId}/${document.id}/process-ocr`,
        {
          method: 'POST',
        },
      );

      setMessage(
        'OCR/AI extraction completed.',
      );

      await load();
    } catch (processError) {
      setError(
        processError instanceof
          Error
          ? processError.message
          : 'Could not process OCR.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function saveManual(
    document: Document,
  ) {
    const businessId =
      getBusinessId();

    if (
      !businessId ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setMessage('');
    setError('');

    try {
      await api(
        `/documents/businesses/${businessId}/${document.id}/manual-fields`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...manual,
            amount:
              manual.amount
                ? Number(
                    manual.amount,
                  )
                : undefined,
          }),
        },
      );

      setMessage(
        'Manual fields saved with the receipt.',
      );

      await load();
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : 'Could not save fields.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function approve(
    document: Document,
  ) {
    const businessId =
      getBusinessId();

    if (
      !businessId ||
      busy
    ) {
      return;
    }

    setBusy(true);
    setMessage('');
    setError('');

    try {
      const result = await api<{ message?: string }>(
        `/documents/businesses/${businessId}/${document.id}/approve-as-expense`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...manual,
            amount:
              manual.amount
                ? Number(
                    manual.amount,
                  )
                : undefined,
          }),
        },
      );

      setMessage(
        result.message || (manual.kind === 'purchase'
          ? 'Receipt approved and purchase recorded.'
          : 'Receipt approved and expense recorded.'),
      );

      setManual(emptyManual);

      await load();
    } catch (approveError) {
      setError(
        approveError instanceof
          Error
          ? approveError.message
          : 'Could not approve receipt.',
      );
    } finally {
      setBusy(false);
    }
  }

  const active =
    selected ||
    (!linkedReference ? documents[0] : null) ||
    null;

  const latest =
    active?.ocrJobs?.[0];

  const extracted =
    latest?.extractedJson;

  const manualResolution =
    useMemo(
      () =>
        getManualResolution(
          active,
        ),
      [active],
    );

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-emerald-700">
              {firmScope
                ? 'Firm-wide workflow'
                : 'Selected client'}
            </p>

            <h1 className="mt-1 text-3xl font-bold">
              Documents
            </h1>

            <p className="mt-1 text-slate-600">
              Attach receipts to
              existing expenses,
              resolve unavailable-document
              issues, or process new
              receipts through OCR.
            </p>
          </div>

          <div className="flex gap-2 rounded-2xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() =>
                selectView(
                  'documents',
                )
              }
              className={`rounded-xl px-4 py-2 text-sm font-semibold ${
                view ===
                'documents'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Document vault
            </button>

            <button
              type="button"
              onClick={() =>
                selectView(
                  'missing',
                )
              }
              className={`rounded-xl px-4 py-2 text-sm font-semibold ${
                view === 'missing'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Missing receipts (
              {missingItems.length})
            </button>
          </div>
        </div>

        {error && (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {message && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
            {message}
          </div>
        )}

        {loading ? (
          <Card>
            <p className="text-sm text-slate-600">
              Loading documents...
            </p>
          </Card>
        ) : view === 'missing' ? (
          <MissingDocumentsView
            items={missingItems}
            onBatch={async (rows,note)=>{
              if(missingBusyId||rows.length>25||!rows.length||!rows[0].businessId||rows.some(r=>!missingItems.includes(r)||r.businessId!==rows[0].businessId))return;
              if(!firmScope&&rows[0].businessId!==getBusinessId())return;
              setMissingBusyId('batch');
              const failed:string[]=[];
              try{
                for(const r of rows){
                  try{await api('/documents/businesses/'+r.businessId+'/expenses/'+r.id+'/resolve',{method:'POST',body:JSON.stringify({note})})}
                  catch{failed.push(r.id)}
                }
                await load();
                setMessage((rows.length-failed.length)+' resolved · '+failed.length+' unresolved. Check the refreshed list.');
              }finally{setMissingBusyId('')}
            }}
            firmScope={firmScope}
            busyId={missingBusyId}
            attachmentFiles={
              attachmentFiles
            }
            resolutionNotes={
              resolutionNotes
            }
            onAttachmentChange={(
              itemId,
              nextFile,
            ) =>
              setAttachmentFiles(
                (current) => ({
                  ...current,
                  [itemId]:
                    nextFile,
                }),
              )
            }
            onResolutionNoteChange={(
              itemId,
              note,
            ) =>
              setResolutionNotes(
                (current) => ({
                  ...current,
                  [itemId]: note,
                }),
              )
            }
            onAttach={
              attachToMissingExpense
            }
            onResolve={
              resolveWithoutDocument
            }
            onOpenClient={
              openClient
            }
            onOpenVault={() =>
              selectView(
                'documents',
              )
            }
          />
        ) : (
          <>
            <Card>
              <form
                onSubmit={submit}
                className="flex flex-col gap-3 md:flex-row md:items-center"
              >
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(
                    event,
                  ) =>
                    setFile(
                      event.target
                        .files?.[0] ||
                        null,
                    )
                  }
                  className="min-w-0 flex-1 rounded-2xl border p-4"
                  disabled={busy}
                />

                <Button
                  type="submit"
                  disabled={
                    busy || !file
                  }
                  className="disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy
                    ? 'Processing...'
                    : 'Upload Receipt + Process OCR'}
                </Button>
              </form>
            </Card>

            <div className="grid gap-6 lg:grid-cols-[0.8fr_1.2fr]">
              <Card>
                <h2 className="text-xl font-bold text-slate-900">
                  Uploaded documents
                </h2>

                <div className="mt-4 space-y-2">
                  {documents.map(
                    (document) => {
                      const resolution =
                        getManualResolution(
                          document,
                        );

                      return (
                        <button
                          key={
                            document.id
                          }
                          type="button"
                          onClick={() => {
                            clearReferenceLink();
                            setError('');
                            setSelected(
                              document,
                            );

                            fillManualFrom(
                              document,
                            );
                          }}
                          className={`w-full rounded-2xl border p-3 text-left text-sm ${
                            active?.id ===
                            document.id
                              ? 'border-brand-500 bg-brand-50'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                          }`}
                        >
                          <p className="font-semibold text-slate-900">
                            {resolution
                              ? `${document.documentNo || document.referenceNo || 'DOC pending'} — Manual document resolution`
                              : document.originalFilename}
                          </p>

                          <p className="mt-1 text-xs text-slate-500">
                            {resolution
                              ? 'Resolved without attachment'
                              : `${document.documentType} — OCR: ${document.ocrStatus}`}
                            {document.linkedEntityType
                              ? ` — linked: ${document.linkedReferenceNo || document.linkedEntityType}`
                              : ''}
                          </p>
                        </button>
                      );
                    },
                  )}

                  {!documents.length && (
                    <p className="rounded-2xl border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">
                      No documents yet.
                    </p>
                  )}
                </div>
              </Card>

              <Card>
                {!active ? (
                  <p className="text-sm text-slate-500">
                    Upload a receipt
                    to see OCR
                    extraction here.
                  </p>
                ) : manualResolution ? (
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-xl font-bold text-slate-900">
                        {active.documentNo || active.referenceNo || 'DOC pending'} — Missing-document resolution
                      </h2>

                      <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-xs font-bold uppercase text-emerald-700">
                        Resolved
                      </span>
                    </div>

                    <p className="mt-2 text-sm text-slate-500">
                      This record
                      confirms that the
                      missing-document
                      issue was reviewed
                      and closed without
                      a file attachment.
                    </p>

                    <div className="mt-5 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                        Resolution reason
                      </p>

                      <p className="mt-2 whitespace-pre-wrap text-sm font-semibold text-slate-800">
                        {manualResolution.note ||
                          'No note available.'}
                      </p>
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <Info
                        label="Resolved at"
                        value={formatDateTime(
                          manualResolution.resolvedAt,
                        )}
                      />

                      <Info label="Resolved by" value={active.resolvedByName || manualResolution.resolvedByName || 'Unknown user'} />
                      <Info label="Journal reference" value={active.linkedJournalReferenceNo || '-'} />
                      <Info
                        label="Linked record"
                        value={
                          active.linkedReferenceNo || active.linkedEntityType ||
                          '-'
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                      <div>
                        <h2 className="text-xl font-bold text-slate-900">
                          {
                            active.originalFilename
                          }
                        </h2>

                        <p className="mt-1 text-sm text-slate-500">
                          OCR status:{' '}
                          {
                            active.ocrStatus
                          }
                          {active.linkedEntityType
                            ? ` • Linked to ${active.linkedReferenceNo || active.linkedEntityType}`
                            : ''}
                        </p>
                      </div>

                      {!active.linkedEntityType && (
                        <button
                          type="button"
                          onClick={() =>
                            void processOcr(
                              active,
                            )
                          }
                          disabled={
                            busy
                          }
                          className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Re-run OCR
                        </button>
                      )}
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      {active.fileType!=='application/x-hisabdost-manual-resolution'&&(active.documentNo||active.referenceNo)&&<div className="sm:col-span-2"><FileActions key={active.documentNo||active.referenceNo} reference={active.documentNo||active.referenceNo||''}/></div>}
                      <Info label="Document reference" value={active.documentNo || active.referenceNo || 'DOC pending'} />
                      <Info label="Uploaded by" value={active.uploadedByName || 'Unknown user'} />
                      <Info label="Journal reference" value={active.linkedJournalReferenceNo || '-'} />
                      <Info label="Linked record" value={active.linkedReferenceNo || active.linkedEntityType || '-'} />
                    </div>

                    {latest?.errorMessage && (
                      <p className="mt-4 rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        {
                          latest.errorMessage
                        }
                      </p>
                    )}

                    {extracted && (
                      <div className="mt-5 grid gap-3 sm:grid-cols-2">
                        <Info
                          label="Vendor"
                          value={
                            extracted.vendorName ||
                            '-'
                          }
                        />

                        <Info
                          label="Invoice no."
                          value={
                            extracted.invoiceNumber ||
                            '-'
                          }
                        />

                        <Info
                          label="Date"
                          value={
                            extracted.date ||
                            '-'
                          }
                        />

                        <Info
                          label="Total"
                          value={
                            extracted.totalAmount
                              ? `Rs. ${Number(
                                  extracted.totalAmount,
                                ).toLocaleString(
                                  'en-PK',
                                )}`
                              : '-'
                          }
                        />

                        <Info
                          label="Category"
                          value={
                            extracted.suggestedCategory ||
                            '-'
                          }
                        />

                        <Info
                          label="Confidence"
                          value={
                            extracted.confidence !==
                            undefined
                              ? `${Math.round(
                                  Number(
                                    extracted.confidence,
                                  ) *
                                    100,
                                )}%`
                              : latest?.confidenceScore
                                ? `${Math.round(
                                    Number(
                                      latest.confidenceScore,
                                    ) *
                                      100,
                                  )}%`
                                : '-'
                          }
                        />
                      </div>
                    )}

                    {extracted?.duplicateRisk ===
                      'high' && (
                      <p className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                        Possible duplicate
                        receipt. Review
                        before posting.
                      </p>
                    )}

                    {extracted?.requiresAccountantReview && (
                      <p className="mt-4 rounded-2xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-700">
                        Tax or
                        compliance-sensitive
                        receipt.
                        Accountant review
                        recommended.
                      </p>
                    )}

                    {latest?.rawText && (
                      <details className="mt-4 rounded-2xl border border-slate-200 p-4">
                        <summary className="cursor-pointer text-sm font-semibold text-slate-700">
                          View OCR raw
                          text
                        </summary>

                        <pre className="mt-3 whitespace-pre-wrap text-xs text-slate-600">
                          {
                            latest.rawText
                          }
                        </pre>
                      </details>
                    )}

                    {!active.linkedEntityType && (
                      <div className="mt-6 border-t border-slate-200 pt-5">
                        <h3 className="font-bold text-slate-900">
                          Manual
                          correction +
                          approval
                        </h3>

                        <p className="mt-1 text-sm text-slate-500">
                          Use this when
                          handwriting or
                          OCR is unclear.
                          The image stays
                          attached as
                          proof.
                        </p>

                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <Input
                            value={
                              manual.vendorName
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                vendorName:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            placeholder="Vendor or supplier name"
                            disabled={
                              busy
                            }
                          />

                          <Input
                            value={
                              manual.amount
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                amount:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            placeholder="Amount e.g. 18450"
                            type="number"
                            disabled={
                              busy
                            }
                          />

                          <Input
                            value={
                              manual.date
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                date:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            type="date"
                            disabled={
                              busy
                            }
                          />

                          <Input
                            value={
                              manual.category
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                category:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            placeholder="Category e.g. electricity"
                            disabled={
                              busy
                            }
                          />

                          <Select
                            value={
                              manual.paymentMethod
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                paymentMethod:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            disabled={
                              busy
                            }
                          >
                            <option value="cash">
                              Cash
                            </option>

                            <option value="bank">
                              Bank
                            </option>

                            <option value="wallet">
                              Wallet
                            </option>

                            <option value="payable">
                              Payable
                            </option>
                          </Select>

                          <Select
                            value={
                              manual.kind
                            }
                            onChange={(
                              event,
                            ) =>
                              setManual({
                                ...manual,
                                kind:
                                  event
                                    .target
                                    .value,
                              })
                            }
                            disabled={
                              busy
                            }
                          >
                            <option value="expense">
                              Expense
                            </option>

                            <option value="purchase">
                              Purchase /
                              Stock
                            </option>
                          </Select>
                        </div>

                        <textarea
                          value={
                            manual.description
                          }
                          onChange={(
                            event,
                          ) =>
                            setManual({
                              ...manual,
                              description:
                                event
                                  .target
                                  .value,
                            })
                          }
                          placeholder="Description optional"
                          rows={3}
                          disabled={busy}
                          className="mt-3 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-brand-500 disabled:opacity-60"
                        />

                        <div className="mt-4 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void saveManual(
                                active,
                              )
                            }
                            disabled={
                              busy
                            }
                            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            Save Fields
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void approve(
                                active,
                              )
                            }
                            disabled={
                              busy
                            }
                            className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            Approve &
                            Record
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </Card>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

function MissingDocumentsView({
  items,onBatch,
  firmScope,
  busyId,
  attachmentFiles,
  resolutionNotes,
  onAttachmentChange,
  onResolutionNoteChange,
  onAttach,
  onResolve,
  onOpenClient,
  onOpenVault,
}: {
  items: MissingDocumentItem[];
  onBatch:(items:MissingDocumentItem[],note:string)=>Promise<void>;
  firmScope: boolean;
  busyId: string;
  attachmentFiles: Record<
    string,
    File | null
  >;
  resolutionNotes: Record<
    string,
    string
  >;
  onAttachmentChange: (
    itemId: string,
    file: File | null,
  ) => void;
  onResolutionNoteChange: (
    itemId: string,
    note: string,
  ) => void;
  onAttach: (
    item: MissingDocumentItem,
  ) => void;
  onResolve: (
    item: MissingDocumentItem,
  ) => void;
  onOpenClient: (
    item: MissingDocumentItem,
  ) => void;
  onOpenVault: () => void;
}) {
  const {firmAccess}=useWorkspace();
  const [filters,F]=useState({client:'',start:'',end:'',min:'',max:''}),[chosen,S]=useState<string[]>([]),[note,N]=useState(''),[activeId,A]=useState('');
  const modal=useRef<HTMLDialogElement>(null);
  useEffect(()=>{if(activeId)modal.current?.showModal()},[activeId]);
  const companies=Array.from(new Map(items.map(i=>[i.businessId,i.businessName])));
  const filtered=items.filter(i=>(!filters.client||i.businessId===filters.client)&&(!filters.start||i.expenseDate.slice(0,10)>=filters.start)&&(!filters.end||i.expenseDate.slice(0,10)<=filters.end)&&(!filters.min||Number(i.amount)>=Number(filters.min))&&(!filters.max||Number(i.amount)<=Number(filters.max)));
  const selected=filtered.filter(i=>chosen.includes(i.id));
  const field=(key:keyof typeof filters)=>({className:'block w-full border rounded p-2 mt-1 bg-white',value:filters[key],onChange:(e:{target:{value:string}})=>{F({...filters,[key]:e.target.value});S([]);N('')}});

  return (
    <Card>
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Expenses and
            purchases without
            documents
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            Attach supporting
            evidence, or close the
            issue with a mandatory
            audit note when no
            document is available.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenVault}
          className="rounded-2xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-700"
        >
          Open document vault
        </button>
      </div>

      <fieldset disabled={!!busyId} className="mt-5 space-y-4 text-sm">
       <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
       {firmScope&&<label>Company<select {...field('client')}><option value="">All companies</option>{companies.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
       <label>From date<input type="date" {...field('start')}/></label><label>To date<input type="date" {...field('end')}/></label>
       <label>Minimum amount<input type="number" min="0" {...field('min')}/></label><label>Maximum amount<input type="number" min="0" {...field('max')}/></label></div>
       <p className="font-semibold">{filtered.length} of {items.length} missing · PKR {filtered.reduce((a,r)=>a+Number(r.amount),0).toLocaleString('en-PK',{minimumFractionDigits:2,maximumFractionDigits:2})}</p>
       <div className="max-h-96 overflow-auto divide-y">{filtered.map(r=><div key={r.id} className="flex gap-3 items-center py-3">
       {firmAccess&&<input type="checkbox" aria-label={'Select '+r.description} checked={chosen.includes(r.id)} disabled={!chosen.includes(r.id)&&(selected.length>=25||!!selected.length&&r.businessId!==selected[0].businessId)} onChange={e=>S(e.target.checked?[...chosen,r.id]:chosen.filter(id=>id!==r.id))}/>}
       <button className="flex-1 grid grid-cols-2 md:grid-cols-4 gap-2 text-left hover:text-emerald-700" onClick={()=>A(r.id)}><span>{r.expenseDate.slice(0,10).split('-').reverse().join('/')}</span><span>{r.businessName}</span><span className="truncate font-semibold">{r.description||r.kind}</span><span className="text-right tabular-nums">{Number(r.amount).toLocaleString('en-PK',{minimumFractionDigits:2})} ›</span></button>
       </div>)}</div>
       {!!selected.length&&<div className="flex gap-3 flex-wrap"><input className="flex-1 rounded border px-3" aria-label="Resolution reason" placeholder="Reason for missing evidence" maxLength={400} value={note} onChange={e=>N(e.target.value)}/><button className="bg-emerald-700 rounded px-3 py-2 text-white disabled:opacity-40" disabled={note.trim().length<5} onClick={()=>{if(confirm('Resolve '+selected.length+' missing items for '+selected[0].businessName+' with this audit note?'))void onBatch(selected,note.trim())}}>Resolve selected ({selected.length})</button></div>}
      </fieldset>
      <div className="mt-5 space-y-4">
        {filtered.length ? (
          filtered.filter(r=>r.id===activeId).map((item) => {
            const itemBusy =
              busyId === item.id;

            return (
              <dialog ref={modal} onClose={()=>A('')} aria-label="Expense details"
                key={`${
                  item.businessId ||
                  'client'
                }-${item.id}`}
                className="ml-auto mr-0 my-0 p-5 w-full max-w-xl h-screen max-h-screen backdrop:bg-slate-950/40"
              >
                <button className="mb-4 rounded border px-3 py-2" onClick={()=>modal.current?.close()}>Close details</button>
                <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold text-slate-900">
                        {item.description ||
                          item.kind ||
                          'Expense'}
                      </p>

                      <span className="rounded-full border border-amber-200 bg-white px-2.5 py-1 text-xs font-bold uppercase text-amber-700">
                        Document
                        missing
                      </span>
                    </div>

                    {firmScope &&
                      item.businessName && (
                        <p className="mt-1 text-sm font-semibold text-emerald-700">
                          {
                            item.businessName
                          }
                        </p>
                      )}

                    <p className="mt-1 text-sm text-slate-500">
                      {formatDate(
                        item.expenseDate,
                      )}{' '}
                      •{' '}
                      {String(
                        item.kind ||
                          'expense',
                      ).replaceAll(
                        '_',
                        ' ',
                      )}
                    </p>
                  </div>

                  <div className="flex flex-col items-start gap-2 md:items-end">
                    <p className="text-lg font-bold text-slate-900">
                      Rs.{' '}
                      {Number(
                        item.amount || 0,
                      ).toLocaleString(
                        'en-PK',
                      )}
                    </p>

                    {firmScope &&
                      item.businessId && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenClient(
                              item,
                            )
                          }
                          className="rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          Open client
                          documents
                        </button>
                      )}
                  </div>
                </div>

                <div className="mt-4 grid gap-4 border-t border-amber-200 pt-4 lg:grid-cols-2">
                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <p className="text-sm font-bold text-slate-900">
                      Attach receipt or
                      document
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      The file will be
                      linked directly
                      to this accounting
                      entry and OCR will
                      run automatically.
                    </p>

                    <input
                      type="file"
                      accept="image/*,.pdf"
                      onChange={(
                        event,
                      ) =>
                        onAttachmentChange(
                          item.id,
                          event.target
                            .files?.[0] ||
                            null,
                        )
                      }
                      disabled={Boolean(
                        busyId,
                      )}
                      className="mt-3 block w-full text-sm text-slate-600 file:mr-3 file:rounded-xl file:border-0 file:bg-slate-900 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white"
                    />

                    {attachmentFiles[
                      item.id
                    ] && (
                      <p className="mt-2 text-xs font-semibold text-emerald-700">
                        Selected:{' '}
                        {
                          attachmentFiles[
                            item.id
                          ]?.name
                        }
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        onAttach(item)
                      }
                      disabled={
                        Boolean(
                          busyId,
                        ) ||
                        !attachmentFiles[
                          item.id
                        ]
                      }
                      className="mt-3 w-full rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {itemBusy
                        ? 'Attaching...'
                        : 'Attach & Resolve'}
                    </button>
                  </div>

                  <div className="rounded-2xl border border-slate-200 bg-white p-4">
                    <p className="text-sm font-bold text-slate-900">
                      Resolve without a
                      document
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      Use only after
                      review. The reason
                      is stored as a
                      linked resolution
                      record and audit
                      log.
                    </p>

                    <textarea
                      value={
                        resolutionNotes[
                          item.id
                        ] || ''
                      }
                      onChange={(
                        event,
                      ) =>
                        onResolutionNoteChange(
                          item.id,
                          event.target
                            .value,
                        )
                      }
                      disabled={Boolean(
                        busyId,
                      )}
                      rows={3}
                      placeholder="Example: Original receipt was lost; payment verified from supplier statement."
                      className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-amber-400 disabled:opacity-60"
                    />

                    <button
                      type="button"
                      onClick={() =>
                        onResolve(item)
                      }
                      disabled={
                        Boolean(
                          busyId,
                        ) ||
                        String(
                          resolutionNotes[
                            item.id
                          ] || '',
                        ).trim()
                          .length < 5
                      }
                      className="mt-3 w-full rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-800 hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {itemBusy
                        ? 'Resolving...'
                        : 'Mark Resolved with Note'}
                    </button>
                  </div>
                </div>
              </dialog>
            );
          })
        ) : (
          <div className="rounded-2xl border border-dashed border-emerald-300 bg-emerald-50 px-4 py-10 text-center">
            <p className="font-semibold text-emerald-800">
              No missing documents
              found
            </p>

            <p className="mt-1 text-sm text-emerald-700">
              All recorded expenses
              and purchases currently
              have supporting
              evidence or a
              documented resolution.
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}

function getManualResolution(
  document: Document | null,
): ManualResolutionJson | null {
  if (
    !document ||
    document.fileType !==
      'application/x-hisabdost-manual-resolution'
  ) {
    return null;
  }

  return (
    document.manualJson || {}
  ) as ManualResolutionJson;
}

function formatDate(
  value?: string | null,
) {
  if (!value) {
    return '-';
  }

  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime(),
    )
  ) {
    return '-';
  }

  return new Intl.DateTimeFormat(
    'en-PK',
    {
      timeZone:
        'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    },
  ).format(date);
}

function formatDateTime(
  value?: string | null,
) {
  if (!value) {
    return '-';
  }

  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime(),
    )
  ) {
    return '-';
  }

  return new Intl.DateTimeFormat(
    'en-PK',
    {
      timeZone:
        'Asia/Karachi',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    },
  ).format(date);
}

function Info({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  const reference = String(value || '').trim().toUpperCase();
  const match = /^(JE|EXP|PUR|REC|PAY)-\d{4}-\d{6,}$/.exec(reference);
  const routes: Record<string, string> = { JE: '/journals', EXP: '/expenses', PUR: '/purchases', REC: '/cash-bank', PAY: '/cash-bank' };
  const href = match && (label === 'Journal reference' || label === 'Linked record')
    ? `${routes[match[1]]}?reference=${encodeURIComponent(reference)}` : null;
  return (
    <div className="rounded-2xl bg-slate-50 p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </p>

      <p className="mt-1 text-sm font-semibold text-slate-800">
        {href ? <Link href={href} className="text-blue-700 hover:underline">{value}</Link> : value}
      </p>
    </div>
  );
}
