use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

const SHOW_CMD: &[u8] = b"SHOW\n";

pub struct SingleInstanceGuard {
    port_file: PathBuf,
    #[cfg(windows)]
    mutex_handle: isize,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.port_file);
        #[cfg(windows)]
        if self.mutex_handle != 0 {
            unsafe {
                CloseHandle(self.mutex_handle);
            }
        }
    }
}

#[cfg(windows)]
extern "system" {
    fn CreateMutexW(
        lp_mutex_attributes: *const std::ffi::c_void,
        b_initial_owner: i32,
        lp_name: *const u16,
    ) -> isize;
    fn GetLastError() -> u32;
    fn CloseHandle(h_object: isize) -> i32;
}

#[cfg(windows)]
const ERROR_ALREADY_EXISTS: u32 = 183;

fn port_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("instance.port")
}

fn notify_existing_instance(port_file: &Path) -> bool {
    let Ok(raw) = fs::read_to_string(port_file) else {
        return false;
    };
    let Ok(port) = raw.trim().parse::<u16>() else {
        return false;
    };
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    stream.write_all(SHOW_CMD).is_ok()
}

fn spawn_ipc_listener<F>(port_file: &Path, on_show: F) -> Result<(), std::io::Error>
where
    F: Fn() + Send + 'static,
{
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    if let Some(parent) = port_file.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(port_file, port.to_string())?;

    thread::Builder::new()
        .name("musound-ipc".to_string())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                let mut stream = stream;
                let _ = stream.set_read_timeout(Some(Duration::from_millis(500)));
                let mut buf = [0u8; 32];
                if let Ok(n) = stream.read(&mut buf) {
                    if buf[..n].starts_with(b"SHOW") {
                        on_show();
                    }
                }
            }
        })?;
    Ok(())
}

/// Acquires a single-instance lock. Returns `None` if another instance is already running
/// (after signaling it to restore its window from the system tray).
pub fn acquire<F>(data_dir: &Path, on_show: F) -> Option<SingleInstanceGuard>
where
    F: Fn() + Send + 'static,
{
    let port_file = port_file_path(data_dir);

    #[cfg(windows)]
    let mutex_handle = {
        let name: Vec<u16> = "Local\\MuSoundDesktopSingleton\0".encode_utf16().collect();
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        if handle != 0 && unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            let _ = notify_existing_instance(&port_file);
            unsafe {
                CloseHandle(handle);
            }
            return None;
        }
        handle
    };

    #[cfg(not(windows))]
    if notify_existing_instance(&port_file) {
        return None;
    }

    let _ = spawn_ipc_listener(&port_file, on_show);

    Some(SingleInstanceGuard {
        port_file,
        #[cfg(windows)]
        mutex_handle,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn ipc_listener_receives_show_signal() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("musound-ipc-{nanos}"));
        let port_file = port_file_path(&dir);
        let called = Arc::new(AtomicBool::new(false));
        let called_cb = Arc::clone(&called);

        spawn_ipc_listener(&port_file, move || {
            called_cb.store(true, Ordering::SeqCst);
        })
        .unwrap();

        assert!(notify_existing_instance(&port_file));
        thread::sleep(Duration::from_millis(50));
        assert!(called.load(Ordering::SeqCst));

        let _ = fs::remove_dir_all(&dir);
    }
}
