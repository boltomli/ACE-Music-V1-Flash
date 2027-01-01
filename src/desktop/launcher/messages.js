// What the native side and the setup it runs report in English, with the setup page's key for
// each. {name} marks a variable part. The texts are those of launch.rs, main.rs and the shared
// runtime.rs; src/tests/web/locales.test.cjs checks that they are still there.
const NATIVE_MESSAGES = [
  ['Connected to the running service; reusing its models.', 'status.reusing'],
  ['Starting the resident service…', 'status.starting_service'],
  ['Stopping the running service to apply the new setup…', 'status.restarting'],
  ['Using uv: {path}', 'status.uv_found'],
  ['Installing uv for ACE Music (shell configuration stays unchanged)…', 'status.uv_install'],
  ['Waiting for the other environment setup to finish…', 'status.setup_wait'],
  ['Python environment is ready; reusing installed dependencies.', 'status.env_reused'],
  ['Existing Python environment verified; restored its ready marker without reinstalling.', 'status.env_restored'],
  ['Preparing Python {version} and the inference dependencies…', 'status.env_preparing'],
  ['Python environment verified.', 'status.env_verified'],
  ['Environment ready. Models will load when the service starts.', 'status.env_ready'],
  ['The selected port is occupied by an unrecognized service', 'error.port_taken'],
  ['Could not check the local music service', 'error.probe'],
  ['Missing bundled acemusic program. Build the CLI before the desktop client.', 'error.no_cli'],
  ['Service start finished but no service is reachable', 'error.unreachable'],
  ['No folder at {path}', 'error.no_folder'],
  ['ACE Music cannot write to {path}', 'error.no_write'],
  ['This path is too long for Python packages: {path}', 'error.long_path'],
  ['Service is not ready', 'error.not_ready'],
  ['This action is only available from the bundled setup page', 'error.setup_page'],
  ['Could not start the requested program', 'error.spawn'],
  ['Command failed ({status}). See the output above; retry after fixing the reported error.', 'error.command'],
  ['ACEMUSIC_UV must point to uv {version} or newer', 'error.uv_version'],
  ['Could not download uv', 'error.uv_download'],
  ['uv installation did not produce a usable executable', 'error.uv_install'],
  ['Automatic setup supports Apple silicon and Windows/Linux x64 with NVIDIA GPUs. For another backend, ' +
    'prepare its environment and set ACEMUSIC_PYTHON.', 'error.platform'],
  ["Automatic setup installs the NVIDIA CUDA environment, but this computer's GPU is an AMD Radeon. " +
    'On Windows the language model runs on the captured-graph runtime (--lm-backend nanovllm) and the DiT ' +
    'and decoder on PyTorch, both from the ROCm build of PyTorch (torch 2.14.0+rocm10.1.0, CPython 3.14 x64), ' +
    'which the locked Windows resolution does not carry. Prepare that environment, then point ACEMUSIC_PYTHON ' +
    'at its interpreter; see the AMD GPU sections of docs/INSTALL.md.', 'error.amd_windows'],
  ['Automatic setup installs the NVIDIA CUDA environment, but no GPU was found: {looked}. With an AMD GPU ' +
    'the language model runs on the captured-graph runtime (--lm-backend nanovllm) and the audio models on ' +
    'the ROCm build of PyTorch: set ACEMUSIC_PYTHON to the interpreter that has PyTorch, then pass ' +
    '--lm-backend nanovllm. Other devices use the C++ backend from a source checkout.', 'error.no_gpu'],
  ['nvidia-smi did not answer and no AMD adapter is among the display adapters', 'error.no_gpu.windows'],
  ['nvidia-smi did not answer and no AMD card is in /sys/class/drm', 'error.no_gpu.linux'],
  ['Python environment verification failed: {detail}', 'error.verify'],
];

// The message in the page's language when it is one of the above; a cause the native side
// appended after ": " is translated the same way, and anything unknown is kept as it came.
function nativeText(message, t) {
  for (const [pattern, key] of NATIVE_MESSAGES) {
    const names = [];
    const source = pattern.replace(/\{(\w+)\}|[.*+?^$()|[\]\\]/g, (match, name) => {
      if (!name) return '\\' + match;
      names.push(name);
      return '(.+?)';
    });
    const match = new RegExp('^' + source + '$', 's').exec(message);
    if (match) {
      return t(key, Object.fromEntries(names.map((name, index) => [name, nativeText(match[index + 1], t)])));
    }
  }
  const split = message.indexOf(': ');
  if (split > 0) {
    const head = message.slice(0, split);
    const entry = NATIVE_MESSAGES.find(([pattern]) => pattern === head);
    if (entry) return t('error.cause', { message: t(entry[1]), cause: nativeText(message.slice(split + 2), t) });
  }
  return message;
}
