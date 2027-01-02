use std::fs;
use std::path::PathBuf;
use tauri::Manager;

#[cfg(windows)]
mod dpapi {
    use std::ffi::c_void;
    use std::ptr;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;

        fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }

    pub fn protect(data: &[u8]) -> Result<Vec<u8>, String> {
        let mut out = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let input = DataBlob {
            cb_data: data.len() as u32,
            pb_data: data.as_ptr() as *mut u8,
        };
        let ok = unsafe {
            CryptProtectData(
                &input,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 || out.pb_data.is_null() {
            return Err("No se pudo cifrar la bóveda local.".into());
        }
        let slice = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) };
        let res = slice.to_vec();
        unsafe {
            LocalFree(out.pb_data as *mut c_void);
        }
        Ok(res)
    }

    pub fn unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
        let mut out = DataBlob {
            cb_data: 0,
            pb_data: ptr::null_mut(),
        };
        let input = DataBlob {
            cb_data: data.len() as u32,
            pb_data: data.as_ptr() as *mut u8,
        };
        let ok = unsafe {
            CryptUnprotectData(
                &input,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut out,
            )
        };
        if ok == 0 || out.pb_data.is_null() {
            return Err("No se pudo descifrar la bóveda local.".into());
        }
        let slice = unsafe { std::slice::from_raw_parts(out.pb_data, out.cb_data as usize) };
        let res = slice.to_vec();
        unsafe {
            LocalFree(out.pb_data as *mut c_void);
        }
        Ok(res)
    }
}

fn vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("finca.vault"))
}

#[tauri::command]
fn load_vault(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = vault_path(&app)?;
    if !path.exists() {
        return Ok(None);
    }
    let encrypted = fs::read(&path).map_err(|e| e.to_string())?;
    if encrypted.is_empty() {
        return Ok(None);
    }
    #[cfg(windows)]
    let plain = dpapi::unprotect(&encrypted)?;
    #[cfg(not(windows))]
    let plain = encrypted;
    let text = String::from_utf8(plain).map_err(|e| e.to_string())?;
    Ok(Some(text))
}

#[tauri::command]
fn save_vault(app: tauri::AppHandle, data: String) -> Result<(), String> {
    let path = vault_path(&app)?;
    let tmp = path.with_extension("vault.tmp");
    #[cfg(windows)]
    let bytes = dpapi::protect(data.as_bytes())?;
    #[cfg(not(windows))]
    let bytes = data.into_bytes();
    fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![load_vault, save_vault])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
