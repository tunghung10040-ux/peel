use futures_util::StreamExt;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

const VERSION_URL: &str = "https://raw.githubusercontent.com/tunghung10040-ux/peel/main/version.json";
const FEEDBACK_URL: &str = "https://script.google.com/macros/s/AKfycbwmMsvektBirvHA92BqSWOo1JIjXlEXauT6l1vTVBHwtIvEnBY_3yz0BkDjb8g88-uE/exec";
const PREFIX: &str = "peel-update-";

static RESTART: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static READY: Mutex<Option<PathBuf>> = Mutex::new(None);
static TASK: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);

#[derive(serde::Serialize, serde::Deserialize)]
pub struct Release {
    version: String,
    is_critical: bool,
    download_url: String,
}

fn client(seconds: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(seconds))
        .user_agent("Peel")
        .build()
        .map_err(|e| e.to_string())
}

fn parts(v: &str) -> Vec<u32> {
    v.trim_start_matches('v').split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

fn remove_temp() {
    if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(PREFIX) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// force = người dùng tự bấm kiểm tra
#[tauri::command]
pub async fn check_update(app: AppHandle, force: bool) -> Result<Option<Release>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    let stamp = dir.join("last_update_check");
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs();
    let last: u64 = std::fs::read_to_string(&stamp).ok().and_then(|s| s.parse().ok()).unwrap_or(0);
    if !force && now.saturating_sub(last) < 72 * 3600 {
        return Ok(None);
    }
    // Mất mạng thì lỗi ở đây, mốc thời gian không bị ghi
    let text = client(20)?.get(VERSION_URL).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?
        .text().await.map_err(|e| e.to_string())?;
    let release: Release = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let newer = parts(&release.version) > parts(&app.package_info().version.to_string());
    // Bản bắt buộc thì lần mở sau vẫn kiểm tra lại
    if !(newer && release.is_critical) {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(&stamp, now.to_string());
    }
    if !newer {
        remove_temp();
    }
    Ok(newer.then_some(release))
}

async fn fetch(url: String, part: PathBuf, done: PathBuf) -> Result<(), String> {
    let response = client(1800)?.get(url).send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    let mut stream = response.bytes_stream();
    let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
    while let Some(chunk) = stream.next().await {
        file.write_all(&chunk.map_err(|e| e.to_string())?).await.map_err(|e| e.to_string())?;
    }
    file.flush().await.map_err(|e| e.to_string())?;
    drop(file);
    let mut head = [0u8; 2];
    std::io::Read::read_exact(&mut std::fs::File::open(&part).map_err(|e| e.to_string())?, &mut head).map_err(|e| e.to_string())?;
    if &head != b"MZ" {
        return Err("download_url is not an installer (.exe)".into());
    }
    std::fs::rename(&part, &done).map_err(|e| e.to_string())?;
    *READY.lock().map_err(|e| e.to_string())? = Some(done);
    Ok(())
}

/// Tải ngầm về %TEMP%. quit = tải xong thì đóng app để cài ngay
#[tauri::command]
pub async fn download_update(app: AppHandle, url: String, quit: bool) -> Result<(), String> {
    if !url.starts_with("https://github.com/") {
        return Err("download_url must be on https://github.com/".into());
    }
    let mut task = TASK.lock().map_err(|e| e.to_string())?;
    if let Some(old) = task.take() {
        old.abort();
    }
    *READY.lock().map_err(|e| e.to_string())? = None;
    remove_temp();
    let done = std::env::temp_dir().join(format!("{PREFIX}setup.exe"));
    let part = std::env::temp_dir().join(format!("{PREFIX}setup.part"));
    *task = Some(tauri::async_runtime::spawn(async move {
        match fetch(url, part, done).await {
            Ok(()) if quit => {
                RESTART.store(true, std::sync::atomic::Ordering::SeqCst);
                app.exit(0);
            }
            Ok(()) => {}
            Err(error) => {
                remove_temp();
                let _ = app.emit("peel-update-failed", error);
            }
        }
    }));
    Ok(())
}

pub fn on_exit() {
    if let Some(task) = TASK.lock().ok().and_then(|mut t| t.take()) {
        task.abort();
    }
    match READY.lock().ok().and_then(|mut r| r.take()) {
        // /S là cài im lặng của bộ cài NSIS
        Some(installer) => {
            let mut setup = std::process::Command::new(installer);
            setup.arg("/S");
            if RESTART.load(std::sync::atomic::Ordering::SeqCst) {
                setup.arg("/R");
            }
            let _ = setup.spawn();
        }
        None => remove_temp(),
    }
}

#[tauri::command]
pub async fn send_feedback(app: AppHandle, mut payload: serde_json::Value) -> Result<(), String> {
    payload["app_name"] = "Peel".into();
    payload["app_version"] = app.package_info().version.to_string().into();
    let body = serde_json::to_string(&payload).map_err(|e| e.to_string())?;
    drop(payload);
    client(90)?.post(FEEDBACK_URL).header("Content-Type", "application/json").body(body)
        .send().await.and_then(|r| r.error_for_status()).map_err(|e| e.to_string())?;
    Ok(())
}
