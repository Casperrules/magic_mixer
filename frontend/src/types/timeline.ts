export type FadeCurve = 'linear' | 'qsin';
export type ExportFormat = 'mp3' | 'wav';

export interface MediaAsset {
  asset_id: string;
  label: string;
  file_path: string;
  duration_ms: number;
  sample_rate: number;
  channels: number;
  source_type: 'url' | 'upload' | 'recording';
  tag: string;
}

export interface TimelineClip {
  clip_id: string;
  asset_id: string;
  lane: number;
  start_time_ms: number;
  trim_start_ms: number;
  trim_end_ms: number;
  fade_in_ms: number;
  fade_out_ms: number;
  fade_curve: FadeCurve;
  gain: number;
}

export interface TrackConfig {
  lane: number;
  name: string;
  role: 'music' | 'dialogue';
  gain: number;
  muted: boolean;
  solo: boolean;
}

export interface TimelineProject {
  project_id: string;
  title: string;
  export_format: ExportFormat;
  auto_duck_dialogues: boolean;
  media_bin: MediaAsset[];
  tracks: TrackConfig[];
  clips: TimelineClip[];
}

export interface HealthResponse {
  status: string;
  database?: string;
  free_audio_limit?: number;
  payment_gateway_configured?: boolean;
  fixed_download_price_cents?: number;
  fixed_download_currency?: string;
  tools: Record<string, string | null>;
}

export interface ExportResponse {
  download_url: string;
  filename: string;
  duration_ms: number;
  format: string;
  audio_count?: number;
  requires_payment?: boolean;
  amount_cents?: number;
  currency?: string;
}

export interface AuthUser {
  id: number;
  username: string;
  role: string;
  created_at: string;
  last_login_at?: string | null;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in_seconds: number;
  csrf_token: string;
  user: AuthUser;
}

export interface UsageMetrics {
  users_count: number;
  projects_count: number;
  media_assets_count: number;
  total_media_duration_ms: number;
  counters: {
    url_ingests: number;
    file_uploads: number;
    exports_generated: number;
    exports_downloaded: number;
    bytes_exported: number;
    logins: number;
  };
  recent_events: Array<{
    id: number;
    event_type: string;
    detail: string;
    created_at: string;
    username: string | null;
  }>;
  user_stats?: Array<{
    id: number;
    username: string;
    role: string;
    created_at: string;
    last_login_at: string | null;
    actions_count: number;
    assets_count: number;
  }>;
}
