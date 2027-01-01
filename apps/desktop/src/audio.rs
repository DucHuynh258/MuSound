use crate::api::{FALLBACK_M4A_USER_AGENT, STREAM_USER_AGENT};
use futures_util::StreamExt;
use rodio::source::SeekError;
use rodio::{OutputStream, Sink, Source};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use symphonia::core::audio::{AudioBufferRef, SampleBuffer, SignalSpec};
use symphonia::core::codecs::{Decoder as SymphoniaCodecDecoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

const PREBUFFER_BYTES: u64 = 24 * 1024;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const MAX_DECODE_RETRIES: usize = 8;

#[derive(Debug)]
pub enum AudioCommand {
    PlayLocal {
        seq: u64,
        path: String,
        duration_hint: u64,
    },
    PlayStream {
        seq: u64,
        url: String,
        auth_token: Option<String>,
        duration_hint: u64,
        mime_hint: Option<String>,
        youtube_source_id: Option<String>,
        prefer_direct_youtube: bool,
    },
    Pause,
    Resume,
    Stop,
    Seek(f64),
    SetVolume(f32),
    Shutdown,
}

#[derive(Debug, Clone)]
pub enum AudioEvent {
    Buffering { seq: u64 },
    Started { seq: u64, duration_sec: f64 },
    Paused { seq: u64 },
    Resumed { seq: u64 },
    Progress { seq: u64, elapsed_sec: f64, duration_sec: f64 },
    Ended { seq: u64 },
    Error { seq: u64, message: String },
}

#[derive(Debug, Default)]
pub struct TempStreamState {
    pub downloaded: u64,
    pub total_len: Option<u64>,
    pub content_type: Option<String>,
    pub http_status: Option<u16>,
    pub finished: bool,
    pub cancelled: bool,
    pub error: Option<String>,
}

#[inline]
fn log_audio_detail(context: &str, detail: &dyn std::fmt::Display) {
    #[cfg(debug_assertions)]
    eprintln!("[audio] {context}: {detail}");
    #[cfg(not(debug_assertions))]
    let _ = (context, detail);
}

#[derive(Debug)]
pub(crate) struct TempFileGuard {
    path: PathBuf,
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

pub struct SeekableTempStream {
    reader: File,
    pos: u64,
    shared: Arc<(Mutex<TempStreamState>, Condvar)>,
    _guard: Arc<TempFileGuard>,
}

impl SeekableTempStream {
    pub(crate) fn open_with_state(
        path: PathBuf,
        shared: Arc<(Mutex<TempStreamState>, Condvar)>,
        guard: Arc<TempFileGuard>,
    ) -> io::Result<Self> {
        let reader = File::open(path)?;
        Ok(Self {
            reader,
            pos: 0,
            shared,
            _guard: guard,
        })
    }

    pub fn wait_for_prebuffer(
        shared: &Arc<(Mutex<TempStreamState>, Condvar)>,
        min_bytes: u64,
    ) -> Result<(), String> {
        let (lock, cvar) = &**shared;
        let mut state = lock
            .lock()
            .map_err(|_| "Không thể phát bài hát này lúc này.".to_string())?;
        while !state.cancelled
            && !state.finished
            && state.downloaded < min_bytes
            && state.error.is_none()
        {
            state = cvar
                .wait(state)
                .map_err(|_| "Không thể phát bài hát này lúc này.".to_string())?;
        }
        if state.cancelled {
            return Err("CANCELLED".to_string());
        }
        if let Some(err) = state.error.clone() {
            return Err(err);
        }
        Ok(())
    }

    pub fn wait_until_finished(
        shared: &Arc<(Mutex<TempStreamState>, Condvar)>,
    ) -> Result<(), String> {
        let (lock, cvar) = &**shared;
        let mut state = lock
            .lock()
            .map_err(|_| "Không thể phát bài hát này lúc này.".to_string())?;
        while !state.cancelled && !state.finished && state.error.is_none() {
            state = cvar
                .wait(state)
                .map_err(|_| "Không thể phát bài hát này lúc này.".to_string())?;
        }
        if state.cancelled {
            return Err("CANCELLED".to_string());
        }
        if let Some(err) = state.error.clone() {
            return Err(err);
        }
        Ok(())
    }

    fn wait_until_available(
        &self,
        needed_end: u64,
    ) -> Result<(u64, Option<u64>, bool, Option<String>), io::Error> {
        let (lock, cvar) = &*self.shared;
        let mut state = lock
            .lock()
            .map_err(|_| io::Error::new(io::ErrorKind::Other, "stream lock poisoned"))?;
        while !state.cancelled
            && !state.finished
            && state.error.is_none()
            && state.downloaded < needed_end
            && !state.total_len.is_some_and(|total| self.pos >= total)
        {
            state = cvar
                .wait(state)
                .map_err(|_| io::Error::new(io::ErrorKind::Other, "stream wait failed"))?;
        }
        if state.cancelled {
            return Ok((state.downloaded, state.total_len, true, None));
        }
        Ok((
            state.downloaded,
            state.total_len,
            state.finished,
            state.error.clone(),
        ))
    }
}

impl Read for SeekableTempStream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        let target = self.pos.saturating_add(1);
        let (downloaded, total_len, _finished, err) = self.wait_until_available(target)?;
        if total_len.is_some_and(|total| self.pos >= total) {
            return Ok(0);
        }
        if self.pos >= downloaded {
            if let Some(msg) = err {
                return Err(io::Error::new(io::ErrorKind::UnexpectedEof, msg));
            }
            return Ok(0);
        }
        let available = (downloaded - self.pos) as usize;
        let to_read = buf.len().min(available);
        self.reader.seek(SeekFrom::Start(self.pos))?;
        let n = self.reader.read(&mut buf[..to_read])?;
        self.pos = self.pos.saturating_add(n as u64);
        Ok(n)
    }
}

impl Seek for SeekableTempStream {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        let next_pos: i64 = match style {
            SeekFrom::Start(offset) => offset as i64,
            SeekFrom::Current(delta) => (self.pos as i64).saturating_add(delta),
            SeekFrom::End(delta) => {
                let (lock, cvar) = &*self.shared;
                let mut state = lock
                    .lock()
                    .map_err(|_| io::Error::new(io::ErrorKind::Other, "stream lock poisoned"))?;
                while state.total_len.is_none()
                    && !state.finished
                    && !state.cancelled
                    && state.error.is_none()
                {
                    state = cvar
                        .wait(state)
                        .map_err(|_| io::Error::new(io::ErrorKind::Other, "stream wait failed"))?;
                }
                let known_end = state.total_len.unwrap_or(state.downloaded) as i64;
                known_end.saturating_add(delta)
            }
        };

        if next_pos < 0 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid seek to a negative position",
            ));
        }

        self.pos = next_pos as u64;
        self.reader.seek(SeekFrom::Start(self.pos))?;
        Ok(self.pos)
    }
}

impl MediaSource for SeekableTempStream {
    fn is_seekable(&self) -> bool {
        // Return false while downloading so fast-start MP4 (`ftyp` + `moov` + `mdat`)
        // starts playback immediately without scanning past `mdat`, then unlock full
        // random seeking dynamically once the stream finishes.
        self.shared
            .0
            .lock()
            .map(|s| s.finished && s.total_len.is_some())
            .unwrap_or(false)
    }

    fn byte_len(&self) -> Option<u64> {
        self.shared.0.lock().ok().and_then(|s| s.total_len)
    }
}

pub struct LocalMediaSource {
    file: File,
    len: u64,
}

impl LocalMediaSource {
    pub fn open(path: &Path) -> io::Result<Self> {
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        Ok(Self { file, len })
    }
}

impl Read for LocalMediaSource {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.file.read(buf)
    }
}

impl Seek for LocalMediaSource {
    fn seek(&mut self, style: SeekFrom) -> io::Result<u64> {
        self.file.seek(style)
    }
}

impl MediaSource for LocalMediaSource {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        Some(self.len)
    }
}

pub struct SymphoniaSource {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn SymphoniaCodecDecoder>,
    track_id: u32,
    spec: SignalSpec,
    buffer: SampleBuffer<f32>,
    sample_offset: usize,
    total_duration: Option<Duration>,
    eof: bool,
}

impl SymphoniaSource {
    pub fn open(source: Box<dyn MediaSource>, ext_hint: Option<&str>) -> Result<Self, String> {
        let mss = MediaSourceStream::new(source, Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = ext_hint.map(str::trim).filter(|s| !s.is_empty()) {
            hint.with_extension(ext);
        }

        let format_opts = FormatOptions {
            enable_gapless: true,
            ..Default::default()
        };
        let probed = symphonia::default::get_probe()
            .format(&hint, mss, &format_opts, &MetadataOptions::default())
            .map_err(|err| {
                log_audio_detail("probe", &err);
                "Không thể phát bài hát này.".to_string()
            })?;

        let mut format = probed.format;
        let selected_track = format
            .default_track()
            .filter(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .or_else(|| {
                format
                    .tracks()
                    .iter()
                    .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            })
            .ok_or_else(|| "Không thể phát bài hát này.".to_string())?;

        let track_id = selected_track.id;
        let codec_params = selected_track.codec_params.clone();
        let total_duration = codec_params
            .time_base
            .zip(codec_params.n_frames)
            .map(|(tb, frames)| {
                let time = tb.calc_time(frames);
                let secs = (time.seconds as f64 + time.frac).max(0.0);
                Duration::from_secs_f64(secs)
            });

        let mut decoder = symphonia::default::get_codecs()
            .make(&codec_params, &DecoderOptions::default())
            .map_err(|err| {
                log_audio_detail("decoder_make", &err);
                "Không thể phát bài hát này.".to_string()
            })?;

        let mut decode_errors = 0usize;
        let (spec, buffer) = loop {
            let packet = match format.next_packet() {
                Ok(pkt) => pkt,
                Err(SymphoniaError::IoError(err))
                    if err.kind() == io::ErrorKind::UnexpectedEof =>
                {
                    return Err("Không thể phát bài hát này.".to_string());
                }
                Err(SymphoniaError::ResetRequired) => {
                    decoder.reset();
                    continue;
                }
                Err(err) => {
                    log_audio_detail("next_packet", &err);
                    return Err("Không thể phát bài hát này.".to_string());
                }
            };

            if packet.track_id() != track_id {
                continue;
            }

            match decoder.decode(&packet) {
                Ok(decoded) => {
                    if decoded.frames() == 0 {
                        continue;
                    }
                    let spec = *decoded.spec();
                    let buf = copy_interleaved_f32(decoded, &spec);
                    break (spec, buf);
                }
                Err(SymphoniaError::DecodeError(err)) => {
                    decode_errors += 1;
                    if decode_errors > MAX_DECODE_RETRIES {
                        log_audio_detail("decode_retry_exhausted", &err);
                        return Err("Không thể phát bài hát này.".to_string());
                    }
                }
                Err(SymphoniaError::ResetRequired) => {
                    decoder.reset();
                }
                Err(err) => {
                    log_audio_detail("decode", &err);
                    return Err("Không thể phát bài hát này.".to_string());
                }
            }
        };

        Ok(Self {
            format,
            decoder,
            track_id,
            spec,
            buffer,
            sample_offset: 0,
            total_duration,
            eof: false,
        })
    }

    fn decode_next_packet(&mut self) -> bool {
        if self.eof {
            return false;
        }
        let mut decode_errors = 0usize;
        loop {
            let packet = match self.format.next_packet() {
                Ok(pkt) => pkt,
                Err(SymphoniaError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(_) => {
                    self.eof = true;
                    return false;
                }
            };

            if packet.track_id() != self.track_id {
                continue;
            }

            match self.decoder.decode(&packet) {
                Ok(decoded) => {
                    if decoded.frames() == 0 {
                        continue;
                    }
                    let spec = *decoded.spec();
                    self.spec = spec;
                    self.buffer = copy_interleaved_f32(decoded, &spec);
                    self.sample_offset = 0;
                    return true;
                }
                Err(SymphoniaError::DecodeError(_)) => {
                    decode_errors += 1;
                    if decode_errors > MAX_DECODE_RETRIES {
                        self.eof = true;
                        return false;
                    }
                }
                Err(SymphoniaError::ResetRequired) => {
                    self.decoder.reset();
                }
                Err(_) => {
                    self.eof = true;
                    return false;
                }
            }
        }
    }
}

fn copy_interleaved_f32(decoded: AudioBufferRef<'_>, spec: &SignalSpec) -> SampleBuffer<f32> {
    let capacity = decoded.capacity() as u64;
    let mut buf = SampleBuffer::<f32>::new(capacity, *spec);
    buf.copy_interleaved_ref(decoded);
    buf
}

impl Iterator for SymphoniaSource {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        while self.sample_offset >= self.buffer.len() {
            if !self.decode_next_packet() {
                return None;
            }
        }
        let sample = *self.buffer.samples().get(self.sample_offset)?;
        self.sample_offset += 1;
        Some(sample)
    }
}

impl Source for SymphoniaSource {
    #[inline]
    fn current_frame_len(&self) -> Option<usize> {
        Some(self.buffer.len().saturating_sub(self.sample_offset))
    }

    #[inline]
    fn channels(&self) -> u16 {
        self.spec.channels.count().max(1) as u16
    }

    #[inline]
    fn sample_rate(&self) -> u32 {
        self.spec.rate.max(1)
    }

    #[inline]
    fn total_duration(&self) -> Option<Duration> {
        self.total_duration
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        let clamped_pos = match self.total_duration {
            Some(dur) if pos >= dur => dur.saturating_sub(Duration::from_millis(50)),
            _ => pos,
        };
        self.format
            .seek(
                SeekMode::Coarse,
                SeekTo::Time {
                    time: clamped_pos.as_secs_f64().into(),
                    track_id: Some(self.track_id),
                },
            )
            .map_err(|_| SeekError::NotSupported {
                underlying_source: "SymphoniaSource",
            })?;
        self.decoder.reset();
        self.buffer.clear();
        self.sample_offset = 0;
        self.eof = false;
        Ok(())
    }
}

fn extension_for_mime(mime: Option<&str>) -> Option<&'static str> {
    let lower = mime?
        .split(';')
        .next()?
        .trim()
        .to_ascii_lowercase();
    match lower.as_str() {
        "audio/mpeg" | "audio/mp3" => Some("mp3"),
        "audio/flac" | "audio/x-flac" => Some("flac"),
        "audio/wav" | "audio/x-wav" | "audio/wave" => Some("wav"),
        "audio/ogg" => Some("ogg"),
        "audio/webm" => Some("webm"),
        "audio/mp4" | "audio/x-m4a" | "audio/aac" | "video/mp4" => Some("m4a"),
        _ => None,
    }
}

fn stream_temp_dir() -> PathBuf {
    std::env::temp_dir().join("musound-stream")
}

fn cleanup_stale_temp_dir() {
    let dir = stream_temp_dir();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() {
                let _ = fs::remove_file(path);
            }
        }
    }
}

fn panic_payload_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        log_audio_detail("panic", s);
    } else if let Some(s) = payload.downcast_ref::<String>() {
        log_audio_detail("panic", s);
    } else {
        log_audio_detail("panic", &"unknown payload");
    }
    "Không thể phát bài hát này.".to_string()
}

#[derive(Clone)]
pub struct AudioEngine {
    tx: Sender<AudioCommand>,
    cancel_flag: Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>>,
}

impl AudioEngine {
    pub fn spawn(
        rt_handle: tokio::runtime::Handle,
        initial_volume: f32,
        on_event: Arc<dyn Fn(AudioEvent) + Send + Sync>,
    ) -> Self {
        cleanup_stale_temp_dir();
        let (tx, rx) = mpsc::channel::<AudioCommand>();
        let cancel_flag: Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>> =
            Arc::new(Mutex::new(None));
        let cancel_for_worker = Arc::clone(&cancel_flag);

        thread::Builder::new()
            .name("musound-audio".to_string())
            .spawn(move || {
                audio_worker_loop(rx, rt_handle, initial_volume, on_event, cancel_for_worker);
            })
            .expect("Failed to spawn audio worker thread");

        Self { tx, cancel_flag }
    }

    fn cancel_active_download(&self) {
        if let Ok(mut guard) = self.cancel_flag.lock() {
            if let Some(shared) = guard.take() {
                let (lock, cvar) = &*shared;
                if let Ok(mut state) = lock.lock() {
                    state.cancelled = true;
                    cvar.notify_all();
                }
            }
        }
    }

    pub fn play_local(&self, seq: u64, path: String, duration_hint: u64) {
        self.cancel_active_download();
        let _ = self.tx.send(AudioCommand::PlayLocal {
            seq,
            path,
            duration_hint,
        });
    }

    pub fn play_stream(
        &self,
        seq: u64,
        url: String,
        auth_token: Option<String>,
        duration_hint: u64,
        mime_hint: Option<String>,
        youtube_source_id: Option<String>,
        prefer_direct_youtube: bool,
    ) {
        self.cancel_active_download();
        let _ = self.tx.send(AudioCommand::PlayStream {
            seq,
            url,
            auth_token,
            duration_hint,
            mime_hint,
            youtube_source_id,
            prefer_direct_youtube,
        });
    }

    pub fn pause(&self) {
        let _ = self.tx.send(AudioCommand::Pause);
    }

    pub fn resume(&self) {
        let _ = self.tx.send(AudioCommand::Resume);
    }

    pub fn stop(&self) {
        self.cancel_active_download();
        let _ = self.tx.send(AudioCommand::Stop);
    }

    pub fn seek(&self, secs: f64) {
        let _ = self.tx.send(AudioCommand::Seek(secs.max(0.0)));
    }

    pub fn set_volume(&self, volume: f32) {
        let _ = self.tx.send(AudioCommand::SetVolume(volume.clamp(0.0, 1.0)));
    }

    pub fn shutdown(&self) {
        self.cancel_active_download();
        let _ = self.tx.send(AudioCommand::Shutdown);
    }
}

pub(crate) fn is_unsupported_direct_mime(mime: &str) -> bool {
    let lower = mime
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(lower.as_str(), "audio/webm" | "audio/opus" | "video/webm")
}

enum StreamOpenError {
    Cancelled,
    NeedsM4aFallback(String),
    Fatal(String),
}

fn spawn_stream_downloader(
    rt_handle: &tokio::runtime::Handle,
    http_client: reqwest::Client,
    file_tag: String,
    url: String,
    auth_token: Option<String>,
    mime_hint: Option<String>,
    user_agent: &'static str,
) -> Result<(PathBuf, Arc<(Mutex<TempStreamState>, Condvar)>, Arc<TempFileGuard>), String> {
    let dir = stream_temp_dir();
    fs::create_dir_all(&dir).map_err(|err| {
        log_audio_detail("create_temp_dir", &err);
        "Không thể phát bài hát này lúc này.".to_string()
    })?;
    let ext = extension_for_mime(mime_hint.as_deref()).unwrap_or("m4a");
    let temp_path = dir.join(format!("track-{file_tag}.{ext}"));
    let mut writer = File::create(&temp_path).map_err(|err| {
        log_audio_detail("create_temp_file", &err);
        "Không thể phát bài hát này lúc này.".to_string()
    })?;

    let shared = Arc::new((Mutex::new(TempStreamState::default()), Condvar::new()));
    let guard = Arc::new(TempFileGuard {
        path: temp_path.clone(),
    });
    let shared_for_task = Arc::clone(&shared);
    let guard_for_task = Arc::clone(&guard);

    rt_handle.spawn(async move {
        let _keep_alive = guard_for_task;
        let mut req = http_client
            .get(&url)
            .header(reqwest::header::USER_AGENT, user_agent);
        if let Some(token) = auth_token.filter(|t| !t.trim().is_empty()) {
            req = req.bearer_auth(token);
        }

        let response = match req.send().await {
            Ok(r) => r,
            Err(err) => {
                log_audio_detail("stream_request", &err);
                set_stream_error(
                    &shared_for_task,
                    "Không thể kết nối để phát bài hát. Vui lòng kiểm tra mạng.".to_string(),
                );
                return;
            }
        };

        if !response.status().is_success() {
            let code = response.status().as_u16();
            log_audio_detail("stream_http_status", &code);
            let msg = if code == 401 {
                "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.".to_string()
            } else {
                "Không thể phát bài hát này lúc này.".to_string()
            };
            let (lock, cvar) = &*shared_for_task;
            if let Ok(mut state) = lock.lock() {
                state.http_status = Some(code);
                state.error = Some(msg);
                state.finished = true;
                cvar.notify_all();
            }
            return;
        }

        let content_len = response.content_length();
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(ToString::to_string);
        {
            let (lock, cvar) = &*shared_for_task;
            if let Ok(mut state) = lock.lock() {
                if state.cancelled {
                    return;
                }
                state.total_len = content_len;
                state.content_type = content_type;
                cvar.notify_all();
            }
        }

        let mut stream = response.bytes_stream();
        let mut total_written = 0u64;

        while let Some(chunk_res) = stream.next().await {
            let chunk = match chunk_res {
                Ok(c) => c,
                Err(err) => {
                    log_audio_detail("stream_chunk", &err);
                    set_stream_error(
                        &shared_for_task,
                        "Kết nối bị gián đoạn khi phát bài hát.".to_string(),
                    );
                    return;
                }
            };

            let is_cancelled = shared_for_task
                .0
                .lock()
                .map(|s| s.cancelled)
                .unwrap_or(true);
            if is_cancelled {
                return;
            }

            if let Err(err) = writer.write_all(&chunk) {
                log_audio_detail("stream_write", &err);
                set_stream_error(
                    &shared_for_task,
                    "Không thể phát bài hát này lúc này.".to_string(),
                );
                return;
            }
            let _ = writer.flush();
            total_written = total_written.saturating_add(chunk.len() as u64);

            let (lock, cvar) = &*shared_for_task;
            if let Ok(mut state) = lock.lock() {
                state.downloaded = total_written;
                cvar.notify_all();
            }
        }

        let (lock, cvar) = &*shared_for_task;
        if let Ok(mut state) = lock.lock() {
            state.downloaded = total_written;
            if state.total_len.is_none() {
                state.total_len = Some(total_written);
            }
            state.finished = true;
            cvar.notify_all();
        }
    });

    Ok((temp_path, shared, guard))
}

fn set_stream_error(shared: &Arc<(Mutex<TempStreamState>, Condvar)>, message: String) {
    let (lock, cvar) = &**shared;
    if let Ok(mut state) = lock.lock() {
        state.error = Some(message);
        state.finished = true;
        cvar.notify_all();
    }
}

fn cancel_shared_download(
    active_download: &Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>>,
) {
    if let Ok(mut guard) = active_download.lock() {
        if let Some(shared) = guard.take() {
            if let Ok(mut st) = shared.0.lock() {
                st.cancelled = true;
                shared.1.notify_all();
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn open_remote_stream_with_ua(
    rt_handle: &tokio::runtime::Handle,
    http_client: &reqwest::Client,
    file_tag: String,
    url: &str,
    auth_token: Option<&str>,
    mime_hint: Option<&str>,
    user_agent: &'static str,
    allow_m4a_fallback: bool,
    active_download: &Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>>,
) -> Result<SymphoniaSource, StreamOpenError> {
    let (temp_path, shared, guard) = spawn_stream_downloader(
        rt_handle,
        http_client.clone(),
        file_tag,
        url.to_string(),
        auth_token.map(ToString::to_string),
        mime_hint.map(ToString::to_string),
        user_agent,
    )
    .map_err(StreamOpenError::Fatal)?;

    if let Ok(mut slot) = active_download.lock() {
        *slot = Some(Arc::clone(&shared));
    }

    if let Err(err) = SeekableTempStream::wait_for_prebuffer(&shared, PREBUFFER_BYTES) {
        if err == "CANCELLED" {
            return Err(StreamOpenError::Cancelled);
        }
        let http_status = shared.0.lock().ok().and_then(|s| s.http_status);
        if allow_m4a_fallback && !matches!(http_status, Some(401 | 403 | 404)) {
            cancel_shared_download(active_download);
            return Err(StreamOpenError::NeedsM4aFallback(err));
        }
        return Err(StreamOpenError::Fatal(err));
    }

    let (cancelled, response_mime) = shared
        .0
        .lock()
        .map(|s| (s.cancelled, s.content_type.clone()))
        .unwrap_or((true, None));
    if cancelled {
        return Err(StreamOpenError::Cancelled);
    }

    if allow_m4a_fallback {
        if let Some(mime) = response_mime.as_deref() {
            if is_unsupported_direct_mime(mime) {
                cancel_shared_download(active_download);
                return Err(StreamOpenError::NeedsM4aFallback(
                    "Không thể phát định dạng này trực tiếp.".to_string(),
                ));
            }
        }
    }

    let ext_hint = extension_for_mime(response_mime.as_deref())
        .or_else(|| extension_for_mime(mime_hint));

    let try_open = || {
        catch_unwind(AssertUnwindSafe(|| {
            let stream = SeekableTempStream::open_with_state(
                temp_path.clone(),
                Arc::clone(&shared),
                Arc::clone(&guard),
            )
            .map_err(|err| {
                log_audio_detail("open_temp_stream", &err);
                "Không thể phát bài hát này lúc này.".to_string()
            })?;
            SymphoniaSource::open(Box::new(stream), ext_hint)
        }))
    };

    let mut open_result = try_open();

    // Non-fast-start MP4 (`moov` placed after `mdat`) cannot be probed while
    // `is_seekable()` is false; wait until download finishes and retry once.
    let first_failed_non_cancelled = matches!(open_result, Ok(Err(_)) | Err(_))
        && !shared.0.lock().map(|s| s.cancelled).unwrap_or(true);
    let already_finished = shared.0.lock().map(|s| s.finished).unwrap_or(true);
    if first_failed_non_cancelled && !already_finished {
        match SeekableTempStream::wait_until_finished(&shared) {
            Ok(()) => {
                open_result = try_open();
            }
            Err(err) if err == "CANCELLED" => {
                return Err(StreamOpenError::Cancelled);
            }
            Err(err) => {
                let http_status = shared.0.lock().ok().and_then(|s| s.http_status);
                if allow_m4a_fallback && !matches!(http_status, Some(401 | 403 | 404)) {
                    cancel_shared_download(active_download);
                    return Err(StreamOpenError::NeedsM4aFallback(err));
                }
                return Err(StreamOpenError::Fatal(err));
            }
        }
    }

    match open_result {
        Ok(Ok(d)) => {
            if shared.0.lock().map(|s| s.cancelled).unwrap_or(true) {
                Err(StreamOpenError::Cancelled)
            } else {
                Ok(d)
            }
        }
        Ok(Err(msg)) => {
            if shared.0.lock().map(|s| s.cancelled).unwrap_or(false) {
                Err(StreamOpenError::Cancelled)
            } else if allow_m4a_fallback {
                cancel_shared_download(active_download);
                Err(StreamOpenError::NeedsM4aFallback(msg))
            } else {
                Err(StreamOpenError::Fatal(msg))
            }
        }
        Err(payload) => {
            let msg = panic_payload_message(payload);
            if shared.0.lock().map(|s| s.cancelled).unwrap_or(false) {
                Err(StreamOpenError::Cancelled)
            } else if allow_m4a_fallback {
                cancel_shared_download(active_download);
                Err(StreamOpenError::NeedsM4aFallback(msg))
            } else {
                Err(StreamOpenError::Fatal(msg))
            }
        }
    }
}

fn audio_worker_loop(
    rx: Receiver<AudioCommand>,
    rt_handle: tokio::runtime::Handle,
    initial_volume: f32,
    on_event: Arc<dyn Fn(AudioEvent) + Send + Sync>,
    active_download: Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>>,
) {
    let http_client = reqwest::Client::builder()
        .pool_max_idle_per_host(4)
        .connect_timeout(Duration::from_secs(12))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let mut output_stream: Option<OutputStream> = None;
    let mut stream_handle: Option<rodio::OutputStreamHandle> = None;
    let mut sink: Option<Sink> = None;
    let mut volume = initial_volume.clamp(0.0, 1.0);
    let mut active_seq: Option<u64> = None;
    let mut active_duration: f64 = 0.0;
    let mut is_playing = false;
    let mut last_progress = Instant::now();

    let ensure_output = |os: &mut Option<OutputStream>,
                         sh: &mut Option<rodio::OutputStreamHandle>|
     -> Result<rodio::OutputStreamHandle, String> {
        if let Some(handle) = sh.as_ref() {
            return Ok(handle.clone());
        }
        let (stream, handle) = OutputStream::try_default().map_err(|err| {
            log_audio_detail("output_stream", &err);
            "Không thể mở thiết bị phát âm thanh.".to_string()
        })?;
        *os = Some(stream);
        *sh = Some(handle.clone());
        Ok(handle)
    };

    let stop_sink = |s: &mut Option<Sink>,
                     active_dl: &Arc<Mutex<Option<Arc<(Mutex<TempStreamState>, Condvar)>>>>| {
        if let Ok(mut guard) = active_dl.lock() {
            if let Some(shared) = guard.take() {
                if let Ok(mut st) = shared.0.lock() {
                    st.cancelled = true;
                    shared.1.notify_all();
                }
            }
        }
        if let Some(old) = s.take() {
            old.stop();
        }
    };

    loop {
        let cmd = if is_playing {
            match rx.recv_timeout(PROGRESS_INTERVAL) {
                Ok(c) => Some(c),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => break,
            }
        } else {
            match rx.recv() {
                Ok(c) => Some(c),
                Err(_) => break,
            }
        };

        if let Some(command) = cmd {
            match command {
                AudioCommand::PlayLocal {
                    seq,
                    path,
                    duration_hint,
                } => {
                    stop_sink(&mut sink, &active_download);
                    active_seq = Some(seq);
                    is_playing = false;
                    on_event(AudioEvent::Buffering { seq });

                    let open_result = catch_unwind(AssertUnwindSafe(|| {
                        let p = Path::new(&path);
                        let ext_hint = p.extension().and_then(|e| e.to_str());
                        let source = LocalMediaSource::open(p).map_err(|err| {
                            log_audio_detail("local_open", &err);
                            "Không thể mở bài hát này trên máy.".to_string()
                        })?;
                        SymphoniaSource::open(Box::new(source), ext_hint)
                    }));

                    let decoder = match open_result {
                        Ok(Ok(d)) => d,
                        Ok(Err(msg)) => {
                            on_event(AudioEvent::Error { seq, message: msg });
                            active_seq = None;
                            continue;
                        }
                        Err(payload) => {
                            on_event(AudioEvent::Error {
                                seq,
                                message: panic_payload_message(payload),
                            });
                            active_seq = None;
                            continue;
                        }
                    };

                    let decoded_dur = decoder
                        .total_duration()
                        .map(|d| d.as_secs_f64())
                        .unwrap_or(0.0);
                    active_duration = if decoded_dur > 0.0 {
                        decoded_dur
                    } else {
                        duration_hint as f64
                    };

                    let play_res = catch_unwind(AssertUnwindSafe(|| {
                        ensure_output(&mut output_stream, &mut stream_handle).and_then(|h| {
                            let new_sink = Sink::try_new(&h).map_err(|e| {
                                log_audio_detail("sink_new", &e);
                                "Không thể mở thiết bị phát âm thanh.".to_string()
                            })?;
                            new_sink.set_volume(volume);
                            new_sink.append(decoder);
                            new_sink.play();
                            Ok(new_sink)
                        })
                    }));

                    match play_res {
                        Ok(Ok(new_sink)) => {
                            sink = Some(new_sink);
                            is_playing = true;
                            last_progress = Instant::now();
                            on_event(AudioEvent::Started {
                                seq,
                                duration_sec: active_duration,
                            });
                        }
                        Ok(Err(msg)) => {
                            on_event(AudioEvent::Error { seq, message: msg });
                            active_seq = None;
                        }
                        Err(payload) => {
                            on_event(AudioEvent::Error {
                                seq,
                                message: panic_payload_message(payload),
                            });
                            active_seq = None;
                        }
                    }
                }
                AudioCommand::PlayStream {
                    seq,
                    url,
                    auth_token,
                    duration_hint,
                    mime_hint,
                    youtube_source_id,
                    prefer_direct_youtube,
                } => {
                    stop_sink(&mut sink, &active_download);
                    active_seq = Some(seq);
                    is_playing = false;
                    on_event(AudioEvent::Buffering { seq });

                    let try_direct_youtube = |vid: &str, tag: String| -> Result<SymphoniaSource, StreamOpenError> {
                        let resolved = match rt_handle
                            .block_on(crate::youtube_direct::resolve_direct_audio(&http_client, vid))
                        {
                            Ok(info) => info,
                            Err(err) => {
                                log_audio_detail("youtube_direct_resolve", &err);
                                return Err(StreamOpenError::Fatal(
                                    "Không thể phát bài hát này lúc này.".to_string(),
                                ));
                            }
                        };
                        match open_remote_stream_with_ua(
                            &rt_handle,
                            &http_client,
                            tag,
                            &resolved.url,
                            None,
                            Some(&resolved.mime_type),
                            resolved.user_agent,
                            false,
                            &active_download,
                        ) {
                            Ok(d) => Ok(d),
                            Err(StreamOpenError::Cancelled) => Err(StreamOpenError::Cancelled),
                            Err(err) => {
                                crate::youtube_direct::invalidate_cached_direct_audio(vid);
                                Err(err)
                            }
                        }
                    };

                    let try_server_stream = || -> Result<SymphoniaSource, StreamOpenError> {
                        let first_attempt = open_remote_stream_with_ua(
                            &rt_handle,
                            &http_client,
                            seq.to_string(),
                            &url,
                            auth_token.as_deref(),
                            mime_hint.as_deref(),
                            STREAM_USER_AGENT,
                            true,
                            &active_download,
                        );
                        match first_attempt {
                            Ok(d) => Ok(d),
                            Err(StreamOpenError::Cancelled) => Err(StreamOpenError::Cancelled),
                            Err(StreamOpenError::NeedsM4aFallback(_)) => open_remote_stream_with_ua(
                                &rt_handle,
                                &http_client,
                                format!("{seq}-fb"),
                                &url,
                                auth_token.as_deref(),
                                Some("audio/mp4"),
                                FALLBACK_M4A_USER_AGENT,
                                false,
                                &active_download,
                            ),
                            Err(err) => Err(err),
                        }
                    };

                    let opened = if prefer_direct_youtube {
                        if let Some(vid) = youtube_source_id.as_deref() {
                            match try_direct_youtube(vid, format!("{seq}-yt")) {
                                Ok(d) => Ok(d),
                                Err(StreamOpenError::Cancelled) => Err(StreamOpenError::Cancelled),
                                Err(_) => try_server_stream(),
                            }
                        } else {
                            try_server_stream()
                        }
                    } else {
                        match try_server_stream() {
                            Ok(d) => Ok(d),
                            Err(StreamOpenError::Cancelled) => Err(StreamOpenError::Cancelled),
                            Err(err) => {
                                let is_auth_error = match &err {
                                    StreamOpenError::NeedsM4aFallback(m)
                                    | StreamOpenError::Fatal(m) => m.contains("Phiên đăng nhập"),
                                    StreamOpenError::Cancelled => false,
                                };
                                if !is_auth_error {
                                    if let Some(vid) = youtube_source_id.as_deref() {
                                        try_direct_youtube(vid, format!("{seq}-yt-fb"))
                                    } else {
                                        Err(err)
                                    }
                                } else {
                                    Err(err)
                                }
                            }
                        }
                    };

                    let decoder = match opened {
                        Ok(d) => d,
                        Err(StreamOpenError::Cancelled) => continue,
                        Err(StreamOpenError::NeedsM4aFallback(msg))
                        | Err(StreamOpenError::Fatal(msg)) => {
                            on_event(AudioEvent::Error { seq, message: msg });
                            active_seq = None;
                            continue;
                        }
                    };

                    let decoded_dur = decoder
                        .total_duration()
                        .map(|d| d.as_secs_f64())
                        .unwrap_or(0.0);
                    active_duration = if decoded_dur > 0.0 {
                        decoded_dur
                    } else {
                        duration_hint as f64
                    };

                    let play_res = catch_unwind(AssertUnwindSafe(|| {
                        ensure_output(&mut output_stream, &mut stream_handle).and_then(|h| {
                            let new_sink = Sink::try_new(&h).map_err(|e| {
                                log_audio_detail("sink_new", &e);
                                "Không thể mở thiết bị phát âm thanh.".to_string()
                            })?;
                            new_sink.set_volume(volume);
                            new_sink.append(decoder);
                            new_sink.play();
                            Ok(new_sink)
                        })
                    }));

                    match play_res {
                        Ok(Ok(new_sink)) => {
                            sink = Some(new_sink);
                            is_playing = true;
                            last_progress = Instant::now();
                            on_event(AudioEvent::Started {
                                seq,
                                duration_sec: active_duration,
                            });
                        }
                        Ok(Err(msg)) => {
                            on_event(AudioEvent::Error { seq, message: msg });
                            active_seq = None;
                        }
                        Err(payload) => {
                            on_event(AudioEvent::Error {
                                seq,
                                message: panic_payload_message(payload),
                            });
                            active_seq = None;
                        }
                    }
                }
                AudioCommand::Pause => {
                    if let Some(s) = sink.as_ref() {
                        s.pause();
                        is_playing = false;
                        if let Some(seq) = active_seq {
                            on_event(AudioEvent::Paused { seq });
                        }
                    }
                }
                AudioCommand::Resume => {
                    if let Some(s) = sink.as_ref() {
                        s.play();
                        is_playing = true;
                        last_progress = Instant::now();
                        if let Some(seq) = active_seq {
                            on_event(AudioEvent::Resumed { seq });
                        }
                    }
                }
                AudioCommand::Stop => {
                    stop_sink(&mut sink, &active_download);
                    is_playing = false;
                    active_seq = None;
                    active_duration = 0.0;
                }
                AudioCommand::Seek(target_sec) => {
                    if let Some(s) = sink.as_ref() {
                        let clamped = if active_duration > 0.0 {
                            target_sec.clamp(0.0, active_duration)
                        } else {
                            target_sec.max(0.0)
                        };
                        let _ = s.try_seek(Duration::from_secs_f64(clamped));
                        if let Some(seq) = active_seq {
                            on_event(AudioEvent::Progress {
                                seq,
                                elapsed_sec: s.get_pos().as_secs_f64(),
                                duration_sec: active_duration,
                            });
                        }
                    }
                }
                AudioCommand::SetVolume(next_vol) => {
                    volume = next_vol.clamp(0.0, 1.0);
                    if let Some(s) = sink.as_ref() {
                        s.set_volume(volume);
                    }
                }
                AudioCommand::Shutdown => {
                    stop_sink(&mut sink, &active_download);
                    break;
                }
            }
        }

        if is_playing {
            if let (Some(s), Some(seq)) = (sink.as_ref(), active_seq) {
                if s.empty() {
                    is_playing = false;
                    active_seq = None;
                    sink = None;
                    on_event(AudioEvent::Ended { seq });
                } else if last_progress.elapsed() >= PROGRESS_INTERVAL {
                    last_progress = Instant::now();
                    on_event(AudioEvent::Progress {
                        seq,
                        elapsed_sec: s.get_pos().as_secs_f64(),
                        duration_sec: active_duration,
                    });
                }
            }
        }
    }

    cleanup_stale_temp_dir();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_path(label: &str, ext: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        std::env::temp_dir().join(format!("musound-stream-test-{label}-{nanos}.{ext}"))
    }

    fn synth_pcm_wav_bytes(sample_rate: u32, samples: &[i16]) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let file_len = 36 + data_len;
        let mut out = Vec::with_capacity((file_len + 8) as usize);
        out.extend_from_slice(b"RIFF");
        out.extend_from_slice(&file_len.to_le_bytes());
        out.extend_from_slice(b"WAVE");
        out.extend_from_slice(b"fmt ");
        out.extend_from_slice(&16u32.to_le_bytes());
        out.extend_from_slice(&1u16.to_le_bytes()); // PCM
        out.extend_from_slice(&1u16.to_le_bytes()); // mono
        out.extend_from_slice(&sample_rate.to_le_bytes());
        out.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        out.extend_from_slice(&2u16.to_le_bytes());
        out.extend_from_slice(&16u16.to_le_bytes());
        out.extend_from_slice(b"data");
        out.extend_from_slice(&data_len.to_le_bytes());
        for s in samples {
            out.extend_from_slice(&s.to_le_bytes());
        }
        out
    }

    #[test]
    fn seekable_temp_stream_waits_reads_and_seeks_across_chunks() {
        let path = make_temp_path("chunks", "bin");
        let mut writer = File::create(&path).unwrap();
        let shared = Arc::new((Mutex::new(TempStreamState::default()), Condvar::new()));
        let guard = Arc::new(TempFileGuard { path: path.clone() });

        let shared_writer = Arc::clone(&shared);
        let producer = thread::spawn(move || {
            writer.write_all(b"hello ").unwrap();
            writer.flush().unwrap();
            {
                let (lock, cvar) = &*shared_writer;
                let mut st = lock.lock().unwrap();
                st.downloaded = 6;
                cvar.notify_all();
            }
            thread::sleep(Duration::from_millis(25));
            writer.write_all(b"world!").unwrap();
            writer.flush().unwrap();
            {
                let (lock, cvar) = &*shared_writer;
                let mut st = lock.lock().unwrap();
                st.downloaded = 12;
                st.total_len = Some(12);
                st.finished = true;
                cvar.notify_all();
            }
        });

        let mut reader =
            SeekableTempStream::open_with_state(path.clone(), Arc::clone(&shared), guard).unwrap();
        let mut all = String::new();
        reader.read_to_string(&mut all).unwrap();
        assert_eq!(all, "hello world!");

        assert_eq!(reader.seek(SeekFrom::End(-6)).unwrap(), 6);
        let mut tail = [0u8; 6];
        reader.read_exact(&mut tail).unwrap();
        assert_eq!(&tail, b"world!");

        producer.join().unwrap();
        drop(reader);
        assert!(!path.exists());
    }

    #[test]
    fn seekable_temp_stream_returns_eof_immediately_at_total_len_while_downloading() {
        let path = make_temp_path("eof", "m4a");
        let mut writer = File::create(&path).unwrap();
        writer.write_all(b"abcd").unwrap();
        writer.flush().unwrap();
        drop(writer);

        let shared = Arc::new((
            Mutex::new(TempStreamState {
                downloaded: 4,
                total_len: Some(100),
                content_type: Some("audio/mp4".to_string()),
                http_status: None,
                finished: false,
                cancelled: false,
                error: None,
            }),
            Condvar::new(),
        ));
        let guard = Arc::new(TempFileGuard { path: path.clone() });
        let mut reader =
            SeekableTempStream::open_with_state(path, Arc::clone(&shared), guard).unwrap();

        assert!(!reader.is_seekable());
        assert_eq!(reader.byte_len(), Some(100));
        assert_eq!(reader.seek(SeekFrom::Start(100)).unwrap(), 100);
        let mut buf = [0u8; 16];
        // Must return Ok(0) immediately without deadlocking on Condvar
        assert_eq!(reader.read(&mut buf).unwrap(), 0);
        // Once download finishes with known total_len, seeking unlocks dynamically
        shared.0.lock().unwrap().finished = true;
        assert!(reader.is_seekable());
    }

    #[test]
    fn symphonia_source_decodes_wav_and_computes_accurate_duration() {
        let path = make_temp_path("tone", "wav");
        let samples: Vec<i16> = (0..4410)
            .map(|i| ((i as f32 * 440.0 * std::f32::consts::TAU / 44_100.0).sin() * 12_000.0) as i16)
            .collect();
        fs::write(&path, synth_pcm_wav_bytes(44_100, &samples)).unwrap();

        let source = LocalMediaSource::open(&path).unwrap();
        let mut decoded = SymphoniaSource::open(Box::new(source), Some("wav")).unwrap();
        assert_eq!(decoded.sample_rate(), 44_100);
        assert_eq!(decoded.channels(), 1);
        let dur = decoded.total_duration().unwrap().as_secs_f64();
        assert!((dur - 0.1).abs() < 0.02, "unexpected duration {dur}");

        let yielded: Vec<f32> = decoded.by_ref().take(512).collect();
        assert_eq!(yielded.len(), 512);
        assert!(yielded.iter().any(|&s| s.abs() > 0.01));

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn symphonia_source_decodes_real_m4a_temp_file_if_present() {
        let path = stream_temp_dir().join("track-1.m4a");
        if !path.is_file() {
            return;
        }
        let copy_path = make_temp_path("real-m4a-copy", "m4a");
        fs::copy(&path, &copy_path).unwrap();
        let len = fs::metadata(&copy_path).unwrap().len();
        let shared = Arc::new((
            Mutex::new(TempStreamState {
                downloaded: len,
                total_len: Some(3_535_634),
                content_type: Some("audio/mp4".to_string()),
                http_status: None,
                finished: false,
                cancelled: false,
                error: None,
            }),
            Condvar::new(),
        ));
        let guard = Arc::new(TempFileGuard { path: copy_path.clone() });
        let source = SeekableTempStream::open_with_state(copy_path, shared, guard).unwrap();
        let mut decoded = SymphoniaSource::open(Box::new(source), Some("m4a")).unwrap();
        assert!(decoded.sample_rate() > 0);
        assert!(decoded.channels() > 0);
        assert!(decoded.total_duration().is_some());
        let samples: Vec<f32> = decoded.by_ref().take(4096).collect();
        assert!(!samples.is_empty());
        assert!(samples.iter().any(|&s| s.abs() > 0.0001));
    }

    #[test]
    fn detects_unsupported_direct_stream_mimes() {
        assert!(is_unsupported_direct_mime("audio/webm"));
        assert!(is_unsupported_direct_mime("audio/webm; codecs=opus"));
        assert!(is_unsupported_direct_mime("audio/opus"));
        assert!(is_unsupported_direct_mime("video/webm"));
        assert!(!is_unsupported_direct_mime("audio/mp4"));
        assert!(!is_unsupported_direct_mime("audio/mpeg"));
        assert!(!is_unsupported_direct_mime("audio/flac"));
    }

    #[test]
    fn falls_back_to_apple_m4a_when_direct_stream_returns_503() {
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let samples: Vec<i16> = (0..4410)
            .map(|i| ((i as f32 * 440.0 * std::f32::consts::TAU / 44_100.0).sin() * 10_000.0) as i16)
            .collect();
        let wav_bytes = synth_pcm_wav_bytes(44_100, &samples);
        let wav_for_srv = wav_bytes.clone();

        let server = thread::spawn(move || {
            let mut uas = Vec::new();
            for i in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let ua = req
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("user-agent:"))
                    .unwrap_or("")
                    .to_string();
                uas.push(ua);
                if i == 0 {
                    let body = br#"{"code":"STREAM_UNAVAILABLE","message":"error"}"#;
                    let resp = format!(
                        "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                    stream.write_all(body).unwrap();
                } else {
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        wav_for_srv.len()
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                    stream.write_all(&wav_for_srv).unwrap();
                }
                stream.flush().unwrap();
            }
            uas
        });

        let rt = tokio::runtime::Runtime::new().unwrap();
        let client = reqwest::Client::new();
        let active = Arc::new(Mutex::new(None));
        let url = format!("http://{addr}/api/tracks/t1/stream");

        let first = open_remote_stream_with_ua(
            rt.handle(),
            &client,
            "test-503-1".to_string(),
            &url,
            None,
            None,
            STREAM_USER_AGENT,
            true,
            &active,
        );
        assert!(
            matches!(first, Err(StreamOpenError::NeedsM4aFallback(_))),
            "expected NeedsM4aFallback on 503"
        );

        let second = open_remote_stream_with_ua(
            rt.handle(),
            &client,
            "test-503-2".to_string(),
            &url,
            None,
            Some("audio/mp4"),
            FALLBACK_M4A_USER_AGENT,
            false,
            &active,
        );
        assert!(second.is_ok(), "expected Apple M4A fallback attempt to succeed");

        let uas = server.join().unwrap();
        assert!(uas[0].contains(STREAM_USER_AGENT) && !uas[0].contains("AppleWebKit"));
        assert!(uas[1].contains("AppleWebKit"));
    }

    #[test]
    fn does_not_fallback_on_401_unauthorized() {
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();

        let server = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            stream
                .write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .unwrap();
            stream.flush().unwrap();
        });

        let rt = tokio::runtime::Runtime::new().unwrap();
        let client = reqwest::Client::new();
        let active = Arc::new(Mutex::new(None));
        let url = format!("http://{addr}/api/tracks/t2/stream");

        let res = open_remote_stream_with_ua(
            rt.handle(),
            &client,
            "test-401".to_string(),
            &url,
            None,
            None,
            STREAM_USER_AGENT,
            true,
            &active,
        );
        server.join().unwrap();

        match res {
            Err(StreamOpenError::Fatal(msg)) => {
                assert!(msg.contains("Phiên đăng nhập"), "unexpected message: {msg}");
            }
            _ => panic!("expected Fatal 401 error without M4A fallback"),
        }
    }
}
