import "server-only";

/**
 * Minimal Zoom Server-to-Server OAuth client for the consult flow.
 *
 * Why home-rolled: the SDKs Zoom ships are oversized for our use
 * (we create one meeting, read back a join URL) and they bury the
 * credentials in a config object that's hard to make testable.
 *
 * Token lifetime: Zoom S2S tokens are valid ~1 hour. We cache per
 * process and refresh when within 60s of expiry. Ephemeral Next.js
 * runtimes (webhook on Vercel) may not see the cache reused often,
 * but the cost of one extra token round-trip per cold start is
 * trivial.
 *
 * Graceful degradation: when any of the three env vars is missing,
 * hasZoomCredentials() returns false and the caller is expected to
 * fall back to "Zoom link to follow" copy. No throw on module load —
 * the webhook must keep running even with partial setup.
 */

const TOKEN_URL = "https://zoom.us/oauth/token";
const API_BASE = "https://api.zoom.us/v2";

export function hasZoomCredentials(): boolean {
  return Boolean(
    process.env.ZOOM_ACCOUNT_ID &&
      process.env.ZOOM_CLIENT_ID &&
      process.env.ZOOM_CLIENT_SECRET,
  );
}

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getAccessToken(): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.expiresAt - 60_000 > now) {
    return cachedToken.token;
  }

  const accountId = process.env.ZOOM_ACCOUNT_ID!;
  const clientId = process.env.ZOOM_CLIENT_ID!;
  const clientSecret = process.env.ZOOM_CLIENT_SECRET!;
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");

  const res = await fetch(
    `${TOKEN_URL}?grant_type=account_credentials&account_id=${encodeURIComponent(accountId)}`,
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Zoom token exchange failed (${res.status}): ${body.slice(0, 300)}`,
    );
  }
  const json = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  cachedToken = {
    token: json.access_token,
    expiresAt: now + json.expires_in * 1000,
  };
  return json.access_token;
}

export interface CreateMeetingInput {
  /** Host user id or "me" to use the account owner (Jenna). */
  hostUserId?: string;
  topic: string;
  startTime: string; // ISO with tz
  durationMinutes: number;
  /** Agenda / description shown in Zoom and email invites. */
  agenda?: string;
}

export interface CreateMeetingResult {
  meeting_id: string;
  join_url: string;
  start_url: string;
}

/**
 * Creates a scheduled Zoom meeting on the configured account and
 * returns the join + start URLs. Does not invite attendees — the
 * client gets the join URL via our confirmation email.
 */
export async function createZoomMeeting(
  input: CreateMeetingInput,
): Promise<CreateMeetingResult> {
  if (!hasZoomCredentials()) {
    throw new Error("Zoom credentials not configured");
  }
  const token = await getAccessToken();
  const userId = input.hostUserId ?? "me";
  const res = await fetch(
    `${API_BASE}/users/${encodeURIComponent(userId)}/meetings`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        topic: input.topic,
        type: 2, // 2 = scheduled meeting
        start_time: input.startTime,
        duration: input.durationMinutes,
        timezone: "America/Edmonton",
        agenda: input.agenda ?? undefined,
        settings: {
          host_video: true,
          participant_video: true,
          join_before_host: false,
          jbh_time: 0,
          mute_upon_entry: false,
          waiting_room: true,
          approval_type: 2, // no registration required
          audio: "both",
          auto_recording: "none",
        },
      }),
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Zoom createMeeting failed (${res.status}): ${body.slice(0, 500)}`,
    );
  }
  const json = (await res.json()) as {
    id: number;
    join_url: string;
    start_url: string;
  };
  return {
    meeting_id: String(json.id),
    join_url: json.join_url,
    start_url: json.start_url,
  };
}

/** Exposed for tests so they can reset the token cache. */
export function __resetZoomTokenCacheForTesting(): void {
  cachedToken = null;
}
