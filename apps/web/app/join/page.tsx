"use client";
import { FormEvent, useRef, useState } from "react";
import Link from "next/link";
import { PartnerEntry } from "@/components/PartnerEntry";
import { Button, Card, Input } from "@/components/Card";
import { api, clearToken } from "@/lib/api";

type Offer = {
  mode: "existing" | "enroll";
  company: string;
  designation: string;
  role: string;
  defaults: string;
  extras: string[];
};
export default function Join() {
  return (
    <PartnerEntry join>
      <Invitation />
    </PartnerEntry>
  );
}
function Invitation() {
  const [offer, setOffer] = useState<Offer>(),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(false),
    [error, setError] = useState("");
  const proof = useRef<{ email: string; code: string } | null>(null);
  const lock = useRef(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current) return;
    const fields = new FormData(e.currentTarget);
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!offer) {
        const input = {
          email: String(fields.get("email")).trim().toLowerCase(),
          code: String(fields.get("code")).trim(),
        };
        const r = await api<Offer>("/team/check", {
          method: "POST",
          skipAuth: true,
          body: JSON.stringify(input),
        });
        if (!r?.company || !r.role) throw Error("Unable to verify invitation.");
        proof.current = input;
        setOffer(r);
      } else {
        if (
          offer.mode === "enroll" &&
          fields.get("password") !== fields.get("confirm")
        )
          throw Error("Passwords must match.");
        const r = await api<{ ok: boolean }>("/team/accept", {
          method: "POST",
          skipAuth: true,
          body: JSON.stringify({
            ...proof.current,
            mode: offer.mode,
            name: fields.get("name") || "",
            password: fields.get("password"),
          }),
        });
        if (!r.ok) throw Error("Unable to confirm acceptance.");
        proof.current = null;
        clearToken();
        setDone(true);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Check the invitation details.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-md">
        <Card>
          <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
            HisabDost AI · ProBiz Consultants
          </p>
          <h1 className="mb-4 mt-2 text-2xl font-bold">
            {done
              ? "Invitation accepted"
              : offer
                ? "Review your access"
                : "Join HisabDost AI"}
          </h1>
          {done ? (
            <p className="mb-4 text-sm" role="status">
              Sign in with your individual email and password.
            </p>
          ) : (
            <form
              key={offer ? "review" : "code"}
              className="mb-4"
              onSubmit={submit}
            >
              <fieldset disabled={busy} className="min-w-0 space-y-4 text-sm">
                {!offer ? (
                  <>
                    <p>
                      Enter the email and private invitation code from your
                      message. Codes expire after 24 hours.
                    </p>
                    <label className="block">
                      Invited email
                      <Input
                        type="email"
                        name="email"
                        autoComplete="username"
                        required
                      />
                    </label>
                    <label className="block">
                      Invitation code
                      <Input
                        type="password"
                        name="code"
                        autoComplete="one-time-code"
                        maxLength={64}
                        required
                      />
                    </label>
                  </>
                ) : (
                  <>
                    <div className="space-y-1 break-words rounded-lg bg-slate-50 p-4">
                      <h2 className="font-bold">{offer.company}</h2>
                      <p>
                        {offer.role} · {offer.designation}
                      </p>
                      <p>{offer.defaults}</p>
                      {offer.extras.map((x) => (
                        <p className="font-medium text-emerald-800" key={x}>
                          {x}
                        </p>
                      ))}
                    </div>
                    {offer.mode === "enroll" ? (
                      <>
                        <label className="block">
                          Your name
                          <Input
                            name="name"
                            autoComplete="name"
                            maxLength={80}
                            required
                          />
                        </label>
                        <label className="block">
                          Set your password (at least 12 characters)
                          <Input
                            type="password"
                            name="password"
                            minLength={12}
                            maxLength={72}
                            autoComplete="new-password"
                            required
                          />
                        </label>
                        <label className="block">
                          Confirm password
                          <Input
                            type="password"
                            name="confirm"
                            minLength={12}
                            maxLength={72}
                            autoComplete="new-password"
                            required
                          />
                        </label>
                      </>
                    ) : (
                      <label className="block">
                        Your existing HisabDost password
                        <Input
                          type="password"
                          name="password"
                          autoComplete="current-password"
                          required
                        />
                      </label>
                    )}
                    <p className="text-xs text-slate-600">
                      Accepting ends previous sessions. You will sign in again.
                    </p>
                  </>
                )}
                {error && (
                  <p role="alert" className="text-red-800">
                    {error}
                  </p>
                )}
                <Button type="submit">
                  {busy
                    ? "Checking…"
                    : offer
                      ? "Accept invitation"
                      : "Review invitation"}
                </Button>
              </fieldset>
            </form>
          )}
          <Link
            className="text-sm font-semibold text-emerald-800 underline"
            href="/login"
          >
            Return to login
          </Link>
        </Card>
      </div>
    </main>
  );
}
