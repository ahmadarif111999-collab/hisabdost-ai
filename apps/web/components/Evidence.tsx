"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useWorkspace } from "./AppShell";
import { api, getBusinessId } from "@/lib/api";
type RecordFile = { reference: string; filename: string; linked: boolean };
type Options = { businessId: string; target: string; files: RecordFile[] };
const base = (b: string, r: string) =>
  "/evidence/businesses/" + encodeURIComponent(b) + "/" + encodeURIComponent(r);
const link = "text-emerald-800 underline disabled:opacity-50";
export function FileActions({ reference }: { reference: string }) {
  const { businessId } = useWorkspace();
  const [preview, setPreview] = useState<{
      url: string;
      mime: string;
      text?: string;
    }>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const version = useRef(0);
  useEffect(() => {
    setBusy(false);
    setPreview(undefined);
    setError("");
    return () => {
      version.current++;
    };
  }, [reference, businessId]);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  async function open(mode: "preview" | "download") {
    if (busy || getBusinessId() !== businessId) return;
    const n = ++version.current;
    setError("");
    setBusy(true);
    try {
      const blob = await api<Blob>(base(businessId, reference) + "/" + mode, {
        binary: true,
      });
      const mime = blob.type.split(";")[0];
      const text =
        mode === "preview" && mime === "text/plain"
          ? await blob.text()
          : undefined;
      if (n !== version.current || businessId !== getBusinessId()) return;
      const url = URL.createObjectURL(blob);
      if (mode === "download") {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download =
          reference +
          ({
            "image/jpeg": ".jpg",
            "image/png": ".png",
            "application/pdf": ".pdf",
            "text/plain": ".txt",
          }[mime] || ".bin");
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
      } else setPreview({ url, mime, text });
    } catch (e) {
      if (n === version.current)
        setError(e instanceof Error ? e.message : "Unable to open this file.");
    } finally {
      if (n === version.current) setBusy(false);
    }
  }
  return (
    <div className="my-2 text-sm print:hidden">
      <div className="flex flex-wrap gap-4">
        <button
          type="button"
          className={link}
          disabled={busy}
          onClick={() => (preview ? setPreview(undefined) : open("preview"))}
        >
          {preview ? "Close preview" : "Private preview"}
        </button>
        <button
          type="button"
          className={link}
          disabled={busy}
          onClick={() => open("download")}
        >
          Download original
        </button>
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {preview && (
        <div className="mt-3 max-h-[70vh] overflow-auto rounded border bg-white p-2">
          {preview.mime === "text/plain" ? (
            <pre className="whitespace-pre-wrap break-words">
              {preview.text}
            </pre>
          ) : preview.mime === "application/pdf" ? (
            <iframe
              title={"Private PDF " + reference}
              src={preview.url}
              className="h-[60vh] w-full"
            />
          ) : (
            <img
              alt={"Private document " + reference}
              src={preview.url}
              className="mx-auto max-w-full"
            />
          )}
        </div>
      )}
    </div>
  );
}
export function Evidence({ reference }: { reference: string }) {
  const { businessId } = useWorkspace();
  return (
    <EvidencePanel
      key={businessId + ":" + reference}
      businessId={businessId}
      reference={reference}
    />
  );
}
function EvidencePanel({
  businessId,
  reference,
}: {
  businessId: string;
  reference: string;
}) {
  const [data, setData] = useState<Options>(),
    [selected, setSelected] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const upload = useRef<{ file: File; id: string }>();
  const lock = useRef(false),
    fileInput = useRef<HTMLInputElement>(null);
  const path = base(businessId, reference);
  async function run(action: "load" | "link" | "upload") {
    if (lock.current || getBusinessId() !== businessId) return;
    lock.current = true;
    setBusy(true);
    setError("");
    let document = action === "upload" ? "" : selected;
    try {
      if (action === "upload") {
        const file = fileInput.current?.files?.[0];
        if (!file) throw new Error("First choose a file.");
        if (upload.current?.file !== file)
          upload.current = { file, id: crypto.randomUUID() };
        const form = new FormData();
        form.append("file", file);
        const result = await api<{ documentNo: string }>(
          "/documents/businesses/" +
            encodeURIComponent(businessId) +
            "/upload?documentType=OTHER&uploadId=" +
            upload.current.id,
          { method: "POST", body: form },
        );
        if (getBusinessId() !== businessId) return;
        upload.current = undefined;
        if (fileInput.current) fileInput.current.value = "";
        if (!result.documentNo)
          throw new Error(
            "Review the document vault before retrying the upload.",
          );
        document = result.documentNo;
        setSelected(document);
        setData((old) =>
          old
            ? {
                ...old,
                files: [
                  { reference: document, filename: file.name, linked: false },
                  ...old.files,
                ],
              }
            : old,
        );
      }
      if (action !== "load") {
        if (!document) throw new Error("Choose a document to link.");
        await api(path, { method: "POST", body: JSON.stringify({ document }) });
        if (getBusinessId() !== businessId) return;
        setSelected("");
      }
      const r = await api<Options>(path);
      if (getBusinessId() === businessId && r.businessId === businessId)
        setData(r);
    } catch (e) {
      setError(
        (action === "upload" && document
          ? "Upload retained in the vault as " +
            document +
            ". Retry linking it. "
          : "") +
          (e instanceof Error ? e.message : "Unable to load supporting files."),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <section className="mt-4 min-w-0 space-y-3 break-words rounded-lg border bg-white p-4 text-sm print:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold">Supporting files</h3>
        <button
          className={link}
          type="button"
          disabled={busy}
          onClick={() => run("load")}
        >
          {data ? "Refresh files" : "Open supporting files"}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}
      {data && (
        <>
          <p className="text-xs text-slate-500">
            Linked to {data.target} · Private company vault
          </p>
          {data.files
            .filter((f) => f.linked)
            .map((f) => (
              <div key={f.reference} className="border-t pt-3">
                <Link
                  className={link}
                  href={
                    "/documents/reference/" +
                    encodeURIComponent(f.reference) +
                    "?company=" +
                    businessId
                  }
                >
                  {f.reference} · {f.filename}
                </Link>
                <FileActions reference={f.reference} />
              </div>
            ))}
          {!data.files.some((f) => f.linked) && <p>No uploaded file linked.</p>}
          <fieldset
            disabled={busy}
            className="grid min-w-0 gap-4 sm:grid-cols-2"
          >
            <div className="min-w-0">
              <label>
                Choose from vault
                <select
                  className="my-2 block w-full rounded border p-2"
                  value={selected}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">Select an unlinked file</option>
                  {data.files
                    .filter((f) => !f.linked)
                    .map((f) => (
                      <option value={f.reference} key={f.reference}>
                        {f.reference} · {f.filename}
                      </option>
                    ))}
                </select>
              </label>
              <button
                type="button"
                className={link}
                disabled={!selected}
                onClick={() => run("link")}
              >
                Link selected file
              </button>
            </div>
            <div className="min-w-0">
              <label>
                New supporting file
                <input
                  ref={fileInput}
                  type="file"
                  className="my-2 block w-full py-1"
                />
              </label>
              <button
                type="button"
                className={link}
                onClick={() => run("upload")}
              >
                Upload and link
              </button>
            </div>
          </fieldset>
        </>
      )}
    </section>
  );
}
