import { api, getBusinessId, getToken } from "./api";
import { expenseTypes } from "./local-accounting";
import type { Options } from "../components/JournalEditor";

export type Preference = { accountId: string; centreId: string; note: string };
type Access = { businessId: string; slot: string; material: string };
const binary = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export function eligible(options: Options) {
  return options.accounts.filter(
    (a) => a.type === "EXPENSE" && !a.requiresReview && !a.partyKind,
  );
}
export function check(value: Preference, options: Options) {
  if (
    !value ||
    typeof value.note !== "string" ||
    value.note.length > 200 ||
    typeof value.centreId !== "string" ||
    !eligible(options).some((a) => a.id === value.accountId) ||
    (value.centreId !== "" &&
      !options.costCentres.some((c) => c.id === value.centreId))
  )
    throw Error("Review the company options.");
  return {
    accountId: value.accountId,
    centreId: value.centreId,
    note: value.note.trim(),
  };
}

// No keys are stored in the browser. Each read, save or delete rechecks the
// active company and partner. Record identity and category are authenticated.
export async function preference(
  o: Options,
  category: string,
  write?: Preference | null,
) {
  const session = getToken(),
    id = o.businessId;
  const active = () =>
    !!session && getBusinessId() === id && getToken() === session;
  if (!o.canPost || !active() || !expenseTypes.some((t) => t === category))
    throw Error("Not available");
  const access = await api<Access>(
    "/intelligence/businesses/" + encodeURIComponent(id) + "/device-key",
    { method: "POST", body: "{}", cache: "no-store" },
  );
  if (!active() || access.businessId !== id) throw Error("Company changed");
  const key = await crypto.subtle.importKey(
    "raw",
    binary(access.material),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  const name = "hd.rule.v1." + access.slot + "." + category;
  const aad = new TextEncoder().encode(name);
  if (!active()) throw Error("Session changed");
  if (write === null) {
    localStorage.removeItem(name);
    return null;
  }
  if (write) {
    const v = check(write, o);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      new TextEncoder().encode(JSON.stringify(v)),
    );
    if (!active()) throw Error("Session changed");
    localStorage.setItem(
      name,
      encode(iv) + "." + encode(new Uint8Array(bytes)),
    );
    return v;
  }
  const saved = localStorage.getItem(name);
  if (!saved) return null;
  if (saved.length > 4096) throw Error("Invalid local preference");
  const [iv, data] = saved.split(".");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: binary(iv), additionalData: aad },
    key,
    binary(data),
  );
  if (!active()) throw Error("Session changed");
  return check(JSON.parse(new TextDecoder().decode(plain)), o);
}
