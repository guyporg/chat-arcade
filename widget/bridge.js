// Talks to the chat app over the MCP Apps protocol (JSON-RPC over postMessage).
// Spec: https://github.com/modelcontextprotocol/ext-apps
window.createBridge = function createBridge({ onGame, onError, onContext }) {
  const host = window.parent;
  const pending = new Map();
  let nextId = 1;
  const bridge = { context: {}, capabilities: {} };

  const post = (message) => host.postMessage({ jsonrpc: '2.0', ...message }, '*');
  bridge.notify = (method, params = {}) => post({ method, params });
  bridge.request = (method, params = {}, timeout = 0) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      if (timeout) {
        setTimeout(() => {
          if (pending.delete(id)) reject(new Error('No answer'));
        }, timeout);
      }
      post({ id, method, params });
    });

  const handlers = {
    'ui/notifications/tool-input': ({ arguments: args }) => args?.game_id && onGame(args.game_id),
    'ui/notifications/tool-result': (result) => {
      if (result.isError) onError(result.content?.[0]?.text ?? 'This game could not be opened.');
      else if (result.structuredContent?.game_id) onGame(result.structuredContent.game_id);
    },
    'ui/notifications/host-context-changed': (changes) => {
      Object.assign(bridge.context, changes);
      onContext(bridge.context);
    },
  };

  window.addEventListener('message', ({ source, data }) => {
    if (source !== host || data?.jsonrpc !== '2.0') return;
    if (data.method) {
      if (data.id === undefined) handlers[data.method]?.(data.params ?? {});
      else if (data.method === 'ping' || data.method === 'ui/resource-teardown') post({ id: data.id, result: {} });
      else post({ id: data.id, error: { code: -32601, message: 'Method not found' } });
    } else if (pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) reject(new Error(data.error.message));
      else resolve(data.result);
    }
  });

  bridge.connect = async () => {
    const result = await bridge.request('ui/initialize', {
      protocolVersion: '2026-01-26',
      appInfo: { name: 'chat-arcade', version: '0.1.0' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
    });
    bridge.capabilities = result.hostCapabilities ?? {};
    Object.assign(bridge.context, result.hostContext);
    onContext(bridge.context);
    bridge.notify('ui/notifications/initialized');
  };

  return bridge;
};
