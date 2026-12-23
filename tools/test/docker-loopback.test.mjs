import assert from 'node:assert/strict';
import test from 'node:test';
import { constrainPorts, localDockerEndpoint } from '../docker-loopback.mjs';

test('container create binds every published port to loopback while preserving runtime configuration', () => {
  const configuration = {
    Image: 'fixture',
    Env: ['PRIVATE_VALUE=retained'],
    HostConfig: {
      Binds: ['volume:/data'],
      PortBindings: {
        '5432/tcp': [{ HostIp: '', HostPort: '54322' }],
        '8000/tcp': [{ HostIp: '::', HostPort: '54321' }],
      },
    },
  };
  const output = constrainPorts(structuredClone(configuration));
  assert.deepEqual(output.HostConfig.PortBindings, {
    '5432/tcp': [{ HostIp: '127.0.0.1', HostPort: '54322' }],
    '8000/tcp': [{ HostIp: '127.0.0.1', HostPort: '54321' }],
  });
  assert.deepEqual(output.Env, configuration.Env);
  assert.deepEqual(output.HostConfig.Binds, configuration.HostConfig.Binds);
  assert.equal(output.Image, configuration.Image);
});

test('container configurations without published ports remain unchanged', () => {
  const configuration = { Image: 'fixture', HostConfig: { NetworkMode: 'dyedrop-local' } };
  assert.deepEqual(constrainPorts(structuredClone(configuration)), configuration);
});

test('rejects remote daemon transports before attempting Docker operations', () => {
  for (const endpoint of [
    'ssh://example.invalid',
    'tcp://127.0.0.1:2375',
    'npipe:////remote/pipe/docker_engine',
  ]) {
    assert.throws(
      () => localDockerEndpoint({ DOCKER_HOST: endpoint }),
      /requires an OS-local pipe or Unix socket/,
    );
  }
  assert.equal(
    localDockerEndpoint({ DOCKER_HOST: 'unix:///var/run/docker.sock' }),
    'unix:///var/run/docker.sock',
  );
  assert.equal(
    localDockerEndpoint({ DOCKER_HOST: 'npipe:////./pipe/docker_engine' }),
    'npipe:////./pipe/docker_engine',
  );
});
