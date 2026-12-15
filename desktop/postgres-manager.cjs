const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const net = require("node:net");
const path = require("node:path");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const exe = process.platform === "win32" ? ".exe" : "";
let postgresProcess = null;
let postgresDataDir = null;
let PgClient = null;

function getPgClient() {
  if (!PgClient) PgClient = require("pg").Client;
  return PgClient;
}

async function clearStalePostgresLock(databaseDir, log) {
  const pidFile = path.join(databaseDir, "postmaster.pid");
  if (!fs.existsSync(pidFile)) return;
  let alive = false;
  try {
    const pid = Number((await fsp.readFile(pidFile, "utf8")).split(/\r?\n/)[0]);
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); alive = true; } catch {}
    }
  } catch {}
  if (!alive) {
    await fsp.unlink(pidFile).catch(() => undefined);
    log("removed stale postgres lock");
  }
}

function waitForPort(port, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const attempt = () => {
      const socket = net.createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => { socket.destroy(); resolve(); });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) reject(new Error("PostgreSQL 启动超时"));
        else setTimeout(attempt, 250);
      });
    };
    attempt();
  });
}

function streamLog(name, stream, log) {
  if (!stream) return;
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    for (const line of String(chunk).split(/\r?\n/)) {
      if (line.trim()) log(name, line);
    }
  });
}

async function waitForDatabase(adminUrl, log, Client, timeoutMs = 60000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    const client = new Client({ connectionString: adminUrl });
    try {
      await client.connect();
      await client.query("SELECT 1");
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  log("postgres readiness timeout", String(lastError));
  throw lastError || new Error("PostgreSQL 未就绪");
}

async function startDatabase({ runtimeRoot, userData, config, log }) {
  const pgRoot = path.join(runtimeRoot, "postgres");
  const bin = path.join(pgRoot, "bin");
  const initdb = path.join(bin, `initdb${exe}`);
  const postgres = path.join(bin, `postgres${exe}`);
  const databaseDir = path.join(userData, "postgres-data");
  const Client = getPgClient();
  postgresDataDir = databaseDir;
  await fsp.mkdir(userData, { recursive: true });

  if (!fs.existsSync(initdb) || !fs.existsSync(postgres)) {
    throw new Error(`PostgreSQL 运行时缺失：${bin}`);
  }

  if (!fs.existsSync(path.join(databaseDir, "PG_VERSION"))) {
    log("initializing embedded postgres");
    const passwordFile = path.join(userData, ".pg-password");
    await fsp.writeFile(passwordFile, config.databasePassword);
    try {
      await execFileAsync(initdb, [
        "-D", databaseDir,
        "-U", "novaflow",
        "--encoding=UTF8",
        "--locale=C",
        "--auth=scram-sha-256",
        "--pwfile", passwordFile
      ], { windowsHide: true, timeout: 120000 });
    } finally {
      await fsp.unlink(passwordFile).catch(() => undefined);
    }
  } else {
    await clearStalePostgresLock(databaseDir, log);
  }

  const port = await freePort(55432);
  log("starting embedded postgres", String(port));
  postgresProcess = spawn(postgres, [
    "-D", databaseDir,
    "-p", String(port),
    "-h", "127.0.0.1"
  ], {
    windowsHide: true,
    env: { ...process.env, PGDATA: databaseDir },
    stdio: ["ignore", "pipe", "pipe"]
  });
  streamLog("postgres", postgresProcess.stdout, log);
  streamLog("postgres", postgresProcess.stderr, log);
  postgresProcess.on("exit", (code, signal) => log("postgres exited", JSON.stringify({ code, signal })));
  await waitForPort(port);

  const databaseUrl = `postgresql://novaflow:${encodeURIComponent(config.databasePassword)}@127.0.0.1:${port}/novaflow`;
  const adminUrl = `postgresql://novaflow:${encodeURIComponent(config.databasePassword)}@127.0.0.1:${port}/postgres`;
  await waitForDatabase(adminUrl, log, Client);
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = 'novaflow'");
    if (!exists.rowCount) await client.query('CREATE DATABASE "novaflow"');
  } finally {
    await client.end();
  }
  return { port, url: databaseUrl };
}

async function stopDatabase(log) {
  if (!postgresProcess || !postgresDataDir) return;
  const pgCtl = path.join(path.dirname(postgresProcess.spawnfile), `pg_ctl${exe}`);
  try {
    await execFileAsync(pgCtl, ["-D", postgresDataDir, "stop", "-m", "fast", "-w"], {
      windowsHide: true,
      timeout: 20000
    });
    log("postgres stopped gracefully");
  } catch (error) {
    log("postgres graceful stop failed", String(error));
    try { postgresProcess.kill(); } catch {}
  } finally {
    postgresProcess = null;
    postgresDataDir = null;
  }
}

function freePort(start) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", () => freePort(start + 1).then(resolve, reject));
    server.listen(start, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

module.exports = { startDatabase, stopDatabase };
