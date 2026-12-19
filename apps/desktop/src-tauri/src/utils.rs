use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

pub fn strip_windows_verbatim_prefix(raw: &str) -> String {
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.to_string()
    }
}

pub fn fnv1a_128_hex(input: &str) -> String {
    // 128-bit FNV-1a for stable deterministic IDs without pulling an extra hashing crate.
    const OFFSET_BASIS: u128 = 0x6c62272e07bb0142_62b821756295c58d;
    const PRIME: u128 = 0x0000000001000000_000000000000013b;
    let mut hash = OFFSET_BASIS;
    for byte in input.as_bytes() {
        hash ^= u128::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }
    format!("{hash:032x}")
}

pub fn now_iso_timestamp() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let secs_of_day = secs.rem_euclid(86_400);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant's civil-from-days algorithm
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

#[cfg(not(windows))]
pub fn atomic_replace_file(tmp_path: &Path, target_path: &Path) -> Result<(), String> {
    fs::rename(tmp_path, target_path)
        .map_err(|err| format!("Không thể thay thế tệp đích: {err}"))
}

#[cfg(windows)]
pub fn atomic_replace_file(tmp_path: &Path, target_path: &Path) -> Result<(), String> {
    if !target_path.exists() {
        return fs::rename(tmp_path, target_path)
            .map_err(|err| format!("Không thể thay thế tệp đích: {err}"));
    }

    let backup_name = match target_path.file_name().and_then(|name| name.to_str()) {
        Some(name) => format!("{name}.bak"),
        None => "file.bak".to_string(),
    };
    let backup_path = target_path.with_file_name(backup_name);
    if backup_path.exists() {
        let _ = fs::remove_file(&backup_path);
    }

    fs::rename(target_path, &backup_path)
        .map_err(|err| format!("Không thể sao lưu tệp đích trước khi ghi đè: {err}"))?;

    if let Err(err) = fs::rename(tmp_path, target_path) {
        let _ = fs::rename(&backup_path, target_path);
        return Err(format!("Không thể thay thế tệp đích: {err}"));
    }

    let _ = fs::remove_file(&backup_path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("musound-utils-{label}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn strips_windows_verbatim_prefixes() {
        assert_eq!(strip_windows_verbatim_prefix(r"\\?\C:\Music\a.mp3"), r"C:\Music\a.mp3");
        assert_eq!(
            strip_windows_verbatim_prefix(r"\\?\UNC\server\share\a.mp3"),
            r"\\server\share\a.mp3"
        );
        assert_eq!(strip_windows_verbatim_prefix("/home/user/a.mp3"), "/home/user/a.mp3");
    }

    #[test]
    fn produces_deterministic_32_hex_fnv1a_128_and_iso_timestamp() {
        let hash_a = fnv1a_128_hex("musound");
        assert_eq!(hash_a, fnv1a_128_hex("musound"));
        assert_eq!(hash_a.len(), 32);
        assert!(hash_a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(hash_a, fnv1a_128_hex("musound-2"));

        let ts = now_iso_timestamp();
        assert_eq!(ts.len(), 20);
        assert!(ts.ends_with('Z'));
        assert_eq!(&ts[4..5], "-");
        assert_eq!(&ts[7..8], "-");
        assert_eq!(&ts[10..11], "T");
        assert_eq!(&ts[13..14], ":");
        assert_eq!(&ts[16..17], ":");
    }

    #[test]
    fn atomic_replace_creates_overwrites_and_preserves_target_on_missing_tmp() {
        let root = make_temp_dir("replace");
        let target = root.join("index.json");
        let tmp = root.join("index.json.tmp");
        let bak = root.join("index.json.bak");

        // Create new target when none exists
        fs::write(&tmp, b"v1").unwrap();
        atomic_replace_file(&tmp, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"v1");
        assert!(!tmp.exists());
        assert!(!bak.exists());

        // Overwrite existing target cleanly without leaving temp/backup files
        fs::write(&tmp, b"v2-updated").unwrap();
        atomic_replace_file(&tmp, &target).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"v2-updated");
        assert!(!tmp.exists());
        assert!(!bak.exists());

        // When tmp is missing, existing target is preserved intact (rollback path)
        let err = atomic_replace_file(&root.join("missing.tmp"), &target);
        assert!(err.is_err());
        assert_eq!(fs::read(&target).unwrap(), b"v2-updated");
        assert!(!bak.exists());

        let _ = fs::remove_dir_all(&root);
    }
}
