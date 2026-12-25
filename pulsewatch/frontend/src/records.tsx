import { useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, ChevronRight, Download, Globe, Search } from "lucide-react";
import { duration, format, type Dashboard, type Check, type Clock, type Incident } from "./data";
import { Badge, Dialog, Empty, Pager, Select } from "./ui";
import { Latency } from "./charts";

type Props = { data: Dashboard; clock: Clock; summary?: boolean };
const pageSize = 10;

function Heading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="section-head between">
      <h2>{children}</h2>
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
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<number>();
  const monitor = data.monitors.find((m) => m.id === selected);
  const monitors = data.monitors.filter((m) =>
    (m.name + " " + m.url).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const detailChecks = data.checks.filter((c) => c.monitorId === selected);
  return (
    <section className="panel records">
      <Heading
        action={
          summary ? (
            <ViewAll page="monitors" />
          ) : (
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
          )
        }
      >
        Monitors <span className="count">{data.monitors.length}</span>
      </Heading>
      <div className="row monitor-row labels eyebrow">
        <span>Monitor</span>
        <span>Last status</span>
        <span className="history-label">Check history</span>
        <span>Response</span>
        <span>Last checked</span>
      </div>
      {monitors.slice(0, summary ? 4 : undefined).map((m) => {
        const checks = data.checks.filter((c) => c.monitorId === m.id);
        const last = checks[0];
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
            <Badge value={last?.status ?? "UNKNOWN"} />
            <History rows={checks} clock={clock} />
            <span className="mono response-cell">{last ? format(last.responseTime) + " ms" : "—"}</span>
            <span className="muted checked-cell">{last ? clock(last.timestamp, true) : "No checks"}</span>
            <ChevronRight size={17} />
          </button>
        );
      })}
      {!monitors.length && (
        <Empty>{search ? "No monitors match your search" : "No monitors registered"}</Empty>
      )}
      {monitor && (
        <Dialog title={monitor.name} close={() => setSelected(undefined)} wide>
          <div className="address mono">{monitor.url}</div>
          <dl className="facts">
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
          </dl>
          <CheckHistory checks={detailChecks} clock={clock} />
        </Dialog>
      )}
    </section>
  );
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

export function CheckHistory({ checks, clock }: { checks: Check[]; clock: Clock }) {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const rows = checks.filter((c) => filter === "all" || c.status === filter);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  return (
    <section className="panel records check-history">
      <Heading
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
              {format(value)} <small>ms</small>
            </dd>
          </div>
        ))}
      </dl>
      <Latency checks={data.checks} clock={clock} />
      <CheckHistory checks={data.checks} clock={clock} />
    </>
  );
}
