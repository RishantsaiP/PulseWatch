import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, Download, Globe, Search } from "lucide-react";
import { MonitorActions } from "./management";
import { read, duration, format, period, type Dashboard, type Check, type Clock, type Incident } from "./data";
import { Badge, Dialog, Empty, Pager, Select } from "./ui";
import { Latency } from "./charts";

type Props = { data: Dashboard; clock: Clock; summary?: boolean };
const pageSize = 10;

function Heading({ children, action, caption }: { children: ReactNode; action?: ReactNode; caption: string }) {
  return (
    <div className="section-head between">
      <div>
        <h2>{children}</h2>
        <p className="period">{caption}</p>
      </div>
      {action}
    </div>
  );
}

function ViewAll({ page }: { page: string }) {
  return (
    <a href={"#" + page} className="view-all">
      View all <ArrowRight size={16} />
    </a>
  );
}

function History({ rows, clock }: { rows: Check[]; clock: Clock }) {
  return (
    <div className="history" aria-label="Recent checks, oldest to newest">
      {rows.length
        ? rows
            .slice(0, 40)
            .reverse()
            .map((c) => (
              <span
                key={c.id}
                className={c.status === "UP" ? "up" : "down"}
                title={
                  clock(c.timestamp, true) + " · " + c.status + " · " + format(c.responseTime) + " ms"
                }
              />
            ))
        : "—"}
    </div>
  );
}

export function Monitors({ data, clock, summary }: Props) {
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number>();
  const monitor = data.monitors.find((m) => m.id === selected);
  const monitors = data.monitors.filter((m) =>
    (status === "all" || m.status === status) && (m.name + " " + m.url).toLowerCase().includes(search.trim().toLowerCase()),
  );

  return (
    <section className="panel records">
      <Heading
        caption={`Current status · Check history · ${period(data.range)}`}
        action={
          summary ? (
            <ViewAll page="monitors" />
          ) : (
            <div className="flex items-center flex-wrap gap-2">
            <Select compact label="Monitor status" value={status} change={setStatus}
              options={{all:"All statuses", UP:"Up", DOWN:"Down", DEGRADED:"Degraded", STALE:"Stale", UNKNOWN:"Unknown", PAUSED:"Paused"}} />
            <label className="search">
              <Search size={16} />
              <input
                type="search"
                value={search}
                placeholder="Search monitors"
                aria-label="Search monitors"
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            </div>
          )
        }
      >
        Monitors <span className="count">{data.monitors.length}</span>
      </Heading>
      <div className="row monitor-row labels eyebrow">
        <span>Monitor</span>
        <span>Current</span>
        <span className="history-label">Check history</span>
        <span>Latency</span>
        <span>Last checked</span>
      </div>
      {monitors.slice(0, summary ? 4 : undefined).map((m) => {
        const checks = data.checks.filter((c) => c.monitorId === m.id);
        const last = m.lastCheck;
        return (
          <button className="row monitor-row clickable" key={m.id} onClick={() => setSelected(m.id)}>
            <span className="identity">
              <span className="tile">
                <Globe size={19} />
              </span>
              <span className="truncate">
                <b>{m.name}</b>
                <span className="minor truncate">{m.url}</span>
              </span>
            </span>
            <Badge value={m.status} />
            <History rows={checks} clock={clock} />
            <span className="mono response-cell">{last ? format(last.responseTime) + " ms" : "—"}</span>
            <span className="muted checked-cell">{last ? clock(last.timestamp, true) : "No checks"}</span>
            <ChevronRight size={17} />
          </button>
        );
      })}
      {!monitors.length && (
        <Empty>{search ? "No monitors match your search" : status !== "all" ? "No monitors with this status" : "No monitors registered"}</Empty>
      )}
      {monitor && (
        <Dialog title={monitor.name} close={() => setSelected(undefined)} wide>
          <div className="address mono">{monitor.url}</div>
          <div className="between mt-4">
            <Badge value={monitor.status} />
            <span className="note">Last check {monitor.lastCheck ? clock(monitor.lastCheck.timestamp, true) : "never"}</span>
          </div>
          {!!data.destinations?.length && <MonitorActions data={data} monitor={monitor} close={() => setSelected(undefined)} />}
          <dl className="facts">
            <div><dt>Method</dt><dd>{monitor.method}</dd></div>
            <div><dt>Failure threshold</dt><dd>{monitor.failureThreshold}</dd></div>
            <div><dt>Last updated</dt><dd>{clock(monitor.updatedAt, true)}</dd></div>
            <div>
              <dt>Check interval</dt>
              <dd>{monitor.intervalSeconds} seconds</dd>
            </div>
            <div>
              <dt>Consecutive failures</dt>
              <dd>{monitor.consecutiveFailures}</dd>
            </div>
            <div>
              <dt>Registered</dt>
              <dd>{clock(monitor.createdAt, true)}</dd>
            </div>
            <div>
              <dt>Request timeout</dt>
              <dd>{format(monitor.timeoutMs)} ms</dd>
            </div>
            <div>
              <dt>Degraded above</dt>
              <dd>{format(monitor.latencyThresholdMs)} ms</dd>
            </div>
            <div>
              <dt>Expected HTTP</dt>
              <dd>{monitor.expectedStatus ?? "2xx"}{monitor.validateJson && " + JSON"}</dd>
            </div>
          </dl>
          <MonitorHistory key={monitor.id} id={monitor.id} data={data} clock={clock} />
        </Dialog>
      )}
    </section>
  );
}

function MonitorHistory({ id, data, clock }: Props & { id: number }) {
  const [history, setHistory] = useState<Pick<Dashboard, "stats" | "checks" | "incidents">>();
  const [failed, setFailed] = useState(false);
  const { range, asOf } = data;
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const path = (kind: string) => "monitors/" + id + "/" + kind + "?" + new URLSearchParams({ range, asOf, limit: "100" });
    Promise.all([
      read<Dashboard["stats"]>(path("stats"), signal),
      read<{ checks: Check[] }>(path("checks"), signal),
      read<{ incidents: Incident[] }>(path("incidents"), signal)
    ]).then(([stats, { checks }, { incidents }]) => {
      if (controller.signal.aborted) return;
      setFailed(false);
      setHistory({ stats, checks, incidents });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [id, range, asOf]);
  if (failed) return <p role="alert">Unable to load monitor history. Refresh the dashboard to retry.</p>;
  if (!history) return <p className="note">Loading monitor history…</p>;
  const { stats } = history;
  return <div className="grid gap-4">
    <section className="panel measurement">
      <h3>Monitor statistics <span className="period">· {period(range)}</span></h3>
      <dl className="facts">
        <div><dt>Check success</dt><dd>{format(stats.checkSuccessRate)}{stats.checkSuccessRate !== null && "%"}</dd></div>
        <div><dt>Total checks</dt><dd>{format(stats.totalChecks)}</dd></div>
        <div><dt>Incidents</dt><dd>{format(stats.incidentCount)}</dd></div>
      </dl>
    </section>
    <CheckHistory checks={history.checks} range={range} clock={clock} scoped />
    <Incidents data={{ ...data, ...history }} clock={clock} />
  </div>;
}

export function Incidents({ data, clock, summary }: Props) {
  const [filter, setFilter] = useState("all");
  const [selected, setSelected] = useState<Incident>();
  const [page, setPage] = useState(0);
  const rows = data.incidents.filter((i) => filter === "all" || i.status === filter);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const item = data.incidents.find((i) => i.id === selected?.id) ?? selected;
  return (
    <section className="panel records">
      <Heading
        caption={`Opened · ${period(data.range)}`}
        action={
          summary ? (
            <ViewAll page="incidents" />
          ) : (
            <Select
              compact
              label="Incident status"
              options={{ all: "All statuses", OPEN: "Open", RESOLVED: "Resolved" }}
              value={filter}
              change={(v) => {
                setFilter(v);
                setPage(0);
              }}
            />
          )
        }
      >
        {summary ? "Recent incidents" : "Incident history"}
      </Heading>
      <div className="row incident-row labels eyebrow">
        <span>Monitor</span>
        <span>Status</span>
        <span>Reason</span>
        <span>Duration</span>
        <span>Started</span>
      </div>
      {rows.slice(current * pageSize, summary ? 3 : (current + 1) * pageSize).map((i) => (
        <button key={i.id} className="row incident-row clickable" onClick={() => setSelected(i)}>
          <span className="truncate font-semibold">{i.monitorName}</span>
          <Badge value={i.status} />
          <span className="truncate muted">{i.reason}</span>
          <span className="mono">{duration(i.durationSeconds)}</span>
          <span className="muted">{clock(i.startedAt, true)}</span>
          <ChevronRight size={17} />
        </button>
      ))}
      {!rows.length && (
        <Empty>No {filter === "all" ? "" : filter.toLowerCase()} incidents in this selection</Empty>
      )}
      {!summary && <Pager length={rows.length} page={current} change={setPage} size={pageSize} />}
      {item && (
        <Dialog title={"Incident #" + item.id} close={() => setSelected(undefined)}>
          <div className="between">
            <h3>{item.monitorName}</h3>
            <Badge value={item.status} />
          </div>
          <p className="reason">{item.reason}</p>
          <dl className="detail-list">
            <div>
              <dt>Started</dt>
              <dd>{clock(item.startedAt, true)}</dd>
            </div>
            <div>
              <dt>Resolved</dt>
              <dd>{item.resolvedAt ? clock(item.resolvedAt, true) : "Still open"}</dd>
            </div>
            <div>
              <dt>Recorded duration</dt>
              <dd>{duration(item.durationSeconds)}</dd>
            </div>
          </dl>
          <a className="btn primary" href="#analytics" onClick={() => setSelected(undefined)}>
            View analytics <ArrowUpRight size={16} />
          </a>
        </Dialog>
      )}
    </section>
  );
}

function downloadChecks(checks: Check[]) {
  const lines = checks.map((c) =>
    [c.id, c.monitorId, c.status, c.statusCode, c.responseTime, c.timestamp].join(","),
  );
  const url = URL.createObjectURL(
    new Blob(["id,monitor_id,status,http_code,response_ms,checked_at\n", lines.join("\n")], {
      type: "text/csv",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "pulsewatch-checks.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CheckHistory({ checks, range, clock, scoped }: { scoped?: boolean; checks: Check[]; range: string; clock: Clock }) {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const rows = checks.filter((c) => filter === "all" || c.status === filter);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  return (
    <section className="panel records check-history">
      <Heading
        caption={period(range) + (scoped ? " · Up to 100 for this monitor" : " · Up to 100 across monitors")}
        action={
          <div className="flex gap-2">
            <Select
              compact
              label="Check status"
              value={filter}
              change={(v) => {
                setFilter(v);
                setPage(0);
              }}
              options={{ all: "All checks", UP: "Successful", DOWN: "Failed" }}
            />
            <button className="btn compact" disabled={!rows.length} onClick={() => downloadChecks(rows)}>
              <Download size={14} /> CSV
            </button>
          </div>
        }
      >
        Check history
      </Heading>
      <div className="row check-row labels eyebrow">
        <span>Checked at</span>
        <span>Status</span>
        <span>HTTP code</span>
        <span>Response</span>
        <span>Error</span>
      </div>
      {rows.slice(current * pageSize, (current + 1) * pageSize).map((c) => (
        <div key={c.id} className="row check-row">
          <span>{clock(c.timestamp, true)}</span>
          <Badge value={c.status} />
          <span className="mono">{c.statusCode ?? "—"}</span>
          <span className="mono">{format(c.responseTime)} ms</span>
          <span className="muted truncate" title={c.error ?? ""}>
            {c.error ?? "—"}
          </span>
        </div>
      ))}
      {!rows.length && <Empty>No matching checks</Empty>}
      <Pager length={rows.length} page={current} change={setPage} size={pageSize} />
    </section>
  );
}

export function Analytics({ data, clock }: Props) {
  const { stats } = data;
  return (
    <>
      <section className="panel measurement">
        <h2>Monitoring coverage <span className="period">· {period(data.range)}</span></h2>
        <dl className="facts">
          <div>
            <dt>Check Success Rate</dt>
            <dd>{format(stats.checkSuccessRate)}{stats.checkSuccessRate !== null && "%"}</dd>
          </div>
          <div>
            <dt>Minutes sampled</dt>
            <dd>{format(stats.coveragePercentage)}{stats.coveragePercentage !== null && "%"}</dd>
          </div>
          <div>
            <dt>Unobserved minutes</dt>
            <dd>{format(stats.unobservedMinutes)}</dd>
          </div>
        </dl>
        <p className="note">
          {format(stats.successfulChecks)} of {format(stats.totalChecks)} checks passed.{" "}
          {format(stats.observedMinutes)} of {format(stats.monitorMinutes)} monitor-minutes had at least one check.
          Each minute counts once per monitor, starting at registration or the start of this range.
          Gaps are unobserved. Time-based availability can’t be determined from these checks.
        </p>
      </section>
      <dl className="panel facts overview-facts">
        {(
          [
            ["Fastest response", stats.fastestResponse],
            ["Average response", stats.averageResponseTime],
            ["Slowest response", stats.slowestResponse],
          ] as const
        ).map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              {format(value)} {value !== null && <small>ms</small>}
            </dd>
            <dd className="period">{period(data.range)}</dd>
          </div>
        ))}
      </dl>
      <Latency data={data} clock={clock} />
      <CheckHistory checks={data.checks} range={data.range} clock={clock} />
    </>
  );
}
