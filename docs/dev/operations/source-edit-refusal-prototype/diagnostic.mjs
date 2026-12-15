// Experimental protocol sketch. It is not registered, exported, or a host adapter.
const MAX_REQUEST_BYTES = 1024;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const invalid = Object.freeze({ status: 'invalid-request' });
const unsupported = Object.freeze({
  status: 'unsupported',
  host_confinement: 'unavailable',
  source_replacement: 'unavailable',
});

/** A capability query only: it accepts no path, role, consent, or replacement. */
export function diagnoseSourceReplacement(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > MAX_REQUEST_BYTES) return invalid;
  try {
    // One canonical wire representation avoids JSON duplicate-key ambiguity.
    return decoder.decode(bytes) === '{"protocol":"source-replacement-capability-v1"}'
      ? unsupported
      : invalid;
  } catch {
    return invalid;
  }
}
