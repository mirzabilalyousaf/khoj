import { execFile } from 'child_process';
import path from 'path';

export interface PythonBridgeResponse<T = unknown> {
  ok: boolean;
  engine?: string;
  data?: T;
  pythonVersion?: string;
  agents?: string[];
  error?: {
    code: string;
    message: string;
    provider?: string;
  };
}

const PYTHON_BIN = process.env.PYTHON_BIN || 'python3';
const WORKSPACE_ROOT = process.cwd();

function invokePythonModule<T = unknown>(
  moduleName: 'agents.bridge_cli' | 'python_backend.service_cli',
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<PythonBridgeResponse<T>> {
  return new Promise((resolve) => {
    const child = execFile(
      PYTHON_BIN,
      ['-m', moduleName],
      {
        cwd: WORKSPACE_ROOT,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, PYTHONPATH: WORKSPACE_ROOT },
      },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: {
              code: 'PYTHON_EXEC_FAILED',
              message: stderr?.trim().slice(0, 240) || err.message.slice(0, 240),
            },
          });
          return;
        }
        try {
          const parsed = JSON.parse(stdout) as PythonBridgeResponse<T>;
          resolve(parsed);
        } catch {
          resolve({
            ok: false,
            error: {
              code: 'PYTHON_INVALID_JSON',
              message: 'Python module returned malformed JSON.',
            },
          });
        }
      },
    );

    if (child.stdin) {
      child.stdin.write(JSON.stringify(payload));
      child.stdin.end();
    }
  });
}

export async function callPythonAgents<T = unknown>(
  payload: Record<string, unknown>,
  timeoutMs = 95_000,
): Promise<PythonBridgeResponse<T>> {
  return invokePythonModule<T>('agents.bridge_cli', payload, timeoutMs);
}

export async function callPythonService<T = unknown>(
  payload: Record<string, unknown>,
  timeoutMs = 10_000,
): Promise<PythonBridgeResponse<T>> {
  return invokePythonModule<T>('python_backend.service_cli', payload, timeoutMs);
}

export async function getPythonEngineStatus(): Promise<{
  available: boolean;
  pythonVersion: string | null;
  agentsFolder: string;
  backendFolder: string;
  agents: string[];
}> {
  const res = await callPythonAgents({ action: 'health' }, 6_000);
  if (!res.ok) {
    return {
      available: false,
      pythonVersion: null,
      agentsFolder: path.join(WORKSPACE_ROOT, 'agents'),
      backendFolder: path.join(WORKSPACE_ROOT, 'python_backend'),
      agents: [],
    };
  }
  return {
    available: true,
    pythonVersion: res.pythonVersion || null,
    agentsFolder: 'agents/',
    backendFolder: 'python_backend/',
    agents: Array.isArray(res.agents) ? res.agents : [],
  };
}
