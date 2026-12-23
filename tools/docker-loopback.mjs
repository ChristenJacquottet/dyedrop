// Supabase's Docker CLI calls omit the host IP. Constrain container creation at
// the Docker API boundary through a temporary OS-local pipe/socket, never TCP.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { executable, ROOT, run } from './lib.mjs';

export function constrainPorts(configuration) {
  for (const bindings of Object.values(configuration.HostConfig?.PortBindings || {})) {
    for (const binding of bindings || []) binding.HostIp = '127.0.0.1';
  }
  return configuration;
}

function socketPath(endpoint) {
  if (endpoint.startsWith('unix:///') && !endpoint.startsWith('unix:////')) return endpoint.slice(7);
  if (endpoint.startsWith('npipe:////./pipe/')) return endpoint.slice(8).replaceAll('/', '\\');
  throw new Error('Local Docker access requires an OS-local pipe or Unix socket');
}

export function localDockerEndpoint(env = process.env) {
  let endpoint = env.DOCKER_HOST;
  if (env.DOCKER_CONTEXT || !endpoint) {
    const context = run('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], { env });
    if (!context.ok) throw new Error('Cannot inspect Docker context');
    endpoint = context.stdout.trim();
  }
  socketPath(endpoint);
  return endpoint;
}

export async function startSupabaseLoopback(args) {
  const endpoint = localDockerEndpoint();
  const upstreamPath = socketPath(endpoint);
  const windows = process.platform === 'win32';
  const directory = windows ? null : mkdtempSync(join(tmpdir(), 'dyedrop-docker-'));
  const path = windows ? `\\\\.\\pipe\\dyedrop-docker-${randomUUID()}` : join(directory, 'docker.sock');
  const dockerHost = windows ? `npipe://${path.replaceAll('\\', '/')}` : `unix://${path}`;
  const sockets = new Set();
  const track = (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    return socket;
  };
  const server = http.createServer(async (request, response) => {
    try {
      let body;
      const headers = { ...request.headers };
      if (request.method === 'POST' && /\/containers\/create(?:\?|$)/.test(request.url)) {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 4 * 1024 * 1024) throw new Error('Oversized container configuration');
          chunks.push(chunk);
        }
        body = Buffer.from(JSON.stringify(constrainPorts(JSON.parse(Buffer.concat(chunks).toString()))));
        delete headers['transfer-encoding'];
        headers['content-length'] = String(body.length);
      }
      const upstream = http.request(
        { socketPath: upstreamPath, method: request.method, path: request.url, headers },
        (result) => {
          response.writeHead(result.statusCode, result.headers);
          result.pipe(response);
        },
      );
      upstream.on('socket', track);
      upstream.on('error', () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      if (body) upstream.end(body);
      else request.pipe(upstream);
    } catch {
      response.writeHead(400).end('Invalid Docker container configuration');
    }
  });
  server.on('connection', track);
  // Docker exec/attach use hijacked HTTP connections. Relay their raw streams.
  server.on('upgrade', (request, socket, head) => {
    const upstream = track(net.createConnection(upstreamPath));
    upstream.on('connect', () => {
      const headers = [];
      for (let i = 0; i < request.rawHeaders.length; i += 2)
        headers.push(`${request.rawHeaders[i]}: ${request.rawHeaders[i + 1]}`);
      upstream.write(
        `${request.method} ${request.url} HTTP/${request.httpVersion}\r\n${headers.join('\r\n')}\r\n\r\n`,
      );
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(path, resolve);
  });
  if (!windows) chmodSync(path, 0o600);
  try {
    const env = { ...process.env, DOCKER_HOST: dockerHost };
    delete env.DOCKER_CONTEXT;
    const result = await new Promise((resolve, reject) => {
      const child = spawn(executable('pnpm'), args, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '',
        stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ ok: code === 0, stdout, stderr }));
    });
    if (!result.ok) {
      process.stderr.write(
        `${result.stdout}\n${result.stderr}`.replace(/\beyJ[A-Za-z0-9_.-]+\b/g, '[redacted local token]'),
      );
      throw new Error('Supabase start failed');
    }
    console.log('Supabase local services started with explicit loopback port bindings');
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
    if (directory) rmSync(directory, { recursive: true });
  }
}
