import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { can, useAdmin } from "../access";
import { api, ApiError } from "../api";
import { Ago, AppIcon, CrashLoopBadge, HealthBadge, Spinner, StateBadge, stoppedUnexpectedly } from "../components/common";
import { ServerActivity } from "../components/ActivityLog";
import { ConfigFilesCard } from "../components/ConfigFilesCard";
import { UpdateBadge } from "../components/UpdateBadge";
import { SectionFinder, useScrollToSection } from "../components/SectionFinder";
import { ExportCard } from "../components/ExportCard";
import { ConfigForm } from "../components/ConfigForm";
import { ConsoleInputBar } from "../components/Console";
import { DeployProgress } from "../components/DeployProgress";
import { ServerMods } from "../components/ServerMods";
import { FileBrowser } from "../components/FileBrowser";
import { GameStatusCard } from "../components/GameStatus";
import { LaunchOptionsCard } from "../components/LaunchOptions";
import { LogViewer } from "../components/LogViewer";
import { ServerForwarding } from "../components/ServerForwarding";
import { ServerBackups } from "../components/ServerBackups";
import { ServerGroupPicker } from "../components/ServerGroups";
import { ServerSchedule } from "../components/ServerSchedule";
import { IdleSettings } from "../components/IdleSettings";
import { ServerPlayers } from "../components/ServerPlayers";
import { ServerUpdatePolicyCard } from "../components/UpdatePolicy";
import { ServerHealthCard } from "../components/HealthSettings";
import { StatTiles } from "../components/Resources";
import { ServerHistory } from "../components/ResourceHistory";
import type { App, AutoUpdates, DeployEvent, DeployRequest, Server, Stats } from "../types";
import { usePoll } from "../usePoll";
import { bareName, formatNetwork, formatPorts, webUILink } from "../util";
import { HostBadge, useHosts } from "../components/HostPicker";
import { ConnectCard } from "../components/ConnectInfo";
import { TagEditor } from "../components/TagEditor";

type Tab = "logs" | "files" | "players" | "mods" | "backups" | "schedule" | "ports" | "settings";

export function ServerDetailPage() {
  const { name = "" } = useParams();
  const navigate = useNavigate();
  const admin = useAdmin();
  const hosts = useHosts();
  const [server, setServer] = useState<Server>();
  const [stats, setStats] = useState<Stats>();
  // Bumped when internet ports change, so port forwarding reloads.
  const [error, setError] = useState<string>();
  const [params, setParams] = useSearchParams();
  const operator = !!server && can(server, "operator");
  const manager = !!server && can(server, "manager");
  // Viewers don't get the tabs that show logs, files or settings.
  const tabs: Tab[] =
    operator || !server
      ? ["logs", "files", "players", "mods", "backups", "schedule", "ports", "settings"]
      : ["backups", "schedule", "ports", "mods"];
  const tab = (tabs.includes(params.get("tab") as Tab) ? params.get("tab") : tabs[0]) as Tab;
  const setTab = (t: Tab) => setParams(t === "logs" ? {} : { tab: t });
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<DeployEvent[]>([]);
  // Progress of an update started from the header shows under the header.
  const [eventsOnTop, setEventsOnTop] = useState(false);
  const [config, setConfig] = useState<{ app: App; request: DeployRequest; hidden?: string[] }>();
  const [configError, setConfigError] = useState<string>();

  const [checking, setChecking] = useState(false);
  // Scrolls to a section once its tab is shown ("Find a setting").
  const scrollTo = useScrollToSection();
  // How automatic updates are set, for the update badge.
  const [auto, setAuto] = useState<AutoUpdates>();
  useEffect(() => {
    api.autoUpdates().then(setAuto, () => {});
  }, []);
  const load = useCallback(async () => {
    try {
      setServer(await api.server(name));
      setError(undefined);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) navigate("/", { replace: true });
      else setError((e as Error).message);
    }
  }, [name, navigate]);

  usePoll(load, 5000, [load]);

  const running = server?.state === "running";
  useEffect(() => {
    if (!running) setStats(undefined);
  }, [running]);
  usePoll(
    async () => {
      // Stats are best-effort; usePoll ignores failures.
      if (running) setStats(await api.stats(name));
    },
    5000,
    [name, running],
  );

  useEffect(() => {
    if (tab !== "settings" || config || !operator || server?.stack) return;
    api.serverConfig(name).then(setConfig, (e) => setConfigError(e.message));
  }, [tab, name, config, operator, server?.stack]);

  async function act(action: "start" | "stop" | "restart") {
    setBusy(true);
    try {
      setServer(await api.action(name, action));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (
      !confirm(
        `Delete ${name}? The container and any port forwarding rules it has on your UniFi gateway are removed; its data folders on the host are kept.`,
      )
    )
      return;
    setBusy(true);
    try {
      await api.remove(name);
      navigate("/");
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function runStream(op: (onEvent: (e: DeployEvent) => void) => Promise<void>, onTop = false) {
    setBusy(true);
    setEventsOnTop(onTop);
    setEvents([]);
    try {
      await op((e) => setEvents((prev) => [...prev, e]));
    } catch (e) {
      setEvents((prev) => [...prev, { stage: "error", message: (e as Error).message }]);
    } finally {
      setBusy(false);
      setConfig(undefined);
      load();
    }
  }

  if (error && !server) return <div className="page"><div className="alert error">{error}</div></div>;
  if (!server) return <div className="page"><Spinner /></div>;

  const link = webUILink(server.webui);

  // What's on the page, for "Find a setting": the cards above the tabs, and
  // each tab's (only the tabs shown to this person).
  const shownTabs: Record<Tab, boolean> = {
    logs: operator,
    files: operator,
    players: operator && !!server.gameProfile,
    mods: !!server.gameProfile?.mods,
    backups: true,
    schedule: true,
    ports: true,
    settings: operator,
  };
  const sections: { id: string; tab?: Tab; title: string; keywords: string; show?: boolean }[] = [
    { id: "game-status", title: "Game status", keywords: "players online query a2s rcon version map status" },
    { id: "launch-options", title: "Launch options", keywords: "flags arguments status page port", show: !!server.gameProfile },
    { id: "connect", title: "Connect", keywords: "address ip port copy join" },
    { id: "history", title: "Resource history", keywords: "cpu memory network disk graph chart usage" },
    { id: "console", tab: "logs", title: "Console", keywords: "logs output command rcon say send console settings" },
    { id: "files", tab: "files", title: "Files", keywords: "file browser edit config upload download folder" },
    { id: "players", tab: "players", title: "Players", keywords: "whitelist allowlist ban kick op admin" },
    { id: "mods", tab: "mods", title: "Mods", keywords: "plugins workshop mod updates" },
    { id: "backups", tab: "backups", title: "Backups", keywords: "backup restore schedule s3 copy verify keep download" },
    { id: "tasks", tab: "schedule", title: "Scheduled tasks", keywords: "restart schedule timer daily task command" },
    { id: "idle", tab: "schedule", title: "When nobody's playing", keywords: "idle sleep stop empty wake listener asleep" },
    { id: "ports", tab: "ports", title: "Ports", keywords: "internet port proxy relay firewall shift" },
    { id: "unifi-rules", tab: "ports", title: "UniFi port forwarding", keywords: "unifi router gateway rules forward" },
    { id: "web-address", tab: "ports", title: "Web address", keywords: "cloudflare tunnel hostname domain https", show: admin },
    { id: "update", tab: "settings", title: "Update", keywords: "update image check pull version", show: !server.stack },
    { id: "start-on-boot", tab: "settings", title: "Start on boot", keywords: "autostart restart policy boot", show: !server.stack },
    { id: "auto-updates", tab: "settings", title: "Automatic updates", keywords: "auto update policy window", show: !server.stack },
    { id: "health", tab: "settings", title: "Health check", keywords: "health crash loop restart unhealthy", show: !server.stack },
    { id: "settings-files", tab: "settings", title: "Game settings files", keywords: "config files pinned ini" },
    { id: "export", tab: "settings", title: "Export, clone and move", keywords: "export clone copy move migrate host", show: !server.stack },
    { id: "activity", tab: "settings", title: "Activity", keywords: "audit log history who", show: manager },
    { id: "configuration", tab: "settings", title: "Configuration", keywords: "environment variables ports network ip memory cpu image settings", show: !server.stack },
    { id: "server-groups", tab: "settings", title: "Server groups", keywords: "groups access permissions", show: admin },
    { id: "delete", tab: "settings", title: "Delete server", keywords: "remove delete", show: admin },
  ];
  const tabLabel: Record<Tab, string> = {
    logs: "Console",
    files: "Files",
    players: "Players",
    mods: "Mods",
    backups: "Backups",
    schedule: "Schedule",
    ports: "Port forwarding",
    settings: "Settings",
  };
  const findable = sections
    .filter((x) => x.show !== false && (!x.tab || shownTabs[x.tab]))
    .map((x) => ({ ...x, where: x.tab ? tabLabel[x.tab] : "above the tabs" }));
  function showSection(id: string) {
    const sec = sections.find((x) => x.id === id);
    if (sec?.tab && sec.tab !== tab) setTab(sec.tab);
    scrollTo(id);
  }

  // The same as the server list's star, Start on boot switch and Update.
  async function toggleFavourite() {
    try {
      await api.setFavourite(server!.id, !server!.favourite);
      setServer((s) => (s ? { ...s, favourite: !s.favourite } : s));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function toggleAutostart(on: boolean) {
    try {
      setServer(await api.setAutostart(server!.id, on));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function checkUpdate() {
    setChecking(true);
    try {
      const st = await api.checkServerUpdate(server!.id);
      setServer((s) => (s ? { ...s, update: st } : s));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setChecking(false);
    }
  }
  function updateImage(onTop = false) {
    if (server!.state === "running" && !confirm(`Update ${server!.name}? It will restart, disconnecting any players.`)) return;
    // A stack's server is updated with its stack.
    const stack = server!.stack;
    runStream((cb) => (stack ? api.stackAction(stack, "update", cb) : api.update(name, cb)), onTop);
  }

  return (
    <div className="page">
      <Link to="/" className="back">
        ← Servers
      </Link>
      <div className="app-hero">
        <AppIcon src={server.icon} size={72} />
        <div className="grow">
          <h1>
            <button
              type="button"
              className={`icon-button star${server.favourite ? " on" : ""}`}
              aria-pressed={!!server.favourite}
              aria-label={server.favourite ? `Unpin ${bareName(server.name)}` : `Pin ${bareName(server.name)} to the top`}
              title={server.favourite ? "Pinned to the top of the server list: click to unpin" : "Pin to the top of the server list"}
              onClick={toggleFavourite}
            >
              {server.favourite ? "★" : "☆"}
            </button>{" "}
            {bareName(server.name)}
            <HostBadge host={server.host} hosts={hosts} /> <StateBadge state={server.state} asleep={server.asleep} stop={server} /> <HealthBadge state={server.state} health={server.health} />{" "}
            <CrashLoopBadge crashLoop={server.crashLoop} />
          </h1>
          <div className="muted">
            {server.app} · <code>{server.image}</code> · {server.status}
          </div>
          <div className="muted small">
            Network: {formatNetwork(server.network, server.ipAddress)}
            {server.ports.length > 0 && ` · ${formatPorts(server.ports)}`}
          </div>
          {server.groups && server.groups.length > 0 && (
            <div className="muted small">Server groups: {server.groups.join(", ")}</div>
          )}
          {server.gameProfile && (
            <div className="muted small" title="What hlm knows about this game: status queries, console, settings files">
              Game profile:{" "}
              {admin ? <Link to="/system#game-profiles">{server.gameProfile.name}</Link> : server.gameProfile.name}
              {server.gameProfile.source === "custom" && " (yours)"}
            </div>
          )}
          {operator && (
            <div className="hero-update">
              <UpdateBadge
                update={server.update}
                auto={(auto?.servers[server.name] || auto?.default) === "auto"}
                state={auto?.states[server.name]}
              />
              <button className="btn small" disabled={busy || checking} onClick={checkUpdate}>
                {checking ? "Checking…" : "Check for updates"}
              </button>
              {server.update?.state === "available" && (
                <button className="btn small primary" disabled={busy || checking} onClick={() => updateImage(true)}>
                  Update
                </button>
              )}
            </div>
          )}
          <TagEditor server={server} canEdit={manager} onChange={(tags) => setServer({ ...server, tags })} />
        </div>
        <div className="btn-row">
          {link && running && (
            <a className="btn ghost" href={link} target="_blank" rel="noreferrer">
              Web UI ↗
            </a>
          )}
          {!operator ? null : running ? (
            <>
              <button className="btn" disabled={busy} onClick={() => act("restart")}>
                Restart
              </button>
              <button className="btn danger" disabled={busy} onClick={() => act("stop")}>
                Stop
              </button>
            </>
          ) : (
            <button className="btn primary" disabled={busy} onClick={() => act("start")}>
              {server.crashLoop ? "Start anyway" : "Start"}
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      {eventsOnTop && events.length > 0 && (
        <div className="card">
          <DeployProgress events={events} />
        </div>
      )}

      {server.stack && (
        <div className="alert info">
          Part of the Compose stack <strong>{server.stack}</strong> (its <code>{server.stackService}</code> service). Its
          settings come from the stack&apos;s file: change them, or update it, from the stack
          {admin ? (
            <>
              {" "}
              (<Link to={`/stacks/${encodeURIComponent(server.stack)}`}>edit the stack</Link>)
            </>
          ) : null}
          .
        </div>
      )}

      {server.crashLoop && (
        <div className="alert error crash-loop-alert">
          <div>
            <strong>Crash loop: stopped by hlm.</strong> {server.name} exited (or had to be restarted) {server.crashLoop.exits} times in{" "}
            {server.crashLoop.windowMinutes} minutes (last: {server.crashLoop.reason ?? "unknown"}), so hlm stopped it{" "}
            <span title={new Date(server.crashLoop.since).toLocaleString()}><Ago iso={server.crashLoop.since} /></span>.
            It stays stopped until someone starts it. Its console output usually says why it keeps exiting.
          </div>
          {operator && (
            <div className="btn-row">
              <button className="btn small" onClick={() => setTab("logs")}>
                View logs
              </button>
              <button className="btn small primary" disabled={busy} onClick={() => act("start")}>
                Start anyway
              </button>
            </div>
          )}
        </div>
      )}

      {!running && !server.asleep && !server.crashLoop && stoppedUnexpectedly(server.stopReason) && (
        <div className="alert error">
          <div>
            <strong>
              {server.stopReason === "crashed" ? "It crashed." : server.stopReason === "exited" ? "It exited on its own." : "It's down: its health was failing."}
            </strong>{" "}
            {server.stopReason === "unhealthy"
              ? `hlm restarted ${bareName(server.name)} because its health was failing, and it didn't come back`
              : server.stopReason === "crashed"
                ? `${bareName(server.name)} exited with an error, or ran out of memory, without anyone stopping it`
                : `${bareName(server.name)} exited cleanly without anyone stopping it (an in-game shutdown command does this too)`}
            {server.stoppedAt && (
              <>
                {" "}
                <span title={new Date(server.stoppedAt).toLocaleString()}>
                  <Ago iso={server.stoppedAt} />
                </span>
              </>
            )}
            {server.exitCode && server.stopReason !== "unhealthy" && <>, with exit code {server.exitCode}</>}. Its console output usually says why.
          </div>
          {operator && (
            <div className="btn-row">
              <button className="btn small" onClick={() => setTab("logs")}>
                View logs
              </button>
              <button className="btn small primary" disabled={busy} onClick={() => act("start")}>
                Start
              </button>
            </div>
          )}
        </div>
      )}

      {stats && <StatTiles stats={stats} />}

      <div id="game-status">
        <GameStatusCard server={server.name} running={running} canManage={manager} />
      </div>
      <div id="launch-options">
        <LaunchOptionsCard server={server.name} running={running} canManage={manager} onChanged={load} />
      </div>
      <div id="connect">
        <ConnectCard server={server} hosts={hosts} />
      </div>

      <div id="history">
        <ServerHistory server={server.name} memLimit={stats?.memoryLimit} />
      </div>

      <div className="system-nav">
      <div className="tabs">
        {operator && (
          <>
            <button className={tab === "logs" ? "active" : ""} onClick={() => setTab("logs")}>
              Console
            </button>
            <button className={tab === "files" ? "active" : ""} onClick={() => setTab("files")}>
              Files
            </button>
            {server.gameProfile && (
              <button className={tab === "players" ? "active" : ""} onClick={() => setTab("players")}>
                Players
              </button>
            )}
          </>
        )}
        {server.gameProfile?.mods && (
          <button className={tab === "mods" ? "active" : ""} onClick={() => setTab("mods")}>
            Mods
          </button>
        )}
        <button className={tab === "backups" ? "active" : ""} onClick={() => setTab("backups")}>
          Backups
        </button>
        <button className={tab === "schedule" ? "active" : ""} onClick={() => setTab("schedule")}>
          Schedule
        </button>
        <button className={tab === "ports" ? "active" : ""} onClick={() => setTab("ports")}>
          Port forwarding
        </button>
        {operator && (
          <button className={tab === "settings" ? "active" : ""} onClick={() => setTab("settings")}>
            Settings
          </button>
        )}
      </div>
      <SectionFinder sections={findable} onPick={showSection} />
      </div>

      {!eventsOnTop && events.length > 0 && (
        <div className="card">
          <DeployProgress events={events} />
        </div>
      )}

      {tab === "logs" && (
        <div id="console">
        <LogViewer
          serverId={server.name}
          running={running}
          footer={(append) => (
            <ConsoleInputBar server={server.name} running={running} canManage={manager} append={append} />
          )}
        />
        </div>
      )}

      {tab === "files" && (
        <div id="files">
          <FileBrowser server={server.name} running={running} canEdit={manager} />
        </div>
      )}

      {tab === "players" && (
        <div id="players">
          <ServerPlayers server={server.name} running={running} canManage={manager} />
        </div>
      )}
      {tab === "mods" && (
        <div id="mods">
          <ServerMods server={server.name} canCheck={operator} canManage={manager} />
        </div>
      )}
      {tab === "backups" && (
        <div id="backups">
          <ServerBackups server={server.name} running={running} canRun={operator} canManage={manager} />
        </div>
      )}

      {tab === "schedule" && (
        <>
          <div id="tasks">
            <ServerSchedule server={server.name} canRun={operator} canManage={manager} />
          </div>
          <div id="idle">
            <IdleSettings server={server.name} canManage={manager} />
          </div>
        </>
      )}

      {tab === "ports" && <ServerForwarding server={server.name} canManage={manager} />}

      {tab === "settings" && (
        <div className="card">
          {!server.stack && (
            <>
              <div className="settings-actions" id="update">
                <div>
                  <h2>Update</h2>
                  <p className="muted small">
                    Pull the latest image and recreate the container with the same settings.{" "}
                    <UpdateBadge
                      update={server.update}
                      auto={(auto?.servers[server.name] || auto?.default) === "auto"}
                      state={auto?.states[server.name]}
                    />
                    {server.update?.reason && server.update.state !== "current" && (
                      <span className="muted small"> {server.update.reason}</span>
                    )}
                  </p>
                </div>
                <div className="btn-row">
                  <button className="btn small" disabled={busy || checking} onClick={checkUpdate}>
                    {checking ? "Checking…" : "Check now"}
                  </button>
                  <button className="btn" disabled={busy} onClick={() => updateImage()}>
                    Update image
                  </button>
                </div>
              </div>
              <label className="switch start-on-boot" id="start-on-boot" title={`Restart policy: ${server.restartPolicy}`}>
                <input
                  type="checkbox"
                  checked={server.autostart}
                  disabled={busy || !manager}
                  onChange={(e) => toggleAutostart(e.target.checked)}
                />
                <span className="switch-track" aria-hidden="true" />
                <span className="small">Start on boot</span>
              </label>
              <p className="muted small no-margin">
                Docker starts it when the host starts, and again whenever it exits (the same switch as on the server list).
              </p>
              <div id="auto-updates">
                <ServerUpdatePolicyCard server={server.name} canManage={manager} />
              </div>
              <hr />
              <div id="health">
                <ServerHealthCard server={server.name} running={running} canManage={manager} />
              </div>
              <hr />
            </>
          )}
          <div id="settings-files">
            <ConfigFilesCard server={server.name} canManage={manager} />
          </div>
          <hr />
          {!server.stack && (
            <>
              <div id="export">
                <ExportCard server={server.name} canManage={manager} canClone={admin} />
              </div>
              <hr />
            </>
          )}
          {manager && (
            <>
              <div id="activity">
                <ServerActivity server={server.name} />
              </div>
              <hr />
            </>
          )}
          {server.stack ? (
            <p className="muted small">
              This service&apos;s settings (image, ports, volumes, environment) are in the stack&apos;s Compose file.
            </p>
          ) : (
            <>
              <h2 id="configuration">Configuration</h2>
              <p className="muted small">Saving recreates the container. The old one is restored if the new one fails to start.</p>
            </>
          )}
          {configError && <div className="alert error">{configError}</div>}
          {!config && !configError && !server.stack && <Spinner />}
          {config?.hidden && config.hidden.length > 0 && (
            <div className="alert info small">
              Settings that look like passwords, keys or tokens are blank here: only managers of this server can see
              them.
            </div>
          )}
          {config && (
            <ConfigForm
              key={server.id}
              app={config.app}
              initial={{ ...config.request, name: server.name }}
              submitLabel={busy ? "Applying…" : "Save & recreate"}
              busy={busy}
              restricted={!admin}
              readOnly={!manager}
              onSubmit={(req) => runStream((cb) => api.reconfigure(name, req, cb))}
            />
          )}
          {admin && (
            <>
              <hr />
              <div id="server-groups">
                <ServerGroupPicker server={server} onChanged={load} />
              </div>
              <hr />
              <div className="settings-actions" id="delete">
                <div>
                  <h2>Delete server</h2>
                  <p className="muted small">Removes the container. Data folders on the host are kept.</p>
                </div>
                <button className="btn danger" disabled={busy} onClick={remove}>
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
