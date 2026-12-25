import { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  CalendarDays,
  ChartNoAxesColumn,
  ChevronRight,
  CircleAlert,
  LayoutDashboard,
  Menu,
  Radio,
  Plus,
  RefreshCw,
  Settings,
  TriangleAlert,
  X,
} from "lucide-react";
import { makeClock, ranges, speeds, useDashboard, usePreference } from "./data";
import { Dialog, Select } from "./ui";
import { Breakdown, Latency, Metrics } from "./charts";
import { Analytics, Incidents, Monitors } from "./records";
import { MonitorEditor } from "./management";
import "./style.css";

const pages = {
  overview: { title: "System overview", label: "Overview", icon: LayoutDashboard },
  monitors: { title: "Monitors", label: "Monitors", icon: Radio },
  incidents: { title: "Incidents", label: "Incidents", icon: TriangleAlert },
  analytics: { title: "Analytics", label: "Analytics", icon: ChartNoAxesColumn },
};
function currentPage() {
  const hash = location.hash.slice(1);
  return Object.hasOwn(pages, hash) ? (hash as keyof typeof pages) : "overview";
}

function Atmosphere() {
  return (
    <div className="atmosphere" aria-hidden="true">
      <svg viewBox="0 0 1440 405" preserveAspectRatio="none">
        <defs>
          <linearGradient id="wave">
            <stop stopColor="#2edaa8" stopOpacity="0" />
            <stop offset=".35" stopColor="#3ad7ac" stopOpacity=".2" />
            <stop offset=".66" stopColor="#5fffb5" />
            <stop offset="1" stopColor="#52d7e4" stopOpacity=".6" />
          </linearGradient>
        </defs>
        <g stroke="url(#wave)" fill="none" strokeWidth=".8">
          {Array.from({ length: 48 }, (_, i) => (
            <path
              key={i}
              opacity={0.24 - i * 0.0043}
              d={`M160 ${300 + i} C470 ${340 - i * 3}, 730 ${5 + i * 5}, 962 ${142 + i * 2.8} S1270 ${215 - i * 4}, 1510 ${14 + i * 3.3}`}
            />
          ))}
        </g>
      </svg>
    </div>
  );
}

function DashboardApp() {
  const [page, setPage] = useState(currentPage);
  const [range, setRange] = usePreference("range", "all");
  const [speed, setSpeed] = usePreference("refresh", "15");
  const [zone, setZone] = usePreference("zone", "local");
  const [adding, setAdding] = useState(false);
  const [settings, setSettings] = useState(false);
  const [menu, setMenu] = useState(false);
  const [spinning, setSpinning] = useState(false);
  const { data, error, busy, refresh, lastSync, lastCheck, stale, unknown } = useDashboard(range, Number(speed));
  const clock = useMemo(() => makeClock(zone === "utc"), [zone]);
  const status = error ?? (!lastSync ? "Syncing" : speed === "0" ? "Manual" : "API online");
  useEffect(() => {
    function navigate() {
      setPage(currentPage());
      setMenu(false);
      setSettings(false);
      window.scrollTo(0, 0);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenu(false);
    }
    window.addEventListener("hashchange", navigate);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("hashchange", navigate);
      window.removeEventListener("keydown", escape);
    };
  }, []);
  useEffect(() => {
    document.title = pages[page].label + " · PulseWatch";
  }, [page]);

  return (
    <>
      <Atmosphere />
      <div className="shell">
        <header className="topbar">
          <a
            href="#overview"
            className="brand"
            aria-label="PulseWatch overview"
            onClick={() => setMenu(false)}
          >
            <img src="/pulse.svg" alt="" />
            PulseWatch
          </a>
          <nav aria-label="Dashboard" className={menu ? "show-menu" : ""}>
            {Object.entries(pages).map(([id, { label, icon: Icon }]) => (
              <a
                key={id}
                href={"#" + id}
                aria-current={page === id ? "page" : undefined}
                onClick={() => setMenu(false)}
              >
                <Icon size={17} />
                {label}
              </a>
            ))}
          </nav>
          <div className="nav-end">
            <button
              className={"live " + (error ? "negative" : speed === "0" ? "quiet" : "positive")}
              title="Dashboard refresh preferences"
              onClick={() => setSettings(true)}
            >
              <i className="dot" />
              {status}
            </button>
            <button
              className="icon-btn gear"
              aria-label="Settings"
              title="Settings"
              onClick={() => {
                setSettings(true);
                setMenu(false);
              }}
            >
              <Settings size={20} />
            </button>
            <button
              className="icon-btn mobile-menu"
              aria-label="Navigation"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X /> : <Menu />}
            </button>
          </div>
        </header>
        {menu && <div className="scrim" onClick={() => setMenu(false)} />}
        <main>
          <div className="page-heading between">
            <div>
              <h1>
                {pages[page].title}
                <span>.</span>
              </h1>
              <p className="sync" role="status">
                {lastSync
                  ? "Dashboard synced " + clock(lastSync, true)
                  : error
                    ? "Update unavailable"
                    : "Loading dashboard…"}
                {lastCheck !== undefined && <span>Last check {lastCheck ? clock(lastCheck, true) : "never"}</span>}
                {zone === "utc" && " UTC"}
              </p>
            </div>
            <div className="actions flex items-center gap-3">
              <Select
                label="Time range"
                value={range}
                options={ranges}
                icon={CalendarDays}
                change={setRange}
              />
              <button className="btn add-monitor" disabled={!data?.destinations?.length} onClick={() => setAdding(true)}>
                <Plus size={16} /> Add Monitor
              </button>
              <button
                className="btn primary"
                disabled={busy}
                onClick={() => {
                  setSpinning(true);
                  refresh();
                  setTimeout(() => setSpinning(false), 700);
                }}
              >
                <RefreshCw className={spinning ? "spin" : ""} size={16} />
                {spinning ? "Updating" : "Refresh"}
              </button>
            </div>
          </div>
          {error && (
            <div className="notice" role="alert">
              <CircleAlert size={19} />
              <span>
                Couldn’t refresh the dashboard.{" "}
                {data ? "Showing the last synced history." : "Check that the API and PostgreSQL are running."}
              </span>
              <button onClick={refresh}>Retry</button>
            </div>
          )}
          {data?.migrationRequired && <div className="notice" role="status">
            Monitor management requires database migration 005. Existing monitoring remains available.
          </div>}
          {(stale || unknown) && (
            <div className="notice" role="alert">
              <TriangleAlert size={19} />
              <span>
                <strong>Monitoring worker may be inactive.</strong>{" "}
                {stale ? "At least one monitor has expired checks." : "Waiting for a new observation."}{" "}
                {error || speed === "0" ? "Refresh to verify monitoring." : "Check that the worker is running."}
              </span>
            </div>
          )}
          {data ? (
            <div key={page} className="content">
              {page === "overview" && (
                <>
                  <Metrics data={data} />
                  <div className="visuals">
                    <Latency data={data} clock={clock} />
                    <Breakdown data={data} />
                  </div>
                  <Monitors data={data} clock={clock} summary />
                  <Incidents data={data} clock={clock} summary />
                </>
              )}
              {page === "monitors" && (
                <>
                  <Monitors data={data} clock={clock} />
                  <Latency data={data} clock={clock} />
                </>
              )}
              {page === "incidents" && <Incidents data={data} clock={clock} />}
              {page === "analytics" && <Analytics data={data} clock={clock} />}
              {page !== "overview" && (
                <p className="note">
                  {page === "incidents"
                    ? "Showing up to 100 recent incidents. Duration runs from detection to recorded recovery."
                    : "History uses up to 100 recent checks. The worker records checks independently of dashboard refreshes."}
                </p>
              )}
            </div>
          ) : (
            !error && <div className="loading panel" aria-label="Loading" />
          )}
        </main>
        <footer className="between">
          <span>
            <img src="/pulse.svg" alt="" />
            PulseWatch
          </span>
          <span>
            {zone === "utc" ? "UTC" : Intl.DateTimeFormat().resolvedOptions().timeZone} <i />{" "}
            {speed === "0" ? "Manual refresh" : "Refresh every " + speed + "s"}
          </span>
        </footer>
      </div>
      {adding && data && <MonitorEditor data={data} close={() => setAdding(false)} />}
      {settings && (
        <Dialog title="Settings" close={() => setSettings(false)}>
          <div className="preferences">
            <div className="between">
              <span>Auto-refresh</span>
              <Select compact label="Auto-refresh" options={speeds} value={speed} change={setSpeed} />
            </div>
            <div className="between">
              <span>Time zone</span>
              <Select
                compact
                label="Time zone"
                options={{ local: "Local time", utc: "UTC" }}
                value={zone}
                change={setZone}
              />
            </div>
          </div>
          <p className="note">
            Saved in this browser. Refreshing retrieves stored data. It doesn’t change how often the
            worker checks the API.
          </p>
          <button className="btn primary" onClick={() => setSettings(false)}>
            Done <ChevronRight size={16} />
          </button>
        </Dialog>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(<DashboardApp />);
