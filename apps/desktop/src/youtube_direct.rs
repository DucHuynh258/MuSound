use futures_util::StreamExt;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const PLAYER_ENDPOINT: &str = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false";
const SW_JS_DATA_URL: &str = "https://www.youtube.com/sw.js_data";
const BROWSER_USER_AGENT: &str = "Mozilla/5.0";

const IOS_USER_AGENT: &str =
    "com.google.ios.youtube/20.11.6 (iPhone10,4; U; CPU iOS 16_7_7 like Mac OS X)";
const ANDROID_VR_USER_AGENT: &str =
    "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";

const DIRECT_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const DIRECT_CACHE_MAX_ENTRIES: usize = 64;
const VISITOR_DATA_TTL: Duration = Duration::from_secs(30 * 60);
const MIN_PREFERRED_BITRATE_BPS: u64 = 96_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectYouTubeAudio {
    pub url: String,
    pub mime_type: String,
    pub user_agent: &'static str,
}

fn direct_cache() -> &'static Mutex<HashMap<String, (DirectYouTubeAudio, Instant)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (DirectYouTubeAudio, Instant)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn visitor_cache() -> &'static Mutex<Option<(String, Instant)>> {
    static CACHE: OnceLock<Mutex<Option<(String, Instant)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn get_cached_direct_audio(video_id: &str) -> Option<DirectYouTubeAudio> {
    let mut cache = direct_cache().lock().ok()?;
    if let Some((audio, inserted_at)) = cache.get(video_id) {
        if inserted_at.elapsed() < DIRECT_CACHE_TTL {
            return Some(audio.clone());
        }
        cache.remove(video_id);
    }
    None
}

fn put_cached_direct_audio(video_id: &str, audio: DirectYouTubeAudio) {
    let Ok(mut cache) = direct_cache().lock() else {
        return;
    };
    let now = Instant::now();
    cache.retain(|_, (_, inserted_at)| now.saturating_duration_since(*inserted_at) < DIRECT_CACHE_TTL);
    if cache.len() >= DIRECT_CACHE_MAX_ENTRIES {
        if let Some(oldest_key) = cache
            .iter()
            .min_by_key(|(_, (_, inserted_at))| *inserted_at)
            .map(|(k, _)| k.clone())
        {
            cache.remove(&oldest_key);
        }
    }
    cache.insert(video_id.to_string(), (audio, now));
}

pub fn invalidate_cached_direct_audio(video_id: &str) {
    if let Ok(mut cache) = direct_cache().lock() {
        cache.remove(video_id.trim());
    }
}

pub(crate) fn extract_visitor_data_from_sw_js(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i + 4 < bytes.len() {
        if bytes[i] == b'"' && bytes[i + 1] == b'C' && bytes[i + 2] == b'g' {
            let start = i + 1;
            let mut end = start + 2;
            while end < bytes.len() {
                let b = bytes[end];
                let ok = b.is_ascii_alphanumeric() || matches!(b, b'_' | b'%' | b'-');
                if !ok {
                    break;
                }
                end += 1;
            }
            if end < bytes.len() && bytes[end] == b'"' && (end - start) >= 12 {
                return Some(text[start..end].to_string());
            }
            i = end;
        } else {
            i += 1;
        }
    }
    None
}

async fn get_visitor_data(client: &reqwest::Client) -> Option<String> {
    if let Ok(guard) = visitor_cache().lock() {
        if let Some((ref vd, fetched_at)) = *guard {
            if fetched_at.elapsed() < VISITOR_DATA_TTL {
                return Some(vd.clone());
            }
        }
    }

    let text = client
        .get(SW_JS_DATA_URL)
        .header(reqwest::header::USER_AGENT, BROWSER_USER_AGENT)
        .timeout(Duration::from_secs(6))
        .send()
        .await
        .ok()?
        .text()
        .await
        .ok()?;

    let vd = extract_visitor_data_from_sw_js(&text)?;
    if let Ok(mut guard) = visitor_cache().lock() {
        *guard = Some((vd.clone(), Instant::now()));
    }
    Some(vd)
}

pub(crate) fn select_best_mp4_audio_url(
    body: &Value,
    user_agent: &'static str,
) -> Option<DirectYouTubeAudio> {
    let status = body
        .get("playabilityStatus")
        .and_then(|ps| ps.get("status"))
        .and_then(Value::as_str)?;
    if status != "OK" {
        return None;
    }

    let formats = body
        .get("streamingData")
        .and_then(|sd| sd.get("adaptiveFormats"))
        .and_then(Value::as_array)?;

    let mut best: Option<((bool, bool, bool, u64), DirectYouTubeAudio)> = None;

    for format in formats {
        if format.get("type").and_then(Value::as_str) == Some("FORMAT_STREAM_TYPE_OTF") {
            continue;
        }
        let Some(url) = format.get("url").and_then(Value::as_str).map(str::trim) else {
            continue;
        };
        if !url.starts_with("https://") || url.contains(".m3u8") || url.contains("/manifest/") {
            continue;
        }
        let Some(raw_mime) = format.get("mimeType").and_then(Value::as_str) else {
            continue;
        };
        if !raw_mime.trim().to_ascii_lowercase().starts_with("audio/mp4") {
            continue;
        }

        let avg_bitrate = format
            .get("averageBitrate")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        let bitrate = if avg_bitrate > 0 {
            avg_bitrate
        } else {
            format.get("bitrate").and_then(Value::as_u64).unwrap_or(0)
        };

        let is_auto_dubbed = format
            .get("audioTrack")
            .and_then(|t| t.get("isAutoDubbed"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let is_drc = format
            .get("isDrc")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let key = (
            !is_auto_dubbed,
            !is_drc,
            bitrate >= MIN_PREFERRED_BITRATE_BPS,
            bitrate,
        );

        if best.as_ref().is_none_or(|(best_key, _)| key > *best_key) {
            best = Some((
                key,
                DirectYouTubeAudio {
                    url: url.to_string(),
                    mime_type: "audio/mp4".to_string(),
                    user_agent,
                },
            ));
        }
    }

    best.map(|(_, audio)| audio)
}

async fn request_ios_audio(
    client: &reqwest::Client,
    video_id: &str,
) -> Result<DirectYouTubeAudio, String> {
    let payload = json!({
        "videoId": video_id,
        "context": {
            "client": {
                "clientName": "IOS",
                "clientVersion": "20.11.6",
                "deviceMake": "Apple",
                "deviceModel": "iPhone10,4",
                "osName": "iPhone",
                "osVersion": "16.7.7.20H330",
                "hl": "en",
                "gl": "US"
            }
        },
        "contentCheckOk": true,
        "racyCheckOk": true
    });

    let res = client
        .post(PLAYER_ENDPOINT)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(reqwest::header::USER_AGENT, IOS_USER_AGENT)
        .header("X-YouTube-Client-Name", "5")
        .header("X-YouTube-Client-Version", "20.11.6")
        .timeout(Duration::from_secs(10))
        .json(&payload)
        .send()
        .await
        .map_err(|err| format!("IOS request failed: {err}"))?;

    if !res.status().is_success() {
        return Err(format!("IOS HTTP {}", res.status().as_u16()));
    }
    let body: Value = res
        .json()
        .await
        .map_err(|err| format!("IOS JSON decode failed: {err}"))?;

    select_best_mp4_audio_url(&body, IOS_USER_AGENT)
        .ok_or_else(|| "IOS returned no playable audio/mp4 format".to_string())
}

async fn request_android_vr_audio(
    client: &reqwest::Client,
    video_id: &str,
) -> Result<DirectYouTubeAudio, String> {
    let visitor_data = get_visitor_data(client).await;
    let mut client_ctx = json!({
        "clientName": "ANDROID_VR",
        "clientVersion": "1.65.10",
        "deviceMake": "Oculus",
        "deviceModel": "Quest 3",
        "androidSdkVersion": 32,
        "osName": "Android",
        "osVersion": "12L",
        "hl": "en",
        "gl": "US"
    });
    if let Some(ref vd) = visitor_data {
        client_ctx["visitorData"] = json!(vd);
    }

    let payload = json!({
        "videoId": video_id,
        "context": { "client": client_ctx },
        "contentCheckOk": true,
        "racyCheckOk": true
    });

    let mut req = client
        .post(PLAYER_ENDPOINT)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(reqwest::header::USER_AGENT, ANDROID_VR_USER_AGENT)
        .header("X-YouTube-Client-Name", "28")
        .header("X-YouTube-Client-Version", "1.65.10")
        .timeout(Duration::from_secs(10));
    if let Some(ref vd) = visitor_data {
        req = req.header("X-Goog-Visitor-Id", vd);
    }

    let res = req
        .json(&payload)
        .send()
        .await
        .map_err(|err| format!("ANDROID_VR request failed: {err}"))?;

    if !res.status().is_success() {
        return Err(format!("ANDROID_VR HTTP {}", res.status().as_u16()));
    }
    let body: Value = res
        .json()
        .await
        .map_err(|err| format!("ANDROID_VR JSON decode failed: {err}"))?;

    select_best_mp4_audio_url(&body, ANDROID_VR_USER_AGENT)
        .ok_or_else(|| "ANDROID_VR returned no playable audio/mp4 format".to_string())
}

pub async fn resolve_direct_audio(
    client: &reqwest::Client,
    video_id: &str,
) -> Result<DirectYouTubeAudio, String> {
    let trimmed = video_id.trim();
    if trimmed.is_empty() {
        return Err("Missing YouTube video ID".to_string());
    }

    if let Some(cached) = get_cached_direct_audio(trimmed) {
        return Ok(cached);
    }

    let ios_err = match request_ios_audio(client, trimmed).await {
        Ok(audio) => {
            put_cached_direct_audio(trimmed, audio.clone());
            return Ok(audio);
        }
        Err(err) => err,
    };

    match request_android_vr_audio(client, trimmed).await {
        Ok(audio) => {
            put_cached_direct_audio(trimmed, audio.clone());
            Ok(audio)
        }
        Err(vr_err) => Err(format!("{ios_err}; {vr_err}")),
    }
}

pub(crate) fn is_valid_mp4_bytes(bytes: &[u8]) -> bool {
    bytes.len() >= 1024 && &bytes[4..8] == b"ftyp"
}

pub async fn download_direct_audio_bytes(
    client: &reqwest::Client,
    video_id: &str,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    let resolved = resolve_direct_audio(client, video_id).await?;
    let response = client
        .get(&resolved.url)
        .header(reqwest::header::USER_AGENT, resolved.user_agent)
        .timeout(Duration::from_secs(60))
        .send()
        .await
        .map_err(|err| {
            invalidate_cached_direct_audio(video_id);
            format!("Direct audio download request failed: {err}")
        })?;

    if !response.status().is_success() {
        let code = response.status().as_u16();
        invalidate_cached_direct_audio(video_id);
        return Err(format!("Direct audio HTTP {code}"));
    }

    if let Some(len) = response.content_length() {
        if len as usize > max_bytes {
            return Err("Direct audio exceeds max allowed size".to_string());
        }
    }

    let mut out = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(err) => {
                invalidate_cached_direct_audio(video_id);
                return Err(format!("Direct audio stream interrupted: {err}"));
            }
        };
        if out.len().saturating_add(chunk.len()) > max_bytes {
            return Err("Direct audio exceeds max allowed size".to_string());
        }
        out.extend_from_slice(&chunk);
    }

    if !is_valid_mp4_bytes(&out) {
        invalidate_cached_direct_audio(video_id);
        return Err("Downloaded audio is not a valid MP4/M4A file".to_string());
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_visitor_data_from_sw_js_finds_cg_token_and_handles_missing() {
        let sample = ")]}'\n[[\"foo\",\"CgtfU1l5RFp1aDF0byjv123456%3D\",\"bar\"]]";
        assert_eq!(
            extract_visitor_data_from_sw_js(sample).as_deref(),
            Some("CgtfU1l5RFp1aDF0byjv123456%3D")
        );
        assert_eq!(extract_visitor_data_from_sw_js(")]}'\n[[\"short\",\"Cg123\"]]"), None);
        assert_eq!(extract_visitor_data_from_sw_js("no tokens here"), None);
    }

    #[test]
    fn select_best_mp4_audio_url_filters_and_ranks_correctly() {
        let non_ok = json!({
            "playabilityStatus": { "status": "LOGIN_REQUIRED" },
            "streamingData": {
                "adaptiveFormats": [
                    {
                        "itag": 140,
                        "url": "https://rr1.googlevideo.com/audio",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 129_000
                    }
                ]
            }
        });
        assert!(select_best_mp4_audio_url(&non_ok, IOS_USER_AGENT).is_none());

        let ranked = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": {
                "adaptiveFormats": [
                    {
                        "itag": 251,
                        "url": "https://rr1.googlevideo.com/opus",
                        "mimeType": "audio/webm; codecs=\"opus\"",
                        "averageBitrate": 160_000
                    },
                    {
                        "itag": 140,
                        "url": "https://rr1.googlevideo.com/manifest/hls.m3u8",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 256_000
                    },
                    {
                        "itag": 140,
                        "type": "FORMAT_STREAM_TYPE_OTF",
                        "url": "https://rr1.googlevideo.com/otf",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 200_000
                    },
                    {
                        "itag": 140,
                        "url": "https://rr1.googlevideo.com/dubbed",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 192_000,
                        "audioTrack": { "isAutoDubbed": true }
                    },
                    {
                        "itag": 140,
                        "url": "https://rr1.googlevideo.com/drc",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 140_000,
                        "isDrc": true
                    },
                    {
                        "itag": 139,
                        "url": "https://rr1.googlevideo.com/low",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 49_000
                    },
                    {
                        "itag": 140,
                        "url": "https://rr1.googlevideo.com/best-140",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "averageBitrate": 129_500
                    }
                ]
            }
        });
        let picked = select_best_mp4_audio_url(&ranked, IOS_USER_AGENT).expect("expected audio");
        assert_eq!(picked.url, "https://rr1.googlevideo.com/best-140");
        assert_eq!(picked.mime_type, "audio/mp4");
        assert_eq!(picked.user_agent, IOS_USER_AGENT);

        let fallback_only = json!({
            "playabilityStatus": { "status": "OK" },
            "streamingData": {
                "adaptiveFormats": [
                    {
                        "itag": 139,
                        "url": "https://rr1.googlevideo.com/low-only",
                        "mimeType": "audio/mp4; codecs=\"mp4a.40.2\"",
                        "bitrate": 48_000
                    }
                ]
            }
        });
        let fb = select_best_mp4_audio_url(&fallback_only, ANDROID_VR_USER_AGENT)
            .expect("expected fallback");
        assert_eq!(fb.url, "https://rr1.googlevideo.com/low-only");
        assert_eq!(fb.user_agent, ANDROID_VR_USER_AGENT);
    }

    #[test]
    fn is_valid_mp4_bytes_checks_min_length_and_ftyp_magic() {
        assert!(!is_valid_mp4_bytes(b"shortftyp"));

        let mut valid = vec![0u8; 1024];
        valid[4..8].copy_from_slice(b"ftyp");
        assert!(is_valid_mp4_bytes(&valid));

        let mut bad_magic = vec![0u8; 1024];
        bad_magic[4..8].copy_from_slice(b"webm");
        assert!(!is_valid_mp4_bytes(&bad_magic));
    }
}
