"use client";
import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useWorkspace } from "@/components/AppShell";
import { Card, Button, Input, Select } from "@/components/Card";
import { api } from "@/lib/api";

type Role = { id: string; label: string; defaults: string; extras: string[] };
type Member = {
  revision: string;
  id: string;
  userId: string;
  businessId?: string;
  user: { email: string; name: string };
  designation: string | null;
  role: string;
  extraAccess: string[];
};
type Pending = {
  id: string;
  email: string;
  role: string;
  businessId: string | null;
  expiresAt: string;
};
type Team = {
  roles: Role[];
  companies: { id: string; name: string }[];
  mailEnabled: boolean;
  capabilities: Record<string, string>;
  firm: Member[];
  clients: Member[];
  limit: number;
  invitations: Pending[];
};
type Action = {
  id: string;
  action: "cancel" | "firm" | "client" | "edit-client" | "edit-firm";
  edit?: Member;
  label: string;
};
const link = "font-semibold text-emerald-800 underline";
const label = "grid min-w-0 gap-1 text-sm font-medium text-slate-700";
const staffPresets = [
  { title: "Sales coordinator", grant: "CUSTOMER_EDIT" },
  { title: "Purchasing assistant", grant: "VENDOR_EDIT" },
  { title: "Operations coordinator", grant: "CENTRE_EDIT" },
];

function Rights({
  role,
  capabilities,
  initial,
  selected,
  change,
}: {
  role: Role;
  capabilities: Record<string, string>;
  initial?: string[];
  selected?: string[];
  change?: (ids: string[]) => void;
}) {
  const [draft, set] = useState(initial || []),
    [query, Q] = useState("");
  const values = selected || draft;
  const grants = role.extras.filter((id) => !id.startsWith("LIMIT_"));
  const limits = role.extras.filter((id) => id.startsWith("LIMIT_"));
  const categories = Array.from(
    new Set(limits.map((id) => capabilities[id].split(" · ")[1])),
  );
  function check(id: string) {
    const restricted = id.startsWith("LIMIT_"),
      checked = values.includes(id);
    const label = restricted
      ? capabilities[id].split(" · ").slice(2).join(" · ")
      : capabilities[id];
    return (
      <label key={id} className="flex gap-2 items-start py-1.5">
        <input
          type="checkbox"
          className="mt-1 accent-emerald-700"
          checked={checked}
          onChange={(e) => {
            const next = e.target.checked
              ? [...values, id]
              : values.filter((x) => x !== id);
            set(next);
            change?.(next);
          }}
        />
        <span>{label}</span>
      </label>
    );
  }
  const summary = (ids: string[]) =>
    ids.length
      ? ids.map((id) => capabilities[id]).join(" • ")
      : "Role defaults";
  return (
    <div className="space-y-3 text-sm">
      {initial &&
        values.map((id) => (
          <input type="hidden" key={id} name="extraAccess" value={id} />
        ))}
      {!!grants.length && (
        <div>
          <h3 className="font-semibold">Additional access</h3>
          {grants.map(check)}
          {values.includes("MATCH_INVOICES") && (
            values.some(id => id === "LIMIT_ALLOCATE" || id === "LIMIT_SUBLEDGER")
              ? <p className="text-amber-800" role="status">Matching is blocked by a restriction on allocations or party subledgers.</p>
              : <p className="text-slate-600">Matching links existing receipts and payments to invoices in the selected company. Posting, reversals and opening balances require separate authority.</p>
          )}
        </div>
      )}
      {!!limits.length && (
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-semibold">
            Restrict actions (
            {values.filter((id) => limits.includes(id)).length})
          </summary>
          <p className="my-2 text-xs text-slate-600">
            Check an action to block it. Removing a restriction restores the
            normal role and company rules. Related figures may still appear in
            other reports and dashboards.
          </p>
          <input
            type="search"
            placeholder="Find an action"
            aria-label="Find an action"
            className="mb-2 rounded border px-2 py-1 w-full"
            value={query}
            onChange={(e) => Q(e.target.value)}
          />
          {categories.map((category) => {
            const matches = limits.filter(
              (id) =>
                capabilities[id].split(" · ")[1] === category &&
                capabilities[id].toLowerCase().includes(query.toLowerCase()),
            );
            return matches.length ? (
              <details
                className="border-t py-2"
                key={category}
                open={query ? true : undefined}
              >
                <summary className="cursor-pointer font-semibold">
                  {category} ·{" "}
                  {matches.filter((id) => values.includes(id)).length} blocked
                </summary>
                {matches.map(check)}
              </details>
            ) : null;
          })}
        </details>
      )}
      <div className="rounded-lg bg-slate-50 p-3 text-xs space-y-2">
        {initial && (
          <p>
            <strong>Current</strong> · {summary(initial)}
          </p>
        )}
        <p>
          <strong>Proposed</strong> · {role.label} · {summary(values)}
        </p>
      </div>
    </div>
  );
}
export default function TeamPage() {
  const { userId, businessId } = useWorkspace();
  const [team, setTeam] = useState<Team>(),
    [client, setClient] = useState(false);
  const [company, setCompany] = useState(businessId),
    [role, setRole] = useState("FIRM_STAFF");
  const [extras, setExtras] = useState<string[]>([]),
    [designation, setDesignation] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [busy, setBusy] = useState(false),
    [action, setAction] = useState<Action>();
  const lock = useRef(false);
  const password = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const panel = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<Team>("/team", { signal: controller.signal })
      .then(setTeam)
      .catch(() => {
        if (!controller.signal.aborted)
          setError(
            "Unable to open user management. Active firm partner access is required.",
          );
      });
    return () => controller.abort();
  }, [userId]);
  useEffect(() => {
    if (action) {
      panel.current?.scrollIntoView({ block: "center" });
      password.current?.focus({ preventScroll: true });
    }
  }, [action]);
  function choose(id: string) {
    setRole(id);
    setExtras([]);
    setDesignation("");
  }
  function clear() {
    setAction(undefined);
    if (password.current) password.current.value = "";
  }
  function request(a: Action) {
    clear();
    setMessage("");
    setError("");
    setAction(a);
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (lock.current || !team) return;
    const pass = password.current?.value;
    if (!pass) return;
    const info = new FormData(form.current!);
    const changes = new FormData(e.currentTarget);
    const payload = action
      ? {
          id: action.id,
          action: action.action,
          password: pass,
          ...(action.edit
            ? {
                revision: action.edit.revision,
                designation: changes.get("designation"),
                extraAccess: changes.getAll("extraAccess"),
                addCompanies: changes.getAll("addCompanies"),
              }
            : {}),
        }
      : {
          email: String(info.get("email")).trim().toLowerCase(),
          role,
          businessId: client ? company : "",
          designation:
            String(info.get("designation")).trim() ||
            team.roles.find((r) => r.id === role)?.label,
          extraAccess: extras,
          password: pass,
        };
    lock.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    if (password.current) password.current.value = "";
    try {
      await api(action ? "/team/manage" : "/team/invite", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setMessage(
        action
          ? action.action === "cancel"
            ? "Invitation cancelled."
            : action.edit
              ? "Access updated. The member must sign in again."
              : "Access revoked. Previous sessions are invalid."
          : "Invitation submitted to Gmail. Access starts after acceptance.",
      );
      if (!action) {
        form.current?.reset();
        choose(client ? "CLIENT_STAFF" : "FIRM_STAFF");
      }
      clear();
      try {
        setTeam(await api<Team>("/team"));
      } catch {
        setError("The change was saved. Reload to refresh the list.");
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not confirm this action. Reload before retrying.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!team)
    return (
      <Card>
        <p role={error ? "alert" : "status"}>
          {error || "Checking partner access…"}
        </p>
        <Link href="/firm" className={link}>
          Firm dashboard
        </Link>
      </Card>
    );
  const selected = team.roles.find((r) => r.id === role)!;
  const scope = (id?: string | null) =>
    id
      ? team.companies.find((b) => b.id === id)?.name || "Unavailable company"
      : "All firm clients";
  const roleName = (id: string) =>
    team.roles.find((r) => r.id === id)?.label || id;
  const waiting = team.invitations.filter((i) => !i.businessId).length;
  const noSeats = team.firm.length + waiting >= team.limit;
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="hd-page-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="hd-eyebrow font-semibold uppercase">
            ProBiz Consultants
          </p>
          <h1 className="my-1 font-bold">Users &amp; access</h1>
          <p className="text-sm text-slate-600">
            {team.firm.length} of {team.limit} firm seats in use · {waiting}{" "}
            reserved
          </p>
        </div>
        <Link href="/firm" className={link}>
          Firm dashboard
        </Link>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="min-w-0 space-y-4">
          <Card>
            <form
              ref={form}
              autoComplete="off"
              onSubmit={submit}
              className="space-y-4"
            >
              <fieldset
                disabled={busy || !!action}
                className="min-w-0 space-y-4"
              >
                <legend className="text-lg font-semibold">Invite a user</legend>
                <div className="flex gap-1 rounded-lg bg-slate-100 p-1 text-sm">
                  {["Firm team", "Client company"].map((v, i) => (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={client === !!i}
                      className={
                        "flex-1 rounded-md px-2 py-2 font-semibold " +
                        (client === !!i
                          ? "bg-white text-emerald-800 shadow-sm"
                          : "text-slate-600")
                      }
                      onClick={() => {
                        setClient(!!i);
                        choose(i ? "CLIENT_STAFF" : "FIRM_STAFF");
                        setMessage("");
                        setError("");
                      }}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                {client && (
                  <p className="text-sm text-slate-600">
                    For restricted firm staff, choose Assigned staff or Assigned
                    reviewer. Once they accept, use Edit access to assign more
                    companies.
                  </p>
                )}
                {client && (
                  <label className={label}>
                    Company
                    <Select
                      required
                      value={company}
                      onChange={(e) => {
                        setCompany(e.target.value);
                        choose("CLIENT_STAFF");
                      }}
                    >
                      <option value="">Choose a company</option>
                      {team.companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                )}
                <label className={label}>
                  Recipient email
                  <Input type="email" name="email" required maxLength={254} />
                </label>
                <label className={label}>
                  Role
                  <Select value={role} onChange={(e) => choose(e.target.value)}>
                    {team.roles
                      .filter((r) =>
                        r.id.startsWith(client ? "CLIENT_" : "FIRM_"),
                      )
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                  </Select>
                </label>
                {role === "CLIENT_STAFF" &&
                  selected.extras.includes("CUSTOMER_EDIT") && (
                    <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-sm">
                      <h3 className="font-semibold">
                        Start with a designation
                      </h3>
                      <p className="text-slate-600">
                        Choose a preset to replace your selections, then adjust
                        the permissions below.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {staffPresets
                          .filter((p) => selected.extras.includes(p.grant))
                          .map((p) => (
                            <button
                              key={p.grant}
                              type="button"
                              className="rounded-md border px-2 py-1.5 text-emerald-900 aria-pressed:bg-emerald-100"
                              aria-pressed={
                                designation === p.title &&
                                extras.length === 1 &&
                                extras[0] === p.grant
                              }
                              onClick={() => {
                                setDesignation(p.title);
                                setExtras([p.grant]);
                              }}
                            >
                              {p.title}
                            </button>
                          ))}
                        <button
                          type="button"
                          className={link}
                          onClick={() => choose(role)}
                        >
                          Reset to role defaults
                        </button>
                      </div>
                    </div>
                  )}
                <label className={label}>
                  Designation (optional)
                  <Input
                    name="designation"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    maxLength={60}
                    placeholder={selected.label}
                  />
                </label>
                <div className="rounded-md bg-slate-50 p-3 text-sm">
                  <h3 className="font-semibold">Default access</h3>
                  <p className="mt-1 text-slate-700">{selected.defaults}</p>
                </div>
                {role === "FIRM_PARTNER" && (
                  <label className="flex gap-2 rounded border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
                    <input type="checkbox" required />I understand this partner
                    will have the same authority as me, including inviting and
                    removing users.
                  </label>
                )}
                <Rights
                  key={role + company}
                  role={selected}
                  capabilities={team.capabilities}
                  selected={extras}
                  change={setExtras}
                />
              </fieldset>
              {!team.mailEnabled && (
                <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950">
                  Connect the dedicated Gmail sender to send invitations. No
                  access has been granted.
                </p>
              )}
              {!client && noSeats && (
                <p className="text-sm text-amber-900">
                  All firm seats are in use or reserved.
                </p>
              )}
              {!action && (
                <>
                  <label className={label}>
                    Your current password
                    <input
                      ref={password}
                      type="password"
                      required
                      autoComplete="current-password"
                      className="w-full rounded-md border border-slate-300 px-3 py-2"
                      disabled={busy || !team.mailEnabled}
                    />
                  </label>
                  <Button
                    disabled={busy || !team.mailEnabled || (!client && noSeats)}
                  >
                    {busy ? "Sending…" : "Send invitation"}
                  </Button>
                  <p className="text-xs text-slate-600">
                    One private email, valid for 24 hours. The recipient must
                    accept before gaining access.
                  </p>
                </>
              )}
            </form>
            {action && (
              <form
                ref={panel}
                key={action.action + action.id}
                onSubmit={submit}
                className="mt-4 space-y-3 rounded-lg border border-red-200 p-3 text-sm"
              >
                <strong className="break-words">{action.label}</strong>
                {action.edit && (
                  <fieldset className="space-y-2" disabled={busy}>
                    <label className={label}>
                      Designation
                      <Input
                        required
                        name="designation"
                        maxLength={60}
                        defaultValue={
                          action.edit.designation || roleName(action.edit.role)
                        }
                      />
                    </label>
                    <p>
                      {
                        team.roles.find((r) => r.id === action.edit?.role)
                          ?.defaults
                      }
                    </p>
                    <Rights
                      role={team.roles.find((r) => r.id === action.edit?.role)!}
                      capabilities={team.capabilities}
                      initial={action.edit.extraAccess}
                    />
                    {["CLIENT_ASSIGNED", "CLIENT_REVIEWER"].includes(
                      action.edit.role,
                    ) && (
                      <div className="rounded-lg border p-3">
                        <h3 className="font-semibold">
                          Assign additional companies
                        </h3>
                        <p className="mb-2 text-xs">
                          Selected companies receive the proposed permissions
                          immediately. Edit or revoke existing assignments
                          individually.
                        </p>
                        {team.companies.map((c) => {
                          const assigned = team.clients.some(
                            (m) =>
                              m.userId === action.edit?.userId &&
                              m.businessId === c.id,
                          );
                          return (
                            <label key={c.id} className="flex gap-2 py-1">
                              <input
                                type="checkbox"
                                name="addCompanies"
                                value={c.id}
                                disabled={assigned}
                                defaultChecked={assigned}
                              />
                              {c.name}
                              {assigned ? " · Assigned" : ""}
                            </label>
                          );
                        })}
                      </div>
                    )}
                    <p className="text-xs">
                      This keeps the assigned role and ends previous sessions.
                    </p>
                  </fieldset>
                )}
                <label className={label}>
                  Your current password
                  <input
                    ref={password}
                    type="password"
                    required
                    autoComplete="current-password"
                    className="rounded border p-2"
                  />
                </label>
                <div className="flex flex-wrap gap-3">
                  <Button
                    className={action.edit ? "" : "bg-red-700"}
                    disabled={busy}
                  >
                    {action.edit
                      ? "Save access"
                      : action.action === "cancel"
                        ? "Confirm cancellation"
                        : "Confirm removal"}
                  </Button>
                  <button
                    type="button"
                    className={link}
                    disabled={busy}
                    onClick={clear}
                  >
                    Go back
                  </button>
                </div>
              </form>
            )}
            {error && (
              <p role="alert" className="mt-3 text-sm text-red-800">
                {error}
              </p>
            )}
            {message && (
              <p role="status" className="mt-3 text-sm text-emerald-800">
                {message}
              </p>
            )}
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          <Card>
            <h2 className="text-lg font-semibold">Pending invitations</h2>
            {!team.invitations.length && (
              <p className="mt-2 text-sm text-slate-600">
                No pending invitations.
              </p>
            )}
            {team.invitations.map((i) => (
              <div key={i.id} className="mt-3 border-t pt-3 text-sm">
                <p className="break-all font-semibold">{i.email}</p>
                <p>
                  {roleName(i.role)} · {scope(i.businessId)}
                </p>
                <p className="text-slate-600">
                  Expires {new Date(i.expiresAt).toLocaleString()}
                </p>
                <button
                  className={link}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    request({
                      id: i.id,
                      action: "cancel",
                      label: "Cancel the invitation to " + i.email + "?",
                    })
                  }
                >
                  Cancel invitation
                </button>
              </div>
            ))}
          </Card>
          {[team.firm, team.clients].map((people, n) => (
            <Card key={n}>
              <h2 className="text-lg font-semibold">
                {n ? "Client users" : "Firm team"}
              </h2>
              {!people.length && (
                <p className="mt-2 text-sm text-slate-600">
                  No active members.
                </p>
              )}
              {people.map((m) => (
                <div key={m.id} className="mt-3 border-t pt-3 text-sm">
                  <h3 className="break-words font-semibold">
                    {m.user.name}
                    {m.userId === userId ? " (you)" : ""}
                  </h3>
                  <p className="break-all text-slate-600">{m.user.email}</p>
                  <p className="mt-1 break-words">
                    {roleName(m.role)} · {scope(m.businessId)}
                  </p>
                  {m.designation && m.designation !== roleName(m.role) && (
                    <p className="break-words">{m.designation}</p>
                  )}
                  {m.extraAccess.map((c) => (
                    <p className="text-xs text-emerald-800" key={c}>
                      {team.capabilities[c]}
                    </p>
                  ))}
                  {m.userId !== userId &&
                    team.roles.some((r) => r.id === m.role) && (
                      <button
                        className={link + " mr-4 mt-2"}
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          request({
                            id: m.id,
                            action: n ? "edit-client" : "edit-firm",
                            edit: m,
                            label:
                              "Edit " +
                              m.user.email +
                              " · " +
                              scope(m.businessId),
                          })
                        }
                      >
                        Edit access
                      </button>
                    )}
                  {m.userId !== userId && (
                    <button
                      type="button"
                      className="mt-2 font-medium text-red-800 underline"
                      disabled={busy}
                      onClick={() =>
                        request({
                          id: m.id,
                          action: n ? "client" : "firm",
                          label:
                            "Remove " +
                            m.user.email +
                            " from " +
                            scope(m.businessId) +
                            "? Existing sessions will end. Accounting history is preserved.",
                        })
                      }
                    >
                      Remove access
                    </button>
                  )}
                </div>
              ))}
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}
