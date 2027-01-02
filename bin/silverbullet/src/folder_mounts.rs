//! Opt-in folder mounts for the standalone Server (`SB_FOLDER_MOUNTS=1`).
//!
//! Upstream ships mounts switched off ([`AccessExtension::mounts_enabled`]).
//! This turns them on, with one extra rule: nothing under `Library/` can be
//! mounted, because Space Lua and plugs load from there and would run in the
//! host space with the host user's session.

use silverbullet_server::multi::config::MountConfig;
use silverbullet_server::multi::policy::AccessExtension;
use silverbullet_server::multi::validate::FieldError;

/// Whether `SB_FOLDER_MOUNTS` asks for mounts (`1`, `true`, `yes`, `on`).
pub fn enabled_from_env() -> bool {
    std::env::var("SB_FOLDER_MOUNTS")
        .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or(false)
}

/// Whether `folder` (normalized, like `Trip/`) lies under `Library/`, in any casing.
fn under_library(folder: &str) -> bool {
    let first = folder.trim_matches('/').split('/').next().unwrap_or("");
    first.eq_ignore_ascii_case("library")
}

pub struct FolderMounts;

impl AccessExtension for FolderMounts {
    fn mounts_enabled(&self) -> bool {
        true
    }

    fn check_mounts(
        &self,
        space_id: &str,
        _current: &[MountConfig],
        proposed: &[MountConfig],
    ) -> Vec<FieldError> {
        proposed
            .iter()
            .enumerate()
            .filter(|(_, mount)| under_library(&mount.folder))
            .map(|(i, _)| FieldError {
                field: format!("{space_id}.mounts.{i}.folder"),
                message: "folders under Library/ can't be mounted".into(),
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mount(folder: &str) -> MountConfig {
        MountConfig {
            source: "src".into(),
            folder: MountConfig::normalize_folder(folder),
        }
    }

    #[test]
    fn library_folders_are_refused_in_any_casing() {
        let ext = FolderMounts;
        for folder in ["Library", "Library/Std", "library/x", "LIBRARY/"] {
            let errors = ext.check_mounts("host", &[], &[mount(folder)]);
            assert_eq!(errors.len(), 1, "{folder}");
            assert_eq!(errors[0].field, "host.mounts.0.folder");
        }
    }

    #[test]
    fn other_folders_pass() {
        let ext = FolderMounts;
        assert!(ext.mounts_enabled());
        let ok = [mount("Trip"), mount("Shared/Library"), mount("Libraryish")];
        assert!(ext.check_mounts("host", &[], &ok).is_empty());
    }
}
