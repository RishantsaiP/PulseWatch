import { useState, type FormEvent } from "react";
import { type Dashboard, type Monitor, type Settings } from "./data";
import { Dialog } from "./ui";

async function write(method: string, id?: number, body?: Partial<Settings>) {
  const response = await fetch("/api/monitors" + (id ? "/" + id : ""), {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error((await response.json()).error || "Monitor update failed");
}

type Props = { data: Dashboard; monitor?: Monitor; close: () => void };
const numbers = [
  ["intervalSeconds", "Interval (s)", 2147483647],
  ["timeoutMs", "Timeout (ms)", 120000],
  ["failureThreshold", "Failures to open incident", 100],
  ["latencyThresholdMs", "Degraded above (ms)", 120000]
] as const;

export function MonitorEditor({ data, monitor, close }: Props) {
  const [initial] = useState(monitor ?? data.defaults);
  const [method, setMethod] = useState(initial.method);
  const [url, setUrl] = useState(initial.url || data.destinations[0]?.url);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    try {
      await write(monitor ? "PATCH" : "POST", monitor?.id, {
        name: String(form.get("name")).trim(), method, url,
        enabled: form.has("enabled"), validateJson: method === "GET" && form.has("validateJson"),
        expectedStatus: form.get("expectedStatus") ? Number(form.get("expectedStatus")) : null,
        intervalSeconds: Number(form.get("intervalSeconds")), timeoutMs: Number(form.get("timeoutMs")),
        failureThreshold: Number(form.get("failureThreshold")), latencyThresholdMs: Number(form.get("latencyThresholdMs"))
      });
      data.refresh();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save monitor");
      setSaving(false);
    }
  }

  return (
    <Dialog title={monitor ? "Edit monitor" : "Add monitor"} close={close}>
      <form className="monitor-form" onSubmit={submit}>
        <label>Name<input name="name" defaultValue={initial.name} required maxLength={100} placeholder="Orders API" /></label>
        <label>Demo destination
          <select required value={url} onChange={e => setUrl(e.target.value)}>
            {data.destinations.map(d => <option value={d.url} key={d.url}>{d.name}</option>)}
          </select>
        </label>
        <span className="mono address">{url}</span>
        <div className="field-grid">
          <label>Method
            <select value={method} onChange={e => setMethod(e.target.value as Settings["method"])}>
              <option>GET</option><option>HEAD</option>
            </select>
          </label>
          <label>Expected HTTP status<input type="number" min={200} max={599} name="expectedStatus"
            defaultValue={initial.expectedStatus ?? ""} placeholder="Any 2xx" /></label>
          {numbers.map(([key, label, max]) => <label key={key}>{label}
            <input type="number" min={1} max={max} name={key} required defaultValue={initial[key]} />
          </label>)}
        </div>
        <label><input type="checkbox" name="enabled" defaultChecked={initial.enabled} /> Monitoring enabled</label>
        {method === "GET" && <label><input type="checkbox" name="validateJson" defaultChecked={initial.validateJson} /> Require valid JSON</label>}
        {error && <p className="negative" role="alert">{error}</p>}
        <button className="btn primary" disabled={saving}>{saving ? "Saving…" : monitor ? "Save changes" : "Create monitor"}</button>
      </form>
    </Dialog>
  );
}

export function MonitorActions({ data, monitor, close }: Props & { monitor: Monitor }) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(archive: boolean) {
    setBusy(true);
    setError("");
    try {
      if (archive) await write("DELETE", monitor.id);
      else await write("PATCH", monitor.id, { enabled: !monitor.enabled });
      data.refresh();
      if (archive) close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to update monitor");
    } finally {
      setBusy(false);
    }
  }
  return <>
    <div className="flex flex-wrap gap-2 mt-4">
      <button className="btn compact" onClick={() => setEditing(true)}>Edit monitor</button>
      <button className="btn compact" disabled={busy} onClick={() => change(false)}>{monitor.enabled ? "Pause" : "Resume"}</button>
      <button className="btn compact" onClick={() => setConfirm(true)}>Archive</button>
    </div>
    {error && !confirm && <p className="negative" role="alert">{error}</p>}
    {editing && <MonitorEditor data={data} monitor={monitor} close={() => setEditing(false)} />}
    {confirm && <Dialog title="Archive monitor?" close={() => setConfirm(false)}>
      <p className="note">Stop monitoring {monitor.name} and remove it from the monitor list? Past checks and incidents will be kept.</p>
      {error && <p className="negative" role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2 mt-5">
        <button className="btn compact" onClick={() => setConfirm(false)}>Cancel</button>
        <button className="btn compact" disabled={busy} onClick={() => change(true)}>Confirm archive</button>
      </div>
    </Dialog>}
  </>;
}
