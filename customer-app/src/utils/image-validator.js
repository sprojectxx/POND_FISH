/**
 * Image URI Validation Helper
 * 
 * Validates whether a remote image URI is a non-empty, trimmed string.
 * Used by OptimizedFishImage to guard against empty/null sources before native image decoding.
 * 
 * @param {string|null|undefined} uri - Remote image URI
 * @returns {boolean} True if uri is a non-empty string
 */
function isValidImageUri(uri) {
  if (!uri || typeof uri !== 'string') return false;
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (/^javascript:/i.test(trimmed)) return false;
  return /^(https?:\/\/|file:\/\/|content:\/\/|data:image\/|\/)/i.test(trimmed);
}

/**
 * Resolves a valid image URI (including root-relative `/uploads/...` paths)
 * against the configured API base URL without adding speculative query parameters.
 *
 * @param {string|null|undefined} uri
 * @param {string} [apiBaseUrl]
 * @returns {string|null}
 */
function resolveImageUri(uri, apiBaseUrl = '') {
  if (!isValidImageUri(uri)) return null;
  const trimmed = uri.trim();
  if (/^\/(?!\/)/.test(trimmed) && apiBaseUrl) {
    return `${String(apiBaseUrl).replace(/\/+$/, '')}${trimmed}`;
  }
  return trimmed;
}

module.exports = {
  isValidImageUri,
  resolveImageUri,
};

