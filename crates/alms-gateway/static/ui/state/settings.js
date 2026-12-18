import { signal } from '../deps.js';
import { fetchSettings } from '../api/settings.js';

// Server-reported defaults from GET /settings.
//
// Per-run config overrides were removed in the #941 pivot, so the only
// surface this state module manages now is the cached server defaults
// (consumed by the session column's posture badge, the settings modal, and
// the agents tab's "inherit (server default)" hints). Per-tenant
// overrides live on the agent record (Agents panel).
export const serverDefaults = signal({});

/**
 * Re-fetch server defaults after a PATCH /settings update.
 *
 * @returns {Promise<boolean>} whether the stored values were read. On
 *   `false` the cached defaults are what they were before the PATCH, and a
 *   caller that compares against them must not treat them as current.
 */
export async function refreshServerDefaults() {
    try {
        const data = await fetchSettings();
        serverDefaults.value = data;
        return true;
    } catch (err) {
        console.error('[settings] refresh failed:', err);
        return false;
    }
}
